import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApi } from '../server/api.mjs';
import { createUsage } from '../server/usage.mjs';

const owner = 'principal@example.org';
const password = 'Senha-de-teste-22';
const secret = 'segredo-simulado';
const prompt = 'pergunta-privada';
const chat = { route: 'groq-fast', messages: [{ role: 'user', content: prompt }] };
const delta = 'data: {"choices":[{"delta":{"content":"Olá"}}]}\n\n';
const done = 'data: [DONE]\n\n';
const sse = (body = delta + done, headers = {}) =>
  new Response(body, { headers: { 'content-type': 'text/event-stream', ...headers } });

// HTTP and SQLite are real. Only the clock, mail delivery and upstream requests are controlled.
async function fixture(t, settings = {}, upstream = () => sse()) {
  let now = Date.UTC(2026, 0, 1, 23, 59, 15);
  t.mock.method(Date, 'now', () => now);
  const folder = mkdtempSync(join(tmpdir(), 'orbit-usage-'));
  const mail = [];
  const calls = [];
  let api, db;
  const server = createServer((req, res) => api(req, res));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    db?.close();
    rmSync(folder, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const env = {
    ORBIT_PUBLIC_URL: origin,
    ORBIT_ADMIN_EMAIL: owner,
    ORBIT_GROQ_KEY: secret,
    ORBIT_OPENROUTER_KEY: secret,
    ORBIT_GEMINI_KEY: secret,
    ...settings,
  };
  function reopen() {
    db?.close();
    db = new DatabaseSync(join(folder, 'orbit.sqlite'));
    db.exec('PRAGMA journal_mode = WAL');
    api = createApi({
      db,
      env,
      dev: true,
      sendMail: async (letter) => mail.push(letter),
      fetcher: async (url, options) => {
        calls.push({ url, ...options });
        return upstream(url, options);
      },
    });
  }
  reopen();
  function request(path, data, session) {
    return fetch(origin + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', ...session },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
    });
  }
  async function json(path, data, session, status = 200) {
    const response = await request(path, data, session);
    const body = await response.json();
    assert.equal(response.status, status, path);
    assert.ok(!JSON.stringify(body).includes(secret));
    return { body, headers: response.headers };
  }
  async function register(email) {
    await json('auth/register', { email, password, name: 'Teste' });
    const letter = mail.findLast((item) => item.to === email && item.kind === 'verify');
    const token = new URLSearchParams(new URL(letter.url).hash.slice(1)).get('verify');
    await json('auth/verify', { token });
    const { headers, body } = await json('auth/login', { email, password });
    return { cookie: headers.get('set-cookie').split(';')[0], 'x-orbit-user': body.user.id };
  }
  async function blocked(user, code, data = chat, status = 429) {
    const { body, headers } = await json('orbit/chat', data, user, status);
    assert.equal(body.code, code);
    return headers;
  }
  async function complete(user, data = chat) {
    const response = await request('orbit/chat', data, user);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), delta + done);
  }
  return {
    get db() {
      return db;
    },
    calls,
    register,
    request,
    json,
    blocked,
    complete,
    reopen,
    nextMinute() {
      now += 60_000;
    },
    health: async (user) => (await json('orbit/health', {}, user)).body,
  };
}

test('A API recusa limites inválidos durante a inicialização', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const [name, value] of Object.entries({
    ORBIT_DAILY_REQUESTS: '100001',
    ORBIT_SERVER_DAILY_REQUESTS: '-1',
    ORBIT_GATEWAY_RPM: '0',
    ORBIT_SERVER_RPM: '0',
    ORBIT_GATEWAY_CONCURRENCY: '101',
    ORBIT_SERVER_CONCURRENCY: '1001',
    ORBIT_LIMIT_GROQ: '1.5',
    ORBIT_LIMIT_GEMINI: 'inválido',
    ORBIT_LIMIT_CLOUDFLARE: '-3',
    ORBIT_LIMIT_OPENROUTER: '9007199254740992',
  })) {
    assert.throws(() => createApi({ db, dev: true, env: { [name]: value } }), /Limite/, name);
  }
});

