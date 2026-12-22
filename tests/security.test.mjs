import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { createApi } from '../server/api.mjs';

const password = 'Senha-para-teste-42';
const origin = 'http://127.0.0.1:5500';
const owner = 'principal@example.org';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const letters = [];
  const handle = createApi({
    db,
    dev: true,
    env: { ORBIT_PUBLIC_URL: origin, ORBIT_ADMIN_EMAIL: owner },
    sendMail: async (letter) => {
      letters.push(letter);
    },
    fetcher: async () => {
      throw Error('Unexpected external fetch');
    },
  });
  async function call(action, payload, actor, extra = {}) {
    const req = Object.assign(
      Readable.from(payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))]),
      {
        url: '/api/auth/' + action,
        method: payload === undefined ? 'GET' : 'POST',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { origin, 'content-type': 'application/json', ...actor?.headers, ...extra },
      },
    );
    const headers = {};
    const res = {
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      writeHead(status, entries) {
        this.status = status;
        for (const [key, value] of Object.entries(entries)) this.setHeader(key, value);
      },
      end(text) {
        this.data = JSON.parse(text);
      },
    };
    assert.equal(await handle(req, res), true);
    return { status: res.status, data: res.data, headers };
  }
  async function login(email) {
    const r = await call('login', { email, password });
    assert.equal(r.status, 200);
    const user = r.data.user;
    return {
      ...user,
      headers: { 'x-orbit-user': user.id, cookie: r.headers['set-cookie'].split(';')[0] },
    };
  }
  async function create(email) {
    assert.equal(
      (await call('register', { name: 'Teste', email, password, role: 'admin' })).status,
      200,
    );
    const token = new URLSearchParams(new URL(letters.at(-1).url).hash.slice(1)).get('verify');
    assert.equal((await call('verify', { token })).status, 200);
    return login(email);
  }
  return { db, call, login, create, letters };
}

test('Sessões têm IDs independentes do cookie, escopo por conta e revogação seletiva e coletiva', async (t) => {
  const { db, call, login, create } = fixture(t);
  const a = await create('sessoes@example.org');
  assert.equal(a.role, undefined);
  const a2 = await login(a.email);
  const b = await create('outra@example.org');
  const list = await call('sessions', {}, a);
  assert.equal(list.status, 200);
  assert.equal(list.data.sessions.length, 2);
  const [self, other] = list.data.sessions;
  assert.equal(self.current, true);
  assert.equal(other.current, false);
  assert.equal(self.expires - self.created, 14 * 86400000);
  assert.equal((await call('sessions', {}, a2)).data.sessions[0].id, other.id);
  const [foreign] = (await call('sessions', {}, b)).data.sessions;
  const publicList = JSON.stringify(list.data);
  assert.ok(!publicList.includes(foreign.id));
  assert.ok(!publicList.includes(a.headers.cookie.split('=')[1]));
  for (const row of db.prepare('SELECT hash FROM auth_sessions').all()) {
    assert.ok(!publicList.includes(row.hash));
  }
  for (const id of [foreign.id, self.id, randomUUID()]) {
    assert.equal((await call('revoke', { id }, a)).status, 404);
  }
  assert.equal((await call('revoke', { id: other.id, others: true }, a)).status, 400);
  assert.equal((await call('revoke', { id: other.id }, a)).data.revoked, 1);
  assert.equal((await call('me', undefined, a2)).data.user, null);
  const a3 = await login(a.email);
  const a4 = await login(a.email);
  const result = await call('revoke', { others: true }, a);
  assert.equal(result.data.revoked, 2);
  assert.equal(result.data.sessions.length, 1);
  assert.equal(result.data.events[0].action, 'sessions.revoked');
  for (const session of [a3, a4]) assert.equal((await call('sessions', {}, session)).status, 401);
  for (const session of [a, b]) assert.equal((await call('sessions', {}, session)).status, 200);
  db.exec('UPDATE auth_limits SET attempts=1000');
  assert.equal((await call('logout', {}, a)).status, 200);
  assert.equal((await call('me', undefined, a)).data.user, null);
});

