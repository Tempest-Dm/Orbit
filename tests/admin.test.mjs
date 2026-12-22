import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createApi } from '../server/api.mjs';

// Drive the HTTP router against an isolated DB. No socket, external account or real session.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const now = Date.now();
  const day = Math.floor(now / 86400000);
  const origin = 'http://127.0.0.1:5500';
  const env = {
    ORBIT_ADMIN_EMAIL: 'OWNER@example.org',
    ORBIT_DAILY_REQUESTS: '47',
    ORBIT_STORAGE_MIB: '8',
    ORBIT_PUBLIC_URL: origin,
  };
  const api = createApi({
    db,
    dev: true,
    env,
    sendMail: async () => assert.fail('Unexpected email'),
    fetcher: async () => assert.fail('Unexpected upstream call'),
  });
  const people = db.prepare(
    'INSERT INTO users(id,name,email,password_hash,created,role,verified,suspended) VALUES (?,?,?,?,?,?,?,?)',
  );
  const cookies = new Map();
  function session(id, expires = now + 86400000) {
    const value = randomBytes(32).toString('base64url');
    cookies.set(id, 'orbit_session=' + value);
    const hash = createHash('sha256').update(value).digest('hex');
    db.prepare(
      'INSERT INTO auth_sessions(id,user_id,hash,created,last_seen,expires) VALUES(?,?,?,?,?,?)',
    ).run(randomBytes(10).toString('hex'), id, hash, now, now, expires);
  }
  function member(id, role = 'user', verified = 1, suspended = 0) {
    people.run(id, 'Conta ' + id, id + '@example.org', 'hash-interno', now, role, verified, suspended);
    if (verified && !suspended) session(id);
  }
  member('owner');
  member('admin', 'admin');
  member('reader');
  member('suspended', 'admin', 1, 1);
  member('pending', 'user', 0);
  db.prepare('INSERT INTO workspaces VALUES (?,?,?)').run('reader', '{"system":"privado-21"}', 13);
  db.prepare('INSERT INTO files VALUES (?,?,?,?,?,?)').run(
    'a',
    'reader',
    'conteudo-privado.txt',
    'text/plain',
    12,
    now,
  );
  db.prepare('INSERT INTO gateway_usage VALUES (?,?,?)').run('reader', day, 3);
  db.prepare('INSERT INTO gateway_stats VALUES (?,?,?,?,?,?,?,?)').run(
    'reader',
    day,
    'groq',
    3,
    1,
    1,
    0,
    8,
  );
  db.prepare('INSERT INTO gateway_stats VALUES (?,?,?,?,?,?,?,?)').run(
    'admin',
    day - 1,
    'groq',
    2,
    1,
    1,
    0,
    4,
  );
  async function request(actor, path, data, headers = {}, beforeRead) {
    const req = Readable.from(
      (async function* () {
        beforeRead?.();
        if (data !== undefined) yield Buffer.from(JSON.stringify(data));
      })(),
    );
    req.url = '/api/' + path;
    req.method = data === undefined ? 'GET' : 'POST';
    req.headers = {
      origin,
      'content-type': 'application/json',
      'x-orbit-user': actor,
      cookie: cookies.get(actor),
      ...headers,
    };
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(value) {
        this.body = JSON.parse(value);
      },
    };
    await api(req, res);
    return { status: res.status, body: res.body };
  }
  const update = (actor, id, action, version, fields = {}) =>
    request(actor, 'admin/update', { id, action, version, ...fields });
  return { db, request, member, session, update };
}

