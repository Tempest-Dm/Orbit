import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { migrate } from '../server/database.mjs';
import { createWorkspace } from '../server/workspace.mjs';
import { createSync } from '../src/core/sync.ts';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const state = (system) => ({ chats: [], active: null, model: '', system, theme: 'dark' });
function device(override = {}) {
  const history = { events: [], accepted: [], written: [], notified: [], retry: [], reads: 0 };
  const sync = createSync(1, {
    version: async () => 2,
    fetchState: async () => {
      history.reads++;
      return { revision: 2, state: state('outra aba') };
    },
    write: async (snapshot, revision) => {
      history.written.push([snapshot.system, revision]);
      return revision + 1;
    },
    status: (s) => history.events.push(s.phase),
    accept: (s) => history.accepted.push(s.system),
    canApply: () => true,
    notify: (r) => history.notified.push(r),
    retryIn: (d) => history.retry.push(d),
    ...override,
  });
  return { sync, history };
}

test('Dispositivo limpo puxa uma vez, preserva revisões e adia durante edição', async () => {
  let editing = true;
  const { sync, history } = device({ canApply: () => !editing });
  await sync.check();
  assert.equal(history.events.at(-1), 'deferred');
  assert.equal(history.reads, 0);
  editing = false;
  await sync.check();
  await sync.check();
  assert.deepEqual(history.accepted, ['outra aba']);
  assert.equal(history.reads, 1);
  sync.persist(state('resposta'));
  await tick();
  assert.deepEqual(history.written, [['resposta', 2]]);
  assert.equal(sync.dirty(), false);
});

test('Uma leitura atrasada não substitui um envio ocorrido durante a consulta', async () => {
  const slow = Promise.withResolvers();
  const { sync, history } = device({ fetchState: () => slow.promise });
  const check = sync.check();
  await tick();
  sync.persist(state('minha edição'));
  await tick();
  slow.resolve({ revision: 2, state: state('remoto') });
  await check;
  assert.deepEqual(history.accepted, []);
  assert.deepEqual(history.written, [['minha edição', 1]]);
});

test('Streaming agrupa mutações e mantém somente o snapshot mais recente na fila', async () => {
  const slow = Promise.withResolvers();
  const writes = [];
  const { sync, history } = device({
    write: async (s, n) => {
      writes.push(s.system);
      return n === 1 ? slow.promise : n + 1;
    },
  });
  sync.persist(state('pergunta'));
  sync.persist(state('aguardando'));
  await tick();
  sync.persist(state('parcial'));
  sync.persist(state('final'));
  assert.equal(sync.dirty(), true);
  slow.resolve(2);
  await tick();
  assert.deepEqual(writes, ['aguardando', 'final']);
  assert.deepEqual(history.notified, [2, 3]);
  assert.equal(sync.dirty(), false);
});

test('Em falha temporária, repete a revisão sem duplicar e depois envia o próximo estado', async () => {
  const writes = [];
  const { sync, history } = device({
    write: async (s, n) => {
      writes.push([s.system, n]);
      if (writes.length === 1) throw { status: 503 };
      return n + 1;
    },
  });
  sync.persist(state('um'));
  await tick();
  assert.equal(history.events.at(-1), 'offline');
  assert.equal(history.retry.length, 1);
  sync.persist(state('dois'));
  await tick();
  assert.deepEqual(writes, [
    ['um', 1],
    ['um', 1],
    ['dois', 2],
  ]);
  assert.equal(history.events.at(-1), 'saved');
});

test('Conflitos e rollback remoto preservam a versão local e bloqueiam sobrescrita', async () => {
  let calls = 0;
  const { sync, history } = device({
    write: async () => {
      calls++;
      throw { status: 409 };
    },
  });
  sync.persist(state('local'));
  await tick();
  sync.persist(state('local 2'));
  await sync.check(true);
  await sync.flush();
  assert.equal(calls, 1);
  assert.equal(sync.dirty(), true);
  assert.deepEqual(history.accepted, []);
  assert.equal(history.events.at(-1), 'conflict');
  const rollback = device({ version: async () => 0 });
  await rollback.sync.check();
  assert.equal(rollback.history.events.at(-1), 'conflict');
});

