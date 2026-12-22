import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApi } from '../server/api.mjs';

const encode = (value) => Buffer.from(value).toString('base64');
const sample = { name: 'Notas (á).txt', mime: 'text/plain', data: encode('abcdef') };

// Seed time-limited synthetic logins so these HTTP tests exercise the private router
// without paying for scrypt on every storage case. No mail or provider calls.
async function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'orbit-files-'));
  const location = join(folder, 'local.sqlite');
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const env = {
    ORBIT_PUBLIC_URL: origin,
    ORBIT_STORAGE_MIB: '17',
    ORBIT_ADMIN_EMAIL: 'owner@example.org',
  };
  let db, handler;
  function restart() {
    db?.close();
    db = new DatabaseSync(location);
    handler = createApi({ db, env, dev: true, sendMail: assert.fail, fetcher: assert.fail });
  }
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    db?.close();
    rmSync(folder, { recursive: true, force: true });
  });
  restart();
  server.on('request', (req, res) => handler(req, res));

  function seed(name) {
    const cookie = randomBytes(32).toString('base64url');
    const id = randomUUID(),
      now = Date.now();
    db.prepare(
      "INSERT INTO users(id,name,email,password_hash,verified,created) VALUES(?,?,?,'fixture',1,?)",
    ).run(id, name, name + '@example.org', now);
    db.prepare(
      'INSERT INTO auth_sessions(hash,user_id,id,expires,created,last_seen) VALUES(?,?,?,?,?,?)',
    ).run(createHash('sha256').update(cookie).digest('hex'), id, randomUUID(), now + 300000, now, now);
    return {
      origin,
      'content-type': 'application/json',
      'x-orbit-user': id,
      cookie: 'orbit_session=' + cookie,
    };
  }
  const a = seed('alice'),
    b = seed('bruno'),
    owner = seed('owner');
  async function request(headers = a, path = '', body) {
    return fetch(origin + '/api/files' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  }
  function upload(body = sample, headers = a) {
    return request(headers, '/upload', body);
  }
  function setLimit(limit) {
    db.prepare('UPDATE users SET storage_limit=? WHERE id=?').run(limit, a['x-orbit-user']);
  }
  return {
    get db() {
      return db;
    },
    server,
    origin,
    a,
    b,
    owner,
    request,
    upload,
    restart,
    setLimit,
  };
}

test('Arquivos privados persistem e só o titular pode listar, baixar e excluir', async (t) => {
  const app = await fixture(t);
  const { a, b, owner, request, upload } = app;
  const uploaded = await upload();
  assert.equal(uploaded.status, 201);
  const { added: id, files, used, limit } = await uploaded.json();
  assert.equal(limit, 17 * 1024 ** 2);
  assert.equal(used, 6);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, sample.name);
  assert.equal(files[0].id, id);
  assert.match(id, /^[0-9a-f-]{36}$/);
  app.restart();
  assert.deepEqual((await (await request()).json()).files, files);
  for (const other of [b, owner]) {
    assert.deepEqual((await (await request(other)).json()).files, []);
    assert.equal((await request(other, '/' + id)).status, 404);
    assert.equal((await request(other, '/delete', { id })).status, 404);
    assert.equal((await request({ ...other, 'x-orbit-user': a['x-orbit-user'] }, '/' + id)).status, 401);
  }
  assert.equal((await request({}, '/' + id)).status, 401);
  assert.equal(
    (await request({ ...a, origin: 'https://blocked.example.org' }, '/delete', { id })).status,
    403,
  );
  const file = await request(a, '/' + id);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/octet-stream');
  assert.match(
    file.headers.get('content-disposition'),
    /^attachment; filename\*=UTF-8''Notas%20%28%C3%A1%29\.txt$/,
  );
  assert.match(file.headers.get('cache-control'), /no-store/);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await file.text(), 'abcdef');
  const deleted = await request(a, '/delete', { id });
  assert.equal((await deleted.json()).used, 0);
  assert.equal((await request(a, '/' + id)).status, 404);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM file_contents').get().n, 0);
});