test('Cotas por conta e servidor resistem a disputa e reabertura e renovam em UTC', async (t) => {
  const f = await fixture(t, { ORBIT_DAILY_REQUESTS: '2', ORBIT_SERVER_DAILY_REQUESTS: '2' });
  const member = await f.register('conta@example.org');
  const admin = await f.register(owner);
  const id = member['x-orbit-user'];
  await f.json('admin/update', { id, action: 'limits', daily: 1, storage: null, version: 0 }, admin);
  const responses = await Promise.all([
    f.request('orbit/chat', chat, member),
    f.request('orbit/chat', chat, member),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429]);
  assert.equal((await responses.find((r) => r.status === 429).json()).code, 'ORBIT_DAILY_LIMIT');
  assert.equal(await responses.find((r) => r.status === 200).text(), delta + done);
  await f.complete(admin);
  f.reopen();
  const personal = await f.health(member);
  assert.equal(personal.dailyLimit, 1);
  assert.equal(personal.dailyUsed, 1);
  assert.equal(personal.dailyProviders.groq.successes, 1);
  assert.equal(personal.providers.groq.attempts, 0);
  await f.blocked(member, 'ORBIT_DAILY_LIMIT');
  await f.blocked(admin, 'ORBIT_SERVER_DAILY_LIMIT');
  assert.equal(f.calls.length, 2);
  assert.equal(f.db.prepare('SELECT attempts FROM gateway_server_usage').get().attempts, 2);
  f.nextMinute();
  const renewed = await f.health(member);
  assert.equal(renewed.dailyUsed, 0);
  assert.deepEqual(renewed.dailyProviders, {});
  await f.complete(member);
  assert.deepEqual(
    f.db
      .prepare('SELECT attempts FROM gateway_server_usage ORDER BY utc_day')
      .all()
      .map((r) => r.attempts),
    [2, 1],
  );
});

test('Zero desativa o teto do servidor, mas bloqueia a conta. A edição vale na sessão aberta', async (t) => {
  const f = await fixture(t, {
    ORBIT_DAILY_REQUESTS: '0',
    ORBIT_SERVER_DAILY_REQUESTS: '0',
    ORBIT_LIMIT_GROQ: '0',
  });
  const user = await f.register('limite@example.org');
  const admin = await f.register(owner);
  const id = user['x-orbit-user'];
  async function setLimit(daily) {
    const { body } = await f.json('admin/users', {}, admin);
    const { version } = body.items.find((row) => row.id === id);
    await f.json('admin/update', { id, action: 'limits', daily, storage: null, version }, admin);
  }
  await f.blocked(admin, 'ORBIT_DAILY_LIMIT');
  await f.blocked(user, 'ORBIT_DAILY_LIMIT');
  await setLimit(2);
  await f.complete(user);
  await setLimit(0);
  await f.blocked(user, 'ORBIT_DAILY_LIMIT');
  await setLimit(2);
  await f.complete(user);
  await setLimit(null);
  const current = await f.health(user);
  assert.equal(current.dailyLimit, 0);
  assert.equal(current.dailyUsed, 2);
  assert.equal(f.calls.length, 2);
});

test('RPM por conta e servidor usa minutos fixos e não cobra a cota diária por recusas', async (t) => {
  const f = await fixture(t, { ORBIT_GATEWAY_RPM: '1', ORBIT_SERVER_RPM: '2' });
  const a = await f.register('a@example.org');
  const b = await f.register('b@example.org');
  const c = await f.register('c@example.org');
  await f.blocked(a, 'TEXT_ONLY', { ...chat, tools: [] }, 400);
  const headers = await f.blocked(a, 'ORBIT_RATE_LIMIT');
  assert.equal(headers.get('retry-after'), '45');
  await f.complete(b);
  await f.blocked(c, 'ORBIT_RATE_LIMIT');
  assert.equal((await f.health(a)).dailyUsed, 0);
  assert.equal((await f.health(c)).dailyUsed, 0);
  f.nextMinute();
  await f.complete(c);
  assert.equal(f.calls.length, 2);
});