test('Admin exige sessão, origem, identidade da aba e privilégio real até em desenvolvimento', async (t) => {
  const { request, db } = fixture(t);
  for (const [path, body] of [
    ['summary', undefined],
    ['users', {}],
    ['audit', {}],
    ['update', {}],
  ]) {
    assert.equal((await request('anonymous', 'admin/' + path, body)).status, 401);
    assert.equal((await request('reader', 'admin/' + path, body)).status, 403);
    assert.equal(
      (await request('admin', 'admin/' + path, body, { 'x-orbit-user': 'reader' })).status,
      401,
    );
    assert.equal(
      (await request('owner', 'admin/' + path, body, { origin: 'https://other.example.org' })).status,
      403,
    );
  }
  assert.equal((await request('owner', 'admin/users')).status, 405);
  assert.equal((await request('admin', 'admin/missing', {})).status, 404);
  assert.equal((await request('owner', 'admin/users', { filter: 'invalid' })).status, 400);
  assert.equal((await request('owner', 'admin/users', { page: -1 })).status, 400);
  assert.equal((await request('owner', 'admin/users', { query: 'x'.repeat(5000) })).status, 413);
  const revoked = await request(
    'admin',
    'admin/update',
    { id: 'reader', version: 0, action: 'suspend' },
    {},
    () => db.prepare("UPDATE users SET role='user' WHERE id='admin'").run(),
  );
  assert.equal(revoked.status, 403);
  assert.equal(db.prepare("SELECT suspended FROM users WHERE id='reader'").get().suspended, 0);
});

test('Resumo e busca paginada respeitam contas únicas, sessões válidas e privacidade', async (t) => {
  const { db, request, session, member } = fixture(t);
  session('reader');
  member('expired');
  db.exec("UPDATE auth_sessions SET expires=1 WHERE user_id='expired'");
  const { body } = await request('admin', 'admin/summary');
  assert.deepEqual(body.counts, { total: 6, active: 3, pending: 1, suspended: 1 });
  assert.deepEqual(body.defaults, { dailyLimit: 47, storageLimit: 8 * 1024 * 1024 });
  assert.deepEqual(body.files, { count: 1, bytes: 12 });
  assert.deepEqual(body.providers, [
    { provider: 'groq', attempts: 3, successes: 1, failures: 1, cancelled: 0, averageMs: 4 },
  ]);
  for (const [filter, count] of [
    ['active', 3],
    ['verified', 4],
    ['pending', 1],
    ['suspended', 1],
    ['admins', 3],
  ]) {
    assert.equal((await request('owner', 'admin/users', { filter })).body.total, count);
  }
  const list = await request('admin', 'admin/users', { query: 'READER@' });
  assert.equal(list.body.total, 1);
  const [user] = list.body.items;
  assert.equal(user.state, 'active');
  assert.equal(user.role, 'user');
  assert.equal(user.attempts, 3);
  assert.equal(user.bytes, 12);
  assert.equal(user.version, 0);
  assert.equal(user.manageable, true);
  assert.equal((await request('owner', 'admin/users', { query: "%_'" })).body.total, 0);
  for (const path of ['admin/summary', 'admin/users', 'admin/audit']) {
    const result = await request('owner', path, path.endsWith('summary') ? undefined : {});
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /hash-interno|avatar|password|auth_sessions|privado|conversation|cookie|token/,
    );
  }
  for (let i = 0; i < 21; i++) member('more' + i);
  const p1 = (await request('admin', 'admin/users', {})).body;
  const p2 = (await request('admin', 'admin/users', { page: 1 })).body;
  assert.equal(p1.items.length, 20);
  assert.equal(p2.items.length, 7);
  assert.equal(new Set([...p1.items, ...p2.items].map((x) => x.id)).size, 27);
});