test('A reserva é atômica, zero bloqueia e uma falha local não deixa metadados órfãos', async (t) => {
  const app = await fixture(t);
  const { a, b, request, upload, db, setLimit } = app;
  setLimit(0);
  assert.equal((await upload()).status, 413);
  setLimit(6);
  const attempts = await Promise.all([upload(), upload()]);
  assert.deepEqual(attempts.map((x) => x.status).sort(), [201, 413]);
  assert.equal((await attempts.find((x) => x.status === 413).json()).code, 'STORAGE_QUOTA');
  const { added: id } = await attempts.find((x) => x.status === 201).json();
  setLimit(2);
  assert.equal((await request(a, '/' + id)).status, 200);
  assert.equal((await request(a, '/delete', { id })).status, 200);
  setLimit(6);
  assert.equal((await upload()).status, 201);
  assert.equal((await upload(sample, b)).status, 201);
  db.prepare('DELETE FROM users WHERE id=?').run(a['x-orbit-user']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM files').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM file_contents').get().n, 1);
  db.exec(
    "CREATE TRIGGER reject_blob BEFORE INSERT ON file_contents BEGIN SELECT RAISE(ABORT,'fixture error'); END;",
  );
  const failed = await upload(sample, b);
  assert.equal(failed.status, 500);
  assert.doesNotMatch(await failed.text(), /fixture error/);
  assert.equal((await (await request(b)).json()).used, 6);
});

test('Nomes perigosos, tipos divergentes e tamanhos excessivos são rejeitados', async (t) => {
  const { a, request, upload } = await fixture(t);
  for (const name of [
    '../arquivo.txt',
    '..\\arquivo.txt',
    'a%2Fb.txt',
    'config.env',
    'con.txt',
    'a\u202e.txt',
    'a\nb.txt',
    '../a',
    'x.html',
  ]) {
    assert.ok([400, 415].includes((await upload({ ...sample, name })).status), name);
  }
  for (const data of ['', 'abc=de=', '@@@@', '____']) {
    assert.equal((await upload({ ...sample, data })).status, 400);
  }
  for (const [name, mime, data] of [
    ['a.png', 'image/png', sample.data],
    ['a.pdf', 'application/pdf', sample.data],
    ['a.txt', 'text/plain', encode([0xff, 0xfe])],
    ['a.txt', 'image/jpeg', sample.data],
    ['b.svg', 'image/svg+xml', encode('<svg/>')],
  ]) {
    assert.equal((await upload({ name, mime, data })).status, 415);
  }
  assert.equal((await request(a, '/delete', { id: ['id'] })).status, 404);
  assert.equal((await request(a, '/..%2Fbackup.sqlite')).status, 404);
  assert.equal(
    (await upload({ ...sample, data: encode(Buffer.alloc(5 * 1024 ** 2 + 1, 0x61)) })).status,
    413,
  );
  assert.deepEqual((await (await request()).json()).files, []);
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal((await upload({ name: 'icone.PNG', mime: 'image/png', data: png })).status, 201);
  const boundary = await upload({
    name: 'notas.md',
    mime: '',
    data: encode(Buffer.alloc(5 * 1024 ** 2, 0x61)),
  });
  assert.equal(boundary.status, 201);
  assert.equal((await boundary.json()).used, 5 * 1024 ** 2 + Buffer.from(png, 'base64').length);
});

test('Uploads em andamento têm limite e precisam de sessão válida até o fim', async (t) => {
  const { server, origin, a, upload, request, db } = await fixture(t);
  async function begin() {
    const handled = once(server, 'request');
    const req = httpRequest(origin + '/api/files/upload', { method: 'POST', headers: a });
    const response = once(req, 'response');
    req.write('{');
    await handled;
    return async () => {
      req.end(JSON.stringify(sample).slice(1));
      const [res] = await response;
      res.resume();
      return res.statusCode;
    };
  }
  const first = await begin(),
    second = await begin();
  assert.equal((await upload()).status, 429);
  assert.equal(await first(), 201);
  assert.equal((await upload()).status, 201);
  db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(a['x-orbit-user']);
  assert.equal(await second(), 401);
  assert.equal((await request()).status, 401);
  assert.equal(db.prepare('SELECT count(*) AS n FROM files').get().n, 2);
});