test('Exportação e exclusão exigem sessão correspondente, origem e confirmação. Uma falha reverte a exclusão inteira', async (t) => {
  const { db, call, login, create } = fixture(t);
  const a = await create('privada@example.org');
  const a2 = await login(a.email);
  const b = await create('vizinha@example.org');
  const confirmation = { currentPassword: password, confirmation: 'EXCLUIR' };
  for (const actor of [a, b]) {
    const state = { system: 'Informação privada ' + actor.id, chats: [] };
    db.prepare('INSERT INTO workspaces(user_id,state,revision) VALUES(?,?,1)').run(
      actor.id,
      JSON.stringify(state),
    );
    db.prepare('INSERT INTO files(id,user_id,name,mime,size,created) VALUES(?,?,?,?,?,?)').run(
      actor.id,
      actor.id,
      'privado.txt',
      'text/plain',
      3,
      Date.now(),
    );
    db.prepare('INSERT INTO file_contents(file_id,content) VALUES(?,?)').run(
      actor.id,
      Buffer.from('xyz'),
    );
    db.prepare('INSERT INTO gateway_usage (user_id,utc_day,attempts) VALUES(?,10,22)').run(actor.id);
    db.prepare('INSERT INTO gateway_stats (user_id,utc_day,provider,attempts) VALUES(?,10,?,22)').run(
      actor.id,
      'gemini',
    );
  }
  await call('forgot', { email: a.email });
  for (const action of ['sessions', 'export', 'delete', 'revoke']) {
    assert.equal((await call(action, confirmation)).status, 401);
    assert.equal((await call(action, confirmation, a, { 'x-orbit-user': b.id })).status, 401);
    assert.equal(
      (await call(action, confirmation, a, { origin: 'https://outro.example.org' })).status,
      403,
    );
  }
  assert.equal((await call('delete', { currentPassword: password }, a)).status, 400);
  assert.equal(
    (await call('delete', { ...confirmation, currentPassword: 'Senha-errada' }, a)).status,
    403,
  );
  assert.equal((await call('export', { currentPassword: 'Senha-errada' }, a)).status, 403);
  const result = await call('export', { currentPassword: password }, a);
  assert.equal(result.status, 200);
  assert.equal(result.data.profile.email, a.email);
  assert.equal(result.data.workspace.state.system, 'Informação privada ' + a.id);
  assert.equal(result.data.gatewayUsage.attempts, 22);
  assert.equal(result.data.gatewayStats.length, 1);
  assert.equal(result.data.sessions.length, 2);
  assert.equal(result.data.files.length, 1);
  assert.deepEqual(Object.keys(result.data.files[0]).sort(), ['created', 'id', 'mime', 'name', 'size']);
  assert.ok(result.data.events.some((e) => e.action === 'challenge.failed'));
  const content = JSON.stringify(result.data);
  for (const excluded of [
    password,
    'Senha-errada',
    a.headers.cookie.split('=')[1],
    b.id,
    b.email,
    'password_hash',
    'scrypt1:',
    ...db
      .prepare('SELECT hash FROM auth_tokens UNION ALL SELECT hash FROM auth_sessions')
      .all()
      .map((row) => row.hash),
  ]) {
    assert.ok(!content.includes(excluded));
  }
  db.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'simula falha interna'); END",
  );
  const failed = await call('delete', confirmation, a);
  assert.equal(failed.status, 500);
  assert.ok(!JSON.stringify(failed.data).includes('simula falha interna'));
  assert.equal((await call('sessions', {}, a)).data.sessions.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_tokens WHERE user_id=?').get(a.id).n, 1);
  db.exec('DROP TRIGGER fail_delete');
  const deleted = await call('delete', confirmation, a);
  assert.equal(deleted.status, 200);
  assert.match(deleted.headers['set-cookie'], /Max-Age=0/);
  for (const actor of [a, a2]) assert.equal((await call('me', undefined, actor)).data.user, null);
  for (const table of [
    'users',
    'auth_tokens',
    'auth_sessions',
    'workspaces',
    'files',
    'file_contents',
    'security_events',
    'gateway_usage',
    'gateway_stats',
  ]) {
    const column = table === 'users' ? 'id' : table === 'file_contents' ? 'file_id' : 'user_id';
    const count = db.prepare('SELECT count(*) n FROM ' + table + ' WHERE ' + column + '=?');
    assert.equal(count.get(a.id).n, 0, table);
    if (table !== 'auth_tokens') assert.ok(count.get(b.id).n > 0, table);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal((await call('login', { email: a.email, password })).status, 401);
});

test('Suspensão impede login, sessão, recuperação e troca por link anterior. A conta principal é protegida', async (t) => {
  const { db, call, create, letters } = fixture(t);
  const administrator = await create(owner);
  assert.equal(administrator.role, 'owner');
  assert.equal(
    (await call('delete', { confirmation: 'EXCLUIR', currentPassword: password }, administrator)).status,
    403,
  );
  const member = await create('membro@example.org');
  const profile = await call('profile', { name: 'Meu nome', avatar: '', role: 'owner' }, member);
  assert.equal(profile.data.user.role, undefined);
  const payload = { email: member.email };
  const recovery = await call('forgot', payload);
  const token = new URLSearchParams(new URL(letters.at(-1).url).hash.slice(1)).get('reset');
  const count = letters.length;
  // Model a stale row defensively, even if an external admin tool forgot to revoke it.
  db.prepare('UPDATE users SET suspended=1 WHERE id=?').run(member.id);
  assert.equal((await call('me', undefined, member)).data.user, null);
  assert.equal((await call('login', { ...payload, password })).data.code, 'SUSPENDED');
  assert.equal((await call('reset', { token, password })).data.code, 'INVALID_LINK');
  assert.deepEqual((await call('forgot', payload)).data, recovery.data);
  assert.equal(letters.length, count);
});