test('Proprietário e administrador têm permissões distintas. Suspensão invalida sessões e links', async (t) => {
  const { request, session, update, db } = fixture(t);
  for (const id of ['owner', 'admin', 'suspended', 'pending']) {
    assert.equal((await update('admin', id, 'suspend', 0)).status, 403);
  }
  assert.equal((await update('owner', 'owner', 'role', 0, { role: 'admin' })).status, 403);
  assert.equal((await update('admin', 'reader', 'role', 0, { role: 'admin' })).status, 403);
  assert.equal((await update('owner', 'reader', 'role', 0, { role: 'owner' })).status, 400);
  assert.equal((await update('owner', 'reader', 'role', 0, { role: 'admin' })).status, 200);
  assert.equal((await request('reader', 'admin/summary')).status, 401);
  session('reader');
  assert.equal((await request('reader', 'admin/summary')).status, 200);
  assert.equal((await update('admin', 'reader', 'suspend', 1)).status, 403);
  db.prepare("INSERT INTO auth_tokens VALUES('dummy','reader','reset',?)").run(Date.now() + 10000);
  assert.equal((await update('owner', 'reader', 'suspend', 1)).status, 200);
  assert.equal(db.prepare("SELECT count(*) AS n FROM auth_tokens WHERE user_id='reader'").get().n, 0);
  assert.equal((await request('reader', 'workspace')).status, 401);
  assert.equal((await update('admin', 'reader', 'reactivate', 2)).status, 403);
  assert.equal((await update('owner', 'reader', 'reactivate', 2)).status, 200);
  assert.equal((await request('reader', 'workspace')).status, 401);
  assert.equal((await update('owner', 'reader', 'role', 3, { role: 'user' })).status, 200);
  session('reader');
  assert.equal((await request('reader', 'admin/summary')).status, 403);
  assert.equal((await request('reader', 'workspace')).body.revision, 13);
  assert.equal((await request('owner', 'admin/audit', {})).body.total, 4);
});

test('Cotas são atômicas e auditáveis. Versões concorrentes e valores inválidos são recusados', async (t) => {
  const { db, request, update } = fixture(t);
  const save = (daily, storage, version = 0, extra = {}) =>
    update('admin', 'reader', 'limits', version, { daily, storage, ...extra });
  for (const value of [-1, 1.1, 100001, '1', {}, true, undefined])
    assert.equal((await save(value, 0)).status, 400);
  assert.equal((await save(2, 11 * 1024 ** 3)).status, 400);
  assert.equal((await save(2, 1, 0, { role: 'admin' })).status, 400);
  const results = await Promise.all([save(0, 0), save(0, 0)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  const row = () =>
    db
      .prepare("SELECT daily_limit AS daily, storage_limit AS storage FROM users WHERE id='reader'")
      .get();
  assert.deepEqual({ ...row() }, { daily: 0, storage: 0 });
  assert.equal((await save(null, null, 1)).status, 200);
  assert.deepEqual({ ...row() }, { daily: null, storage: null });
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM security_events WHERE user_id='reader'").get().n,
    2,
  );
  const events = (await request('admin', 'admin/audit', {})).body;
  assert.equal(events.total, 2);
  assert.deepEqual(events.items[0].details, {
    from: { daily: 0, storage: 0 },
    to: { daily: null, storage: null },
  });
  assert.doesNotMatch(JSON.stringify(events), /example.org|privado/);
  db.exec(
    "CREATE TRIGGER stop_audit BEFORE INSERT ON admin_events BEGIN SELECT RAISE(ABORT, 'internal failure'); END",
  );
  const blocked = await save(10, 40, 2);
  assert.equal(blocked.status, 500);
  assert.doesNotMatch(JSON.stringify(blocked.body), /internal failure/);
  assert.deepEqual({ ...row() }, { daily: null, storage: null });
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM security_events WHERE user_id='reader'").get().n,
    2,
  );
  db.exec("DELETE FROM users WHERE id='reader'");
  const anonymized = (await request('owner', 'admin/audit', {})).body;
  assert.equal(anonymized.total, 2);
  assert.equal(anonymized.items[0].subject, null);
  assert.equal(anonymized.items[0].subjectRef, null);
});

test('Busca administrativa encontra variações de acentos e caixa em português', async (t) => {
  const { request, db } = fixture(t);
  db.prepare('UPDATE users SET name=? WHERE id=?').run('Álvaro Gonçalves', 'reader');
  for (const query of ['álvaro', 'ALVARO', 'goncalves', 'GONÇALVES']) {
    const r = await request('owner', 'admin/users', { query });
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 1);
    assert.equal(r.body.items[0].id, 'reader');
  }
});

test('Limites por provedor inválidos não deixam o servidor iniciar sem teto', (t) => {
  for (const value of ['-1', 'oops', '0.5', 'Infinity']) {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    assert.throws(() => createApi({ db, dev: true, env: { ORBIT_LIMIT_GROQ: value } }), /Limite/);
  }
});
