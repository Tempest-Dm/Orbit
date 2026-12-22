import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createApi } from '../server/api.mjs';

// Sessões sintéticas com os mesmos cookies seguros e verificações da API de produção.
function fixture(t, fetcher = assert.fail) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const origin = 'https://orbit.example.test';
  const handle = createApi({
    db,
    env: {
      ORBIT_PUBLIC_URL: origin,
      ORBIT_ADMIN_EMAIL: 'principal@example.test',
      ORBIT_OPENROUTER_KEY: 'chave-simulada',
    },
    fetcher,
    sendMail: assert.fail,
  });
  function session(id) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const sessionId = randomUUID();
    db.prepare(
      'INSERT INTO auth_sessions(hash,user_id,id,created,last_seen,expires) VALUES (?,?,?,?,?,?)',
    ).run(createHash('sha256').update(token).digest('hex'), id, sessionId, now, now, now + 300000);
    return { id, sessionId, cookie: '__Host-orbit_session=' + token };
  }
  function member(name, role = 'user') {
    const id = randomUUID();
    db.prepare(
      'INSERT INTO users(id,name,email,role,password_hash,verified,created) VALUES(?,?,?,?,?,1,?)',
    ).run(id, name, name + '@example.test', role, 'simulação', Date.now());
    return session(id);
  }

  async function call(actor, path, data, duringRead) {
    const req = Readable.from(
      (async function* () {
        if (data === undefined) return;
        const body = JSON.stringify(data);
        yield Buffer.from(body.slice(0, 1));
        if (duringRead) await duringRead();
        yield Buffer.from(body.slice(1));
      })(),
    );
    req.url = '/api/' + path;
    req.method = data === undefined ? 'GET' : path === 'workspace' ? 'PUT' : 'POST';
    req.socket = { remoteAddress: '127.0.0.1' };
    req.headers = {
      origin,
      'content-type': 'application/json',
      cookie: actor.cookie,
      'x-orbit-user': actor.id,
    };
    const res = new EventEmitter();
    res.setHeader = () => {};
    res.writeHead = (status) => {
      res.status = status;
    };
    res.end = (body) => {
      res.body = typeof body === 'string' ? JSON.parse(body) : Buffer.from(body).toString();
      res.emit('finish');
    };
    assert.equal(await handle(req, res), true);
    return { status: res.status, body: res.body };
  }
  return {
    owner: member('principal'),
    admin: member('administrador', 'admin'),
    user: member('titular'),
    session,
    call,
  };
}

const history = (system, revision = 0) => ({ revision, state: { chats: [], system } });
const file = (text) => ({
  name: 'lembrete.txt',
  mime: 'text/plain',
  data: Buffer.from(text).toString('base64'),
});

test('Os privilégios administrativos não se estendem ao histórico nem aos arquivos de outra conta', async (t) => {
  const { call, owner, admin, user } = fixture(t);
  assert.equal((await call(user, 'workspace', history('privado'))).status, 200);
  const uploaded = await call(user, 'files/upload', file('original'));
  assert.equal(uploaded.status, 201);
  const id = uploaded.body.added;
  for (const actor of [owner, admin]) {
    const list = await call(actor, 'admin/users', { query: 'titular' });
    assert.equal(list.body.items[0].id, user.id);
    assert.equal(list.body.items[0].manageable, true);
    assert.deepEqual((await call(actor, 'workspace/revision')).body, { revision: 0 });
    const staleTab = { ...actor, id: user.id };
    assert.equal((await call(staleTab, 'workspace/revision')).status, 401);
    assert.equal((await call(staleTab, 'workspace', history('outra conta', 1))).status, 401);
    // O mesmo nome de arquivo e a mesma revisão em contas diferentes são independentes.
    assert.equal((await call(actor, 'workspace', history('administração'))).status, 200);
    const copy = await call(actor, 'files/upload', file('cópia'));
    assert.equal(copy.status, 201);
    assert.deepEqual(
      copy.body.files.map((f) => f.id),
      [copy.body.added],
    );
    assert.notEqual(copy.body.added, id);
    assert.equal((await call(actor, 'files/' + id)).status, 404);
    assert.equal((await call(actor, 'files/delete', { id })).status, 404);
    assert.equal((await call(actor, 'workspace')).body.state.system, 'administração');
  }
  assert.equal((await call(user, 'workspace')).body.state.system, 'privado');
  assert.equal((await call(user, 'files/' + id)).body, 'original');
});

test('Encerrar outra sessão durante a leitura do pedido preserva o arquivo, o perfil e a revisão', async (t) => {
  const { call, session, user } = fixture(t);
  assert.equal((await call(user, 'workspace', history('anterior'))).status, 200);
  const { added: id } = (await call(user, 'files/upload', file('preservado'))).body;
  for (const [path, body] of [
    ['workspace', history('pendente', 1)],
    ['files/delete', { id }],
    ['auth/profile', { name: 'pendente', avatar: '' }],
  ]) {
    const remote = session(user.id);
    let revoked;
    const result = await call(remote, path, body, async () => {
      revoked = await call(user, 'auth/revoke', { id: remote.sessionId });
    });
    assert.equal(revoked.body.revoked, 1);
    assert.equal(result.status, 401, path);
  }
  const saved = (await call(user, 'workspace')).body;
  assert.equal(saved.revision, 1);
  assert.equal(saved.state.system, 'anterior');
  assert.equal((await call(user, 'files/' + id)).body, 'preservado');
  assert.equal((await call(user, 'auth/me')).body.user.name, 'titular');
  assert.equal((await call(user, 'workspace', history('atualizado', 1))).body.revision, 2);
});

test('Perda de privilégio durante uma consulta impede a entrega de dados da chave do servidor', async (t) => {
  let demotion;
  const { call, owner, admin, session } = fixture(t, async () => {
    demotion = await call(owner, 'admin/update', {
      id: admin.id,
      action: 'role',
      role: 'user',
      version: 0,
    });
    return Response.json({ data: { usage: 87, limit: 123 } });
  });
  const result = await call(admin, 'orbit/key-usage', {});
  assert.equal(demotion.status, 200);
  assert.equal(result.status, 401);
  assert.doesNotMatch(JSON.stringify(result.body), /usage|limit|chave-simulada/);
  assert.equal((await call(admin, 'admin/summary')).status, 401);
  const ordinary = session(admin.id);
  assert.equal((await call(ordinary, 'orbit/key-usage', {})).status, 403);
  assert.equal((await call(ordinary, 'workspace')).status, 200);
});