test('Fluxos simultâneos, cancelamento no navegador e liberação da vaga no servidor', async (t) => {
  const pending = [];
  const f = await fixture(
    t,
    { ORBIT_GATEWAY_CONCURRENCY: '1', ORBIT_SERVER_CONCURRENCY: '2' },
    (_, { signal }) => {
      if (pending.length >= 2) return sse();
      return sse(
        new ReadableStream({
          start(controller) {
            pending.push(controller);
            controller.enqueue(Buffer.from(delta));
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          },
        }),
      );
    },
  );
  const a = await f.register('a@example.org');
  const b = await f.register('b@example.org');
  const admin = await f.register(owner);
  const first = await f.request('orbit/chat', chat, a);
  assert.equal(first.status, 200);
  await f.blocked(a, 'ORBIT_CONCURRENCY');
  const second = await f.request('orbit/chat', chat, b);
  assert.equal(second.status, 200);
  await f.blocked(admin, 'ORBIT_CONCURRENCY');
  const live = await f.health(a);
  assert.equal(live.activeRequests, 1);
  assert.equal(live.dailyUsed, 1);
  assert.equal(live.dailyProviders.groq.averageMs, null);
  assert.equal(f.db.isTransaction, false);
  const aborted = once(f.calls[0].signal, 'abort', { signal: AbortSignal.timeout(5000) });
  await first.body.cancel();
  await aborted;
  await f.complete(admin);
  pending[1].enqueue(Buffer.from(done));
  pending[1].close();
  assert.equal(await second.text(), delta + done);
  const after = await f.health(a);
  assert.equal(after.activeRequests, 0);
  assert.equal(after.dailyProviders.groq.cancelled, 1);
  assert.equal(after.dailyProviders.groq.failures, 0);
  assert.equal(after.providers.groq.canceled, 1);
  const { body } = await f.json('admin/summary', undefined, admin);
  const [groq] = body.providers;
  assert.deepEqual(
    [groq.provider, groq.attempts, groq.successes, groq.cancelled, groq.failures],
    ['groq', 3, 2, 1, 0],
  );
  assert.equal(f.calls.length, 3);
});

test('Encerrar a sessão durante uma chamada impede a entrega e contabiliza o cancelamento', async (t) => {
  const f = await fixture(t, {}, async () => {
    await f.json('auth/logout', {}, user);
    return sse();
  });
  const user = await f.register('revogada@example.org');
  await f.blocked(user, 'SESSION_EXPIRED', chat, 401);
  assert.equal(f.calls[0].signal.aborted, true);
  const row = f.db.prepare('SELECT * FROM gateway_stats').get();
  assert.deepEqual([row.attempts, row.successes, row.failures, row.cancelled], [1, 0, 0, 1]);
});

test('O gateway filtra texto, erros e cotas privadas e persiste resultados por provedor', async (t) => {
  const f = await fixture(t, { ORBIT_LIMIT_GROQ: '1' }, (url) => {
    if (url.endsWith('/key'))
      return Response.json({ data: { label: secret, limit_reset: secret, usage_daily: 2 } });
    if (url.includes('openrouter.ai')) return new Response(secret, { status: 401 });
    if (url.includes('googleapis.com')) return new Response(secret, { status: 429 });
    const event = {
      id: secret,
      choices: [{ delta: { content: 'Olá', reasoning: secret } }],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    };
    return sse('data: ' + JSON.stringify(event) + '\n\n' + done, {
      'x-ratelimit-remaining-requests': '41',
      'x-ratelimit-reset-tokens': secret,
    });
  });
  const a = await f.register('a@example.org');
  const admin = await f.register(owner);
  for (const extra of [{ attachments: [] }, { tool_choice: 'auto' }, { tools: [] }])
    await f.blocked(a, 'TEXT_ONLY', { ...chat, ...extra }, 400);
  await f.blocked(
    a,
    'INVALID_REQUEST',
    { messages: [{ role: 'user', content: [{ type: 'image' }] }] },
    400,
  );
  await f.json('orbit/key-usage', {}, a, 403);
  assert.equal(f.calls.length, 0);
  await f.complete(a, {
    ...chat,
    model: 'outro',
    messages: [{ ...chat.messages[0], tool_calls: [secret] }],
  });
  const sent = JSON.parse(f.calls[0].body);
  assert.deepEqual(sent.messages, chat.messages);
  assert.equal(sent.model, 'openai/gpt-oss-20b');
  await f.blocked(admin, 'PROVIDER_SESSION_LIMIT', { ...chat, route: 'groq-qwen' });
  await f.blocked(a, 'PROVIDER_ERROR', { ...chat, route: 'openrouter-free' }, 502);
  await f.blocked(a, 'PROVIDER_COOLDOWN', { ...chat, route: 'openrouter-free' });
  await f.blocked(a, 'PROVIDER_RATE_LIMIT', { ...chat, route: 'gemini-lite' });
  assert.equal(f.calls.length, 3);
  const personal = await f.health(a);
  const global = await f.health(admin);
  assert.equal(personal.scope, 'user-session');
  assert.equal(personal.providers.groq.reportedOutputTokens, 2);
  assert.equal(personal.routes['groq-fast'].quota, null);
  assert.equal(global.scope, 'server-session');
  assert.equal(global.routes['groq-fast'].quota.remainingRequests, 41);
  assert.equal(global.routes['groq-fast'].quota.resetTokens, null);
  assert.equal(global.dailyUsed, 0);
  assert.deepEqual(global.dailyProviders, {});
  assert.ok(!JSON.stringify([personal, global]).includes(prompt));
  const { body: key } = await f.json('orbit/key-usage', {}, admin);
  assert.equal(key.usageDaily, 2);
  assert.equal(key.limitReset, null);
  f.reopen();
  const saved = await f.health(a);
  assert.equal(saved.dailyUsed, 3);
  assert.deepEqual(saved.dailyProviders, personal.dailyProviders);
  assert.equal(saved.dailyProviders.groq.successes, 1);
  assert.equal(saved.dailyProviders.openrouter.failures, 1);
  assert.equal(saved.dailyProviders.gemini.failures, 1);
  const stored = JSON.stringify(f.db.prepare('SELECT * FROM gateway_stats').all());
  for (const value of [secret, prompt, 'Olá', a.cookie.split('=')[1]])
    assert.ok(!stored.includes(value));
});

