import assert from 'node:assert/strict';
import { createHealth } from '../server/health.mjs';
import { createServer, request } from 'node:http';
import { gatewayPlugin } from '../server/gateway.mjs';
let time = 1000000;
const h = createHealth({ groq: 'secret' }, { groq: 5 }, () => time);
let r = h.begin('groq', 'groq-fast', 800);
h.headers(
  r,
  new Headers({ 'x-ratelimit-remaining-requests': '42', 'x-ratelimit-remaining-tokens': '2000' }),
);
h.finish(r, 429, new Headers({ 'retry-after': '90' }));
assert.equal(h.check('groq', 'groq-fast').status, 429);
assert.equal(h.check('groq', 'groq-reasoning'), null);
assert.equal(h.snapshot().routes['groq-fast'].quota.remainingRequests, 42);
time += 90001;
assert.equal(h.check('groq', 'groq-fast'), null);
r = h.begin('groq', 'groq-fast', 4);
h.finish(r, 402);
assert.equal(h.check('groq', 'groq-reasoning').status, 429);
time += 300001;
r = h.begin('groq', 'groq-fast', 4);
h.finish(r, 200, undefined, { prompt_tokens: 10, completion_tokens: 20 });
assert.equal(h.snapshot().providers.groq.reportedOutputTokens, 20);
r = h.begin('groq', 'groq-fast', 4);
h.finish(r, 502);
r = h.begin('groq', 'groq-fast', 4);
h.finish(r, 502);
assert.equal(h.check('groq', 'groq-fast').status, 429);
time += 60001;
assert.match(h.check('groq', 'groq-reasoning').message, /session request limit/);
assert.ok(!JSON.stringify(h.snapshot()).includes('secret'));
let handler,
  calls = 0;
const mock = async (url, opts) => {
  calls++;
  assert.ok(url.includes('groq.com'));
  assert.equal(JSON.parse(opts.body).model, 'qwen/qwen3.8-27b');
  assert.ok(!('reasoning_effort' in JSON.parse(opts.body)));
  return new Response(
    'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"usage":{"prompt_tokens":12,"completion_tokens":3}}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream', 'x-ratelimit-remaining-requests': '42' } },
  );
};
gatewayPlugin({ groq: 'secret' }, mock, { groq: 2 }).configureServer({
  middlewares: { use: (f) => (handler = f) },
});
const server = createServer((req, res) => handler(req, res, () => res.end()));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const post = (path, body = {}) =>
  new Promise((resolve, reject) => {
    const req = request(
      `http://127.0.0.1:${server.address().port}/api/orbit/${path}`,
      {
        method: 'POST',
        headers: {
          host: '127.0.0.1:5500',
          origin: 'http://127.0.0.1:5500',
          'x-orbit-local': '1',
          'content-type': 'application/json',
        },
      },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
try {
  const body = { route: 'groq-qwen', messages: [{ role: 'user', content: 'test' }] };
  const [a, b] = await Promise.all([post('chat', body), post('chat', body)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(calls, 2);
  assert.equal((await post('chat', body)).status, 429);
  assert.equal((await post('chat', { ...body, route: 'cf-glm' })).status, 503);
  const s = JSON.parse((await post('health')).text);
  assert.equal(s.providers.groq.attempts, 2);
  assert.equal(s.providers.groq.successes, 2);
  assert.equal(s.providers.groq.reportedOutputTokens, 6);
  assert.ok(!JSON.stringify(s).includes('secret'));
} finally {
  await new Promise((r) => server.close(r));
}
console.log(
  'PASS: route/provider circuit breaker, quota snapshots, caps, telemetry, expanded Qwen route and concurrent comparison (mock upstream).',
);
// Verify the optional provider is server-side allowlisted and private key metadata is sanitized.
let cloudHandler,
  cloudCalls = 0;
const account = 'a'.repeat(32);
const cloudMock = async (url, opts) => {
  if (url.endsWith('/api/v1/key'))
    return Response.json({
      data: {
        usage_daily: 0,
        usage_monthly: 0,
        limit_remaining: 4,
        limit_reset: 'monthly',
        label: 'private label',
        creator_user_id: 'private user',
        is_free_tier: true,
      },
    });
  cloudCalls++;
  assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`);
  assert.equal(opts.headers.Authorization, 'Bearer cf-private');
  assert.equal(JSON.parse(opts.body).model, '@cf/zai-org/glm-4.7-flash');
  return new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });
};
gatewayPlugin(
  {
    openrouter: 'or-private',
    cloudflare: 'cf-private',
    cloudflareAccount: account,
    cloudflareFree: 'true',
  },
  cloudMock,
).configureServer({ middlewares: { use: (f) => (cloudHandler = f) } });
const cfServer = createServer((req, res) => cloudHandler(req, res, () => res.end()));
await new Promise((r) => cfServer.listen(0, '127.0.0.1', r));
const cfPost = (path, body = {}, origin = 'http://127.0.0.1:5500') =>
  new Promise((resolve, reject) => {
    const req = request(
      `http://127.0.0.1:${cfServer.address().port}/api/orbit/${path}`,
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
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
try {
  assert.equal(
    (await cfPost('chat', { route: 'cf-glm', messages: [{ role: 'user', content: 'test' }] })).status,
    200,
  );
  assert.equal(cloudCalls, 1);
  assert.equal((await cfPost('key-usage', {}, 'https://evil.example')).status, 403);
  const info = await cfPost('key-usage');
  assert.equal(info.status, 200);
  assert.equal(JSON.parse(info.text).limitRemaining, 4);
  assert.ok(!info.text.includes('private'));
} finally {
  await new Promise((r) => cfServer.close(r));
}
console.log(
  'PASS: optional Cloudflare route, sanitized OpenRouter key usage and origin restrictions (mock upstream).',
);
