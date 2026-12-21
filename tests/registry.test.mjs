import assert from 'node:assert/strict';
import { createRegistry, freeTextModel, OPEN_PREFIX } from '../server/registry.mjs';
import { gatewayPlugin } from '../server/gateway.mjs';
import { createServer, request } from 'node:http';
const free = {
  id: 'vendor/text:free',
  name: 'Free Text',
  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
  pricing: { prompt: '0', completion: '0', request: '0' },
  context_length: 8192,
};
assert.equal(freeTextModel(free), true);
for (const m of [
  { ...free, id: 'vendor/paid' },
  { ...free, pricing: { prompt: '0', completion: '0.1' } },
  { ...free, pricing: { prompt: '0', completion: '0', request: '1' } },
  { ...free, pricing: { prompt: '', completion: '0' } },
  { ...free, architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
  { ...free, pricing: undefined },
])
  assert.equal(freeTextModel(m), false);
let clock = 0,
  fetches = 0,
  available = true,
  chatCalls = 0;
const mock = async (url, opts) => {
  fetches++;
  if (url.endsWith('/chat/completions')) {
    chatCalls++;
    assert.equal(opts.headers.Authorization, 'Bearer or-key');
    assert.equal(JSON.parse(opts.body).model, free.id);
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  }
  if (url.includes('openrouter.ai')) {
    assert.equal(opts.headers.Authorization, 'Bearer or-key');
    return Response.json({ data: available ? [free, { ...free, id: 'vendor/paid' }] : [] });
  }
  if (url.includes('api.groq.com'))
    return Response.json({
      data: [
        { id: 'openai/gpt-oss-20b', context_window: 100 },
        { id: 'unapproved' },
        { id: 'inactive', active: false },
      ],
    });
  if (url.includes('generativelanguage.googleapis.com')) {
    assert.equal(opts.headers['x-goog-api-key'], 'gem-key');
    return Response.json(
      new URL(url).searchParams.has('pageToken')
        ? { models: [{ name: 'models/unapproved', supportedGenerationMethods: ['generateContent'] }] }
        : {
            models: [
              {
                name: 'models/gemini-3.1-flash-lite',
                supportedGenerationMethods: ['generateContent'],
                inputTokenLimit: 100,
              },
              { name: 'models/embed', supportedGenerationMethods: ['embedContent'] },
            ],
            nextPageToken: 'next',
          },
    );
  }
  throw Error('unexpected request');
};
const keys = { openrouter: 'or-key', groq: 'groq-key', gemini: 'gem-key' };
const registry = createRegistry(keys, mock, () => clock);
const result = await registry.list();
assert.deepEqual(
  result.map((p) => p.models.length),
  [1, 2, 2],
);
assert.equal(result[1].models[1].selectable, false);
assert.equal(result[2].models[1].selectable, false);
assert.equal(result[0].models[0].contextLength, 8192);
assert.equal(await registry.resolve(OPEN_PREFIX + free.id), free.id);
assert.equal(await registry.resolve(OPEN_PREFIX + 'vendor/paid'), null);
assert.equal(fetches, 4);
await registry.list();
assert.equal(fetches, 4);
available = false;
clock += 300001;
assert.equal(await registry.resolve(OPEN_PREFIX + free.id), null);
available = true;
const partial = await createRegistry(
  { openrouter: 'x' },
  async () => new Response('', { status: 429 }),
).list();
assert.deepEqual(
  partial.map((p) => p.status),
  ['error', 'not-configured', 'not-configured'],
);
assert.equal(partial[0].message, 'HTTP 429');
let handler;
gatewayPlugin(keys, mock).configureServer({ middlewares: { use: (f) => (handler = f) } });
const server = createServer((req, res) =>
  handler(req, res, () => {
    res.writeHead(404);
    res.end();
  }),
);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const post = (path, body = {}, origin = 'http://127.0.0.1:5500') =>
  new Promise((resolve, reject) => {
    const r = request(
      `http://127.0.0.1:${server.address().port}${path}`,
      {
        method: 'POST',
        headers: {
          host: '127.0.0.1:5500',
          origin,
          'x-orbit-local': '1',
          'content-type': 'application/json',
        },
      },
      (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      },
    );
    r.on('error', reject);
    r.end(JSON.stringify(body));
  });
try {
  assert.equal((await post('/api/orbit/models', {}, 'https://other.example')).status, 403);
  const catalog = await post('/api/orbit/models');
  assert.equal(catalog.status, 200);
  assert.ok(!catalog.text.includes('or-key'));
  assert.ok(!catalog.text.includes('gem-key'));
  const messages = [{ role: 'user', content: 'hello' }];
  assert.equal(
    (await post('/api/orbit/chat', { messages, route: OPEN_PREFIX + 'vendor/paid' })).status,
    400,
  );
  assert.equal(
    (await post('/api/orbit/chat', { messages, route: OPEN_PREFIX + 'vendor/unknown:free' })).status,
    400,
  );
  assert.equal(chatCalls, 0);
  assert.equal((await post('/api/orbit/chat', { messages, route: OPEN_PREFIX + free.id })).status, 200);
  assert.equal(chatCalls, 1);
} finally {
  await new Promise((r) => server.close(r));
}
console.log(
  'PASS: free text filtering, discovery, pagination, cache expiration, restricted routes, partial provider failure and safe catalog endpoint (mock upstream).',
);
