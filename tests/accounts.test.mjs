import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApi } from '../server/api.mjs';

const name = 'Lívia Ramos';
const email = 'livia@example.org';
const password = 'Exemplo!gerado-1';
const replacement = 'Outra!senha-2026';

// Each scenario runs against the real HTTP handler with an empty in-memory
// database. Only the mail transport is replaced, so no credentials are needed.
async function fixture(t, { dev = true } = {}) {
  const db = new DatabaseSync(':memory:');
  const mailbox = [];
  const server = createServer();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const loopback = 'http://127.0.0.1:' + server.address().port;
  // Production runs behind a TLS terminator. Emulate the public origin while
  // sending the request directly to our local Node server.
  const origin = dev ? loopback : 'https://orbit.example.org';
  const handler = createApi({
    db,
    dev,
    sendMail: async (mail) => {
      mailbox.push(mail);
    },
    env: {
      ORBIT_PUBLIC_URL: origin,
      ORBIT_RESEND_KEY: 'fake-key',
      ORBIT_MAIL_FROM: 'Orbit <orbit@example.org>',
    },
  });
  server.on('request', async (req, res) => {
    if (!(await handler(req, res))) {
      res.writeHead(404).end('{"error":"No handler"}');
    }
  });

  async function request(path, data, session = {}, headers = {}) {
    const response = await fetch(loopback + '/api/' + path, {
      method: data === undefined ? 'GET' : path === 'workspace' ? 'PUT' : 'POST',
      body: JSON.stringify(data),
      headers: {
        origin,
        'content-type': 'application/json',
        ...(session.cookie && { cookie: session.cookie }),
        ...(session.id && { 'x-orbit-user': session.id }),
        ...headers,
      },
      signal: AbortSignal.timeout(10000),
    });
    const body = await response.json();
    return { status: response.status, body, headers: response.headers };
  }

  function token(kind, to = email) {
    const mail = mailbox.findLast((m) => m.to === to && m.kind === kind);
    assert.ok(mail, 'E-mail ' + kind + ' para ' + to);
    const link = new URL(mail.url);
    assert.equal(link.origin, origin);
    assert.equal(link.search, '');
    const value = new URLSearchParams(link.hash.slice(1)).get(kind);
    assert.ok(value);
    return value;
  }

  async function login(address = email, secret = password) {
    const result = await request('auth/login', { email: address, password: secret });
    const { user } = success(result);
    assert.equal(user.email, address);
    assert.ok(user.id);
    assert.deepEqual(Object.keys(user).sort(), ['avatar', 'email', 'id', 'name']);
    const cookie = result.headers.get('set-cookie');
    assert.match(cookie, /;\s*HttpOnly/i);
    assert.match(cookie, /;\s*SameSite=(Lax|Strict)/i);
    if (!dev) {
      assert.match(cookie, /^__Host-/);
      assert.match(cookie, /;\s*Secure/i);
      assert.match(cookie, /;\s*Path=\/(;|$)/i);
      assert.doesNotMatch(cookie, /;\s*Domain=/i);
    }
    return { cookie: cookie.split(';')[0], id: user.id };
  }

  async function createUser(address = email) {
    success(await request('auth/register', { name, email: address, password }));
    success(await request('auth/verify', { token: token('verify', address) }));
    return login(address);
  }

  return { db, request, mailbox, token, login, createUser };
}

function success({ status, body }) {
  assert.ok(status >= 200 && status < 300, status + ' ' + JSON.stringify(body));
  return body;
}

function rejected({ status, body }) {
  assert.ok(status >= 400 && status < 500 && status !== 404, status + ' ' + JSON.stringify(body));
  assert.equal(typeof body.error, 'string');
}

test('Cadastro exige origem e campos válidos, com confirmação de e-mail de uso único', async (t) => {
  const { request, mailbox, token, login } = await fixture(t);
  const fields = { name, email, password };
  const register = (data, headers) => request('auth/register', data, {}, headers);
  assert.equal((await register(fields, { origin: 'https://outro.example.org' })).status, 403);
  rejected(await register(fields, { 'content-type': 'text/plain' }));
  rejected(await register({ ...fields, email: 'inválido' }));
  rejected(await register({ ...fields, password: 'curta' }));
  assert.equal(mailbox.length, 0);
  success(await register({ ...fields, email: email.toUpperCase() }));
  const before = await request('auth/login', { email, password });
  rejected(before);
  assert.equal(before.body.code, 'UNVERIFIED');
  assert.equal(before.headers.get('set-cookie'), null);
  const verification = { token: token('verify') };
  rejected(await request('auth/reset', { ...verification, password: replacement }));
  const verified = await request('auth/verify', verification);
  success(verified);
  assert.equal(verified.headers.get('set-cookie'), null);
  rejected(await request('auth/verify', verification));
  const session = await login();
  success(await register({ ...fields, name: 'Intruso', password: replacement }));
  assert.equal(mailbox.length, 1);
  rejected(await request('auth/login', { email, password: replacement }));
  const { user } = success(await request('auth/me', undefined, session));
  assert.equal(user.name, name);
  assert.equal(user.id, session.id);
});