test('Falha em SQLite reverte toda a reserva e falhas externas contam uma única vez', async (t) => {
  const f = await fixture(t, {}, (url) => {
    if (url.includes('groq.com')) throw new Error(secret);
    return sse('data: ' + JSON.stringify({ error: { message: secret } }) + '\n\n');
  });
  const a = await f.register('falha@example.org');
  f.db.exec(
    "CREATE TRIGGER falha BEFORE INSERT ON gateway_stats BEGIN SELECT RAISE(ABORT, 'segredo-simulado'); END",
  );
  await f.blocked(a, 'ORBIT_LIMIT_UNAVAILABLE', chat, 503);
  assert.equal(f.calls.length, 0);
  assert.equal(f.db.prepare('SELECT * FROM gateway_server_usage').get(), undefined);
  assert.equal((await f.health(a)).dailyUsed, 0);
  f.db.exec('DROP TRIGGER falha');
  await f.blocked(a, 'PROVIDER_ERROR', chat, 502);
  const stream = await f.request('orbit/chat', { ...chat, route: 'gemini-lite' }, a);
  assert.equal(stream.status, 200);
  assert.equal(await stream.text(), 'data: {"error":true}\n\n');
  const after = await f.health(a);
  assert.equal(after.dailyUsed, 2);
  assert.equal(after.activeRequests, 0);
  assert.equal(after.dailyProviders.groq.failures, 1);
  assert.equal(after.dailyProviders.gemini.failures, 1);
});

test('Conclusão tardia pertence à reserva original e não recria os dados da conta excluída', async (t) => {
  const f = await fixture(t);
  const user = await f.register('tardia@example.org');
  const id = user['x-orbit-user'];
  const usage = createUsage(f.db);
  const yesterday = usage.reserve(id, 'groq');
  f.nextMinute();
  const pending = usage.reserve(id, 'groq');
  yesterday.finish(200, false, 19);
  yesterday.finish(502, false, 99);
  assert.equal(usage.snapshot(id).dailyProviders.groq.averageMs, null);
  const previous = f.db.prepare('SELECT * FROM gateway_stats ORDER BY utc_day LIMIT 1').get();
  assert.deepEqual([previous.successes, previous.failures, previous.latency_ms], [1, 0, 19]);
  await f.json('auth/delete', { currentPassword: password, confirmation: 'EXCLUIR' }, user);
  pending.finish(200, false, 42);
  assert.equal(f.db.prepare('SELECT * FROM gateway_stats').get(), undefined);
  assert.equal(f.db.prepare('SELECT sum(attempts) AS n FROM gateway_server_usage').get().n, 2);
  assert.equal(usage.reserve(id, 'groq').code, 'SESSION_EXPIRED');
});
