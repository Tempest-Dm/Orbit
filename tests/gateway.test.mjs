import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { gatewayPlugin } from '../server/gateway.mjs';
const routes = [
  ['openrouter-free', 'https://openrouter.ai/api/v1/chat/completions', 'or-test', 'openrouter/free'],
  ['groq-fast', 'https://api.groq.com/openai/v1/chat/completions', 'groq-test', 'openai/gpt-oss-20b'],
  [
    'groq-reasoning',
    'https://api.groq.com/openai/v1/chat/completions',
    'groq-test',
    'openai/gpt-oss-120b',
  ],
  [
    'gemini-lite',
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    'gem-test',
    'gemini-3.1-flash-lite',
  ],
];
let calls = 0;
let fail = false;
const mock = async (url, options) => {
  const [, expected, key, model] = routes[calls % routes.length];
  calls++;
  assert.equal(url, expected);
  assert.equal(options.headers.Authorization, `Bearer ${key}`);
  const body = JSON.parse(options.body);
  assert.equal(body.model, model);
  assert.equal(body.max_tokens ?? body.max_completion_tokens, 2048);
  assert.equal(body.messages[0].content, 'hello');
  if (fail) return new Response('secret upstream body', { status: 429 });
  return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  });
};
let handler;
gatewayPlugin({ openrouter: 'or-test', groq: 'groq-test', gemini: 'gem-test' }, mock).configureServer({
  middlewares: { use: (f) => (handler = f) },
});
const server = createServer((req, res) => {
  handler(req, res, () => {
    res.writeHead(404);
    res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/api/orbit/chat`;
const post = (body, origin = 'http://127.0.0.1:5500') =>
  new Promise((resolve, reject) => {
    const r = request(
      url,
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
  const messages = [{ role: 'user', content: 'hello' }];
  assert.equal((await post({ messages: [] })).status, 400);
  assert.equal((await post({ messages }, 'https://other.example')).status, 403);
  for (const route of ['paid', '__proto__', 'constructor'])
    assert.equal((await post({ messages, route })).status, 400);
  for (const [route] of routes) {
    const good = await post({ route, model: 'paid-model', messages });
    assert.equal(good.status, 200);
    assert.ok(good.text.includes('[DONE]'));
  }
  assert.equal(calls, 4);
  fail = true;
  const bad = await post({ messages });
  assert.equal(bad.status, 429);
  assert.ok(!bad.text.includes('secret upstream body'));
  console.log(
    'PASS: four allowlisted routes, provider credentials, cross-origin rejection, input validation, streaming and sanitized errors (mock upstream).',
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}