test('Cadastro rejeita campos inválidos sem criar conta, link ou sessão', async (t) => {
  const { db, request, mailbox } = await fixture(t);
  const invalid = [
    { name: '   ' },
    { name: 'a'.repeat(81) },
    { name: 'Lívia\nRamos' },
    { name: null },
    { email: 'livia@localhost' },
    { email: 'livia..ramos@example.org' },
    { email: 'livia@-example.org' },
    { email: 'livia@example.org,outra@example.org' },
    { email: ['livia@example.org'] },
    { password: ' '.repeat(12) },
    { password: '123456789' },
    { password: 'x'.repeat(129) },
    { password: undefined },
  ];
  for (const [i, fields] of invalid.entries()) {
    // Use a distinct address per case so a quota cannot mask a validation failure.
    const result = await request('auth/register', {
      name,
      email: 'teste' + i + '@example.org',
      password,
      ...fields,
    });
    assert.equal(result.status, 400, 'Caso ' + i);
    assert.ok(result.body.error);
    assert.equal(result.headers.get('set-cookie'), null);
  }
  assert.equal(mailbox.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_tokens').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get().n, 0);
});

test('Cadastros simultâneos do mesmo e-mail mantêm uma conta e um único link válido', async (t) => {
  const { db, request, mailbox, token, login } = await fixture(t);
  const forms = [
    { name, email, password },
    { name: 'Lívia Souza', email: '  LIVIA@EXAMPLE.ORG ', password: replacement },
  ];
  const results = await Promise.all(forms.map((data) => request('auth/register', data)));
  for (const result of results) {
    success(result);
    assert.equal(result.headers.get('set-cookie'), null);
  }
  const rows = db.prepare('SELECT id, email, name, verified FROM users').all();
  assert.equal(rows.length, 1);
  const [user] = rows;
  assert.equal(user.email, email);
  assert.equal(user.verified, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_tokens').get().n, 1);
  const latest = token('verify');
  for (const mail of mailbox.slice(0, -1)) {
    const old = new URLSearchParams(new URL(mail.url).hash.slice(1)).get('verify');
    assert.ok(old);
    rejected(await request('auth/verify', { token: old }));
  }
  success(await request('auth/verify', { token: latest }));
  // Either request may finish last. Only its matching name/password pair should work.
  const winner = forms.find((form) => form.name === user.name);
  const other = forms.find((form) => form.name !== user.name);
  assert.ok(winner && other);
  const denied = await request('auth/login', { email, password: other.password });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('set-cookie'), null);
  const session = await login(email, winner.password);
  assert.equal(session.id, user.id);
  assert.equal(success(await request('auth/me', undefined, session)).user.name, winner.name);
});

test('Reenvio substitui o link anterior e respeita o limite de solicitações', async (t) => {
  const { request, mailbox, token } = await fixture(t);
  success(await request('auth/register', { name, email, password }));
  const first = token('verify');
  success(await request('auth/resend', { email }));
  assert.notEqual(token('verify'), first);
  rejected(await request('auth/verify', { token: first }));
  for (let i = 0; i < 3; i++) success(await request('auth/resend', { email }));
  assert.equal((await request('auth/resend', { email })).status, 429);
  assert.equal(mailbox.length, 5);
  success(await request('auth/verify', { token: token('verify') }));
});

test('O servidor rejeita sessão e link expirados mesmo quando o navegador os envia', async (t) => {
  const { db, request, createUser, token } = await fixture(t);
  const session = await createUser();
  success(await request('auth/forgot', { email }));
  db.exec('UPDATE auth_sessions SET expires = 0; UPDATE auth_tokens SET expires = 0;');
  rejected(await request('auth/reset', { token: token('reset'), password: replacement }));
  assert.equal(success(await request('auth/me', undefined, session)).user, null);
  rejected(await request('workspace', undefined, session));
});

test('Recuperação preserva privacidade, revoga sessões e não permite reutilizar o link', async (t) => {
  const { request, mailbox, token, login, createUser } = await fixture(t);
  const first = await createUser();
  const second = await login();
  const unknown = await request('auth/forgot', { email: 'outra@example.org' });
  assert.equal(mailbox.length, 1);
  const known = await request('auth/forgot', { email });
  assert.equal(unknown.status, known.status);
  assert.deepEqual(success(unknown), success(known));
  const reset = { token: token('reset'), password: replacement };
  rejected(await request('auth/verify', { token: reset.token }));
  success(await request('auth/reset', reset));
  rejected(await request('auth/reset', { ...reset, password }));
  for (const session of [first, second]) {
    assert.equal(success(await request('auth/me', undefined, session)).user, null);
    rejected(await request('workspace', undefined, session));
  }
  rejected(await request('auth/login', { email, password }));
  assert.equal((await login(email, replacement)).id, first.id);
});

test('Perfil, troca de senha e encerramento de sessão', async (t) => {
  const { request, createUser, login } = await fixture(t);
  const session = await createUser();
  const profile = { name: 'Lívia Souza', avatar: '' };
  rejected(await request('auth/profile', { ...profile, avatar: 'javascript:alert(1)' }, session));
  success(await request('auth/profile', profile, session));
  assert.equal(success(await request('auth/me', undefined, session)).user.name, profile.name);
  const change = { currentPassword: password, password: replacement };
  rejected(await request('auth/password', { ...change, currentPassword: replacement }, session));
  success(await request('auth/password', change, session));
  assert.equal(success(await request('auth/me', undefined, session)).user, null);
  const fresh = await login(email, replacement);
  success(await request('auth/logout', {}, fresh));
  assert.equal(success(await request('auth/me', undefined, fresh)).user, null);
  rejected(await request('auth/profile', profile, fresh));
});

test('Histórico privado por conta, protegido contra abas trocadas e conflitos de versão', async (t) => {
  const { request, createUser, login } = await fixture(t);
  const a = await createUser();
  const b = await createUser('bruno@example.org');
  const state = {
    chats: [
      { id: 'chat-1', title: 'Privada', updated: 100, messages: [{ role: 'user', content: 'Olá' }] },
    ],
    active: 'chat-1',
    theme: 'dark',
    model: '',
    system: '',
  };
  const read = (session) => request('workspace', undefined, session);
  const write = (session, headers) => request('workspace', { state, revision: 0 }, session, headers);
  rejected(await read());
  rejected(await write({ id: a.id }));
  rejected(await write(a, { origin: 'https://outro.example.org' }));
  rejected(await write({ cookie: a.cookie }));
  assert.deepEqual(success(await read(a)), { state: null, revision: 0 });
  assert.equal(success(await write(a)).revision, 1);
  const stale = await request(
    'workspace',
    { state: { ...state, chats: [], active: null }, revision: 0 },
    a,
  );
  assert.equal(stale.status, 409);
  const mixed = { cookie: b.cookie, id: a.id };
  rejected(await read(mixed));
  rejected(await write(mixed));
  assert.deepEqual(success(await read(b)), { state: null, revision: 0 });
  assert.deepEqual(success(await read(await login())), { state, revision: 1 });
});

test('Gateway exige sessão válida e o identificador da conta correspondente', async (t) => {
  const { request, createUser } = await fixture(t);
  const session = await createUser();
  const chat = { route: 'groq-fast', messages: [{ role: 'user', content: 'Olá' }] };
  for (const invalid of [{}, { cookie: session.cookie }, { ...session, id: 'outro' }]) {
    assert.equal((await request('orbit/health', {}, invalid)).status, 401);
    assert.equal((await request('orbit/chat', chat, invalid)).status, 401);
  }
  success(await request('orbit/health', {}, session));
});

test('Produção usa cookie seguro e não guarda senha ou sessão em texto puro', async (t) => {
  const { db, request, createUser } = await fixture(t, { dev: false });
  const session = await createUser();
  const me = await request('auth/me', undefined, session);
  assert.equal(success(me).user.id, session.id);
  assert.match(me.headers.get('cache-control'), /no-store/i);
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(session.id);
  assert.match(row.password_hash, /^scrypt/);
  assert.ok(!row.password_hash.includes(password));
  const secret = session.cookie.split('=')[1];
  assert.notEqual(db.prepare('SELECT hash FROM auth_sessions').get().hash, secret);
});