test('Após logout, resposta atrasada não atualiza a tela', async () => {
  const slow = Promise.withResolvers();
  const { sync, history } = device({ fetchState: () => slow.promise });
  const pending = sync.check();
  await tick();
  sync.stop();
  slow.resolve({ revision: 2, state: state('privado') });
  await pending;
  assert.deepEqual(history.accepted, []);
});

test('SQLite aceita repetição idêntica, recusa alteração concorrente e limita consulta por conta', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  migrate(db);
  for (const id of ['a', 'b'])
    db.prepare(
      'INSERT INTO users(id,name,email,password_hash,created,verified) VALUES(?,?,?,?,?,1)',
    ).run(id, id, id + '@example.org', 'fixture', Date.now());
  const workspace = createWorkspace(db, (req) => ({ id: req.uid }));
  async function call(uid, body, path = '/api/workspace') {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    Object.assign(req, { uid, headers: {}, method: body ? 'PUT' : 'GET' });
    const res = {
      writeHead(s) {
        this.status = s;
      },
      end(b) {
        this.body = JSON.parse(b);
      },
    };
    await workspace(req, res, uid, path);
    assert.equal(res.status, 200);
    return res.body;
  }
  const a = { revision: 0, state: state('primeira') };
  assert.deepEqual(await call('a', a), { revision: 1 });
  assert.deepEqual(await call('a', a), { revision: 1 });
  const race = await Promise.allSettled(
    ['A', 'B'].map((x) => call('a', { revision: 1, state: state(x) })),
  );
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(race.find((x) => x.status === 'rejected').reason.code, 'WORKSPACE_CONFLICT');
  assert.deepEqual(await call('a', null, '/api/workspace/revision'), { revision: 2 });
  assert.deepEqual(await call('b', null, '/api/workspace/revision'), { revision: 0 });
  await assert.rejects(call('a', a), (e) => e.status === 409);
});

test('PUT com 200 truncado repete o estado original antes da edição seguinte', async (t) => {
  const { api } = await import('../src/core/session.ts');
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(bodies.length === 1 ? '{"revi' : JSON.stringify({ revision: bodies.length }));
  });
  const { sync, history } = device({
    write: async (state, revision) => (await api('workspace', { state, revision })).revision,
  });
  sync.persist(state('original'));
  await tick();
  assert.equal(history.events.at(-1), 'offline');
  sync.persist(state('próxima'));
  await tick();
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(bodies[2].revision, 2);
  assert.deepEqual(history.notified, [2, 3]);
});

test('Resolução só substitui a cópia local com resposta íntegra e sem edição intermediária', async () => {
  const read = Promise.withResolvers();
  const responses = [
    () => Promise.reject(new Error('offline')),
    () => read.promise,
    () => ({ revision: 4, state: state('versão salva') }),
  ];
  const { sync, history } = device({
    fetchState: () => responses.shift()(),
    write: async (s, revision) => {
      if (revision !== 4) throw { status: 409 };
      return revision + 1;
    },
  });
  sync.persist(state('local'));
  await tick();
  await sync.resolveConflict();
  assert.equal(sync.dirty(), true);
  assert.equal(history.events.at(-1), 'conflict');
  const pending = sync.resolveConflict();
  await sync.resolveConflict();
  sync.persist(state('outra edição'));
  read.resolve({ revision: 3, state: state('atrasada') });
  await pending;
  assert.equal(sync.dirty(), true);
  assert.deepEqual(history.accepted, []);
  await sync.resolveConflict();
  assert.equal(sync.dirty(), false);
  assert.deepEqual(history.accepted, ['versão salva']);
  sync.persist(state('nova edição'));
  await tick();
  assert.deepEqual(history.notified, [5]);
});
