import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import test from 'node:test';
import { createApi } from '../server/api.mjs';

const origin = 'https://orbit.example.org';
const email = 'ana@example.org';
const password = 'Teste-privado-01';
const replacement = 'Teste-privado-02';
const env = {
  ORBIT_PUBLIC_URL: origin,
  ORBIT_RESEND_KEY: 'fake-for-test',
  ORBIT_MAIL_FROM: 'Orbit <naoresponda@example.org>',
};

// Run the real production handlers and mail templates. Only the HTTP transport
// to Resend is intercepted. Use streams to avoid binding a network interface.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const outbox = [];
  const transport = t.mock.method(globalThis, 'fetch', async (url, options) => {
    outbox.push({ url, options, message: JSON.parse(options.body) });
    return Response.json({ id: 'simulado' });
  });
  const handle = createApi({ db, env });
  async function request(action, data, auth = {}) {
    const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []);
    Object.assign(req, {
      url: '/api/auth/' + action,
      method: data ? 'POST' : 'GET',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { origin, 'content-type': 'application/json', ...auth },
    });
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      writeHead(code, values) {
        this.statusCode = code;
        for (const [k, v] of Object.entries(values)) this.setHeader(k, v);
      },
      end(text) {
        this.data = JSON.parse(text);
      },
    };
    assert.equal(await handle(req, res), true);
    return { status: res.statusCode, data: res.data, headers };
  }
  function token(kind) {
    const { url, options, message } = outbox.at(-1);
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.ORBIT_RESEND_KEY);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(message.to, [email]);
    assert.equal(message.from, env.ORBIT_MAIL_FROM);
    const link = new URL(message.text.match(/https:\/\/\S+/)[0]);
    assert.equal(link.origin, origin);
    assert.equal(link.pathname, '/');
    assert.equal(link.search, '');
    assert.ok(message.html.includes('href="' + link.href + '"'));
    assert.ok(message.text.includes(kind === 'verify' ? '24 horas' : '30 minutos'));
    assert.ok(!JSON.stringify(message).includes(password));
    const value = new URLSearchParams(link.hash.slice(1)).get(kind);
    assert.ok(value);
    return value;
  }
  async function register() {
    assert.equal((await request('register', { email, password, name: 'Ana' })).status, 200);
    await nextTurn();
    return token('verify');
  }
  async function login(secret = password) {
    const result = await request('login', { email, password: secret });
    assert.equal(result.status, 200);
    return { cookie: result.headers['set-cookie'].split(';')[0], 'x-orbit-user': result.data.user.id };
  }
  return { db, outbox, transport, request, token, register, login };
}

test('Produção: links do Resend expiram, só funcionam uma vez e revogam sessões ao trocar a senha', async (t) => {
  const { db, request, token, register, login } = fixture(t);
  const expired = await register();
  const expire = () => db.exec('UPDATE auth_tokens SET expires = 0');
  expire();
  const oldVerify = await request('verify', { token: expired });
  assert.equal(oldVerify.status, 400);
  assert.equal(oldVerify.data.code, 'INVALID_LINK');
  assert.equal((await request('resend', { email })).status, 200);
  await nextTurn();
  const verify = { token: token('verify') };
  assert.equal((await request('verify', verify)).status, 200);
  assert.equal((await request('verify', verify)).status, 400);
  const first = await login();
  const second = await login();
  const logout = await request('logout', {}, first);
  assert.equal(logout.status, 200);
  assert.match(logout.headers['set-cookie'], /Max-Age=0/);
  assert.equal((await request('me', undefined, first)).data.user, null);
  assert.equal((await request('me', undefined, second)).data.user.email, email);
  async function resetLink() {
    assert.equal((await request('forgot', { email })).status, 200);
    await nextTurn();
    return { token: token('reset'), password: replacement };
  }
  const expiredReset = await resetLink();
  expire();
  const invalidReset = await request('reset', expiredReset);
  assert.equal(invalidReset.status, 400);
  assert.equal(invalidReset.data.code, 'INVALID_LINK');
  const old = await resetLink();
  const fresh = await resetLink();
  assert.equal((await request('reset', old)).status, 400);
  const concurrent = await Promise.all([request('reset', fresh), request('reset', fresh)]);
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await request('reset', fresh)).status, 400);
  assert.equal((await request('me', undefined, second)).data.user, null);
  assert.equal((await request('login', { email, password })).status, 401);
  await login(replacement);
});

test('Recuperação devolve a mesma resposta para endereço pendente, confirmado ou desconhecido até após a cota', async (t) => {
  const { register, request, outbox, transport } = fixture(t);
  const verify = await register();
  const forgot = (address) => request('forgot', { email: address });
  const pending = await forgot(email);
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.data, { ok: true });
  await nextTurn();
  assert.equal(outbox.length, 1);
  assert.equal((await request('verify', { token: verify })).status, 200);
  const logs = t.mock.method(console, 'error', () => {});
  transport.mock.mockImplementationOnce(async () => new Response('Falha simulada', { status: 503 }));
  assert.deepEqual(await forgot(email), pending);
  await nextTurn();
  assert.equal(logs.mock.callCount(), 1);
  assert.ok(!JSON.stringify(logs.mock.calls[0].arguments).includes(email));
  // The two addresses start with different remaining quotas. Quota enforcement
  // must not expose past activity on the requested address.
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(await forgot(i % 2 ? email : email.toUpperCase()), pending);
    assert.deepEqual(await forgot('desconhecido@example.org'), pending);
    await nextTurn();
  }
  assert.equal(outbox.length, 4);
  assert.ok(outbox.every(({ message }) => message.to[0] === email));
});
