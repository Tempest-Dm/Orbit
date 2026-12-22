import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { migrate, transaction, SCHEMA_VERSION } from '../server/database.mjs';
import { copyDatabase } from '../scripts/backup.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-migration-'));
  const path = (name) => join(dir, name + '.sqlite');
  const connections = [];
  function open(name) {
    const db = new DatabaseSync(path(name));
    connections.push(db);
    return db;
  }
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { path, open };
}

// Snapshot of the 2.1.0 DDL. Keep this fixture independent of the live schema.
function seed21(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      avatar TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE auth_sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX sessions_user ON auth_sessions(user_id);
    CREATE INDEX sessions_expiry ON auth_sessions(expires);
    CREATE TABLE auth_tokens (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE (user_id, kind)
    );
    CREATE TABLE auth_limits (
      scope TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX limits_expiry ON auth_limits(expires);
    CREATE TABLE workspaces (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      state TEXT NOT NULL, revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE gateway_usage (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      utc_day INTEGER NOT NULL, attempts INTEGER NOT NULL
    ) STRICT;
    INSERT INTO users VALUES('a','Lívia','a@example.org','','hash-1',1,1700000000000);
    INSERT INTO users VALUES('b','Bruno','b@example.org','','hash-2',1,1700000010000);
    INSERT INTO users VALUES('c','Clara','c@example.org','','hash-3',0,1700000020000);
    INSERT INTO auth_sessions VALUES('hash-sessao-a','a',1810000000000),('hash-sessao-b','b',1810000400000);
    INSERT INTO auth_tokens VALUES('hash-confirmar','c','verify',1810000000000);
    INSERT INTO auth_limits VALUES('hash-limite',3,1800000000000);
    INSERT INTO gateway_usage VALUES('a',20402,3),('b',20402,5);
  `);
  const chat = {
    id: 'x',
    title: 'Viagem',
    updated: 1700005555000,
    messages: [{ role: 'user', content: 'Roteiro para Belém?' }],
  };
  db.prepare('INSERT INTO workspaces VALUES(?, ?, ?)').run(
    'a',
    JSON.stringify({
      chats: [chat],
      active: 'x',
      theme: 'light',
      system: 'Responda em português.',
      model: 'orbit:smart',
    }),
    8,
  );
}

function previousState(db) {
  return [
    'SELECT id,name,email,avatar,password_hash,verified,created FROM users ORDER BY id',
    'SELECT hash,user_id,expires FROM auth_sessions ORDER BY hash',
    'SELECT * FROM auth_tokens',
    'SELECT * FROM auth_limits',
    'SELECT * FROM workspaces',
    'SELECT * FROM gateway_usage ORDER BY user_id',
  ].map((sql) => db.prepare(sql).all());
}

test('Migração 2.1 em disco mantém contas, tokens, cotas, revisões e sessões entre reaberturas', (t) => {
  const { open } = fixture(t);
  const original = open('source');
  seed21(original);
  const old = previousState(original);
  assert.equal(original.prepare('PRAGMA user_version').get().user_version, 0);
  original.close();
  const db = open('source');
  assert.equal(migrate(db), SCHEMA_VERSION);
  assert.deepEqual(previousState(db), old);
  assert.equal(
    db.prepare('SELECT attempts FROM gateway_server_usage WHERE utc_day=20402').get().attempts,
    8,
  );
  const sessions = db
    .prepare('SELECT id,hash,created,last_seen,expires FROM auth_sessions ORDER BY hash')
    .all();
  assert.equal(new Set(sessions.map((s) => s.id)).size, 2);
  for (const s of sessions) {
    assert.match(s.id, /^[0-9a-f-]{36}$/);
    assert.notEqual(s.id, s.hash);
    assert.equal(s.created, s.expires - 14 * 86400000);
    assert.equal(s.last_seen, s.created);
  }
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM users WHERE role='user' AND suspended=0 AND daily_limit IS NULL AND storage_limit IS NULL",
      )
      .get().n,
    3,
  );
  db.close();
  const again = open('source');
  migrate(again);
  assert.equal(again.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.deepEqual(
    again.prepare('SELECT id,hash,created,last_seen,expires FROM auth_sessions ORDER BY hash').all(),
    sessions,
  );
  assert.deepEqual(previousState(again), old);
  assert.deepEqual(again.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Uma falha reverte as alterações de esquema e versões futuras são recusadas', (t) => {
  const { open } = fixture(t);
  const db = open('bad');
  seed21(db);
  db.exec("PRAGMA foreign_keys=OFF; INSERT INTO gateway_usage VALUES('ausente',20402,1);");
  const previous = previousState(db);
  assert.throws(() => migrate(db), /referências inválidas/);
  assert.deepEqual(previousState(db), previous);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.ok(!db.prepare("SELECT name FROM pragma_table_info('users') WHERE name='role'").get());
  db.exec('PRAGMA user_version = 999');
  assert.throws(() => migrate(db), /incompatível/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 999);
  assert.equal(db.isTransaction, false);
});

test('Restrições e cascatas preservam a conta vizinha e anonimizam o log administrativo', (t) => {
  const { open } = fixture(t);
  const db = open('isolated');
  seed21(db);
  migrate(db);
  for (const set of ["role='owner'", 'daily_limit=-1', 'storage_limit=0.5', 'suspended=3']) {
    assert.throws(() => db.exec('UPDATE users SET ' + set), /constraint/i);
  }
  assert.throws(
    () =>
      transaction(db, () => {
        db.exec("UPDATE users SET suspended=1 WHERE id='a'");
        db.exec("INSERT INTO file_contents VALUES('ausente',X'01')");
      }),
    /foreign key/i,
  );
  assert.equal(db.prepare("SELECT suspended FROM users WHERE id='a'").get().suspended, 0);
  assert.throws(() => transaction(db, async () => {}), /síncrona/);
  db.exec(`
    INSERT INTO files VALUES('doc','a','a.txt','text/plain',1,1);
    INSERT INTO file_contents VALUES('doc', X'42');
    INSERT INTO security_events(user_id, action, created) VALUES('a','login',1);
    INSERT INTO admin_events(actor_id,subject_id,action,created) VALUES('b','a','suspend',2);
    INSERT INTO gateway_stats(user_id,utc_day,provider,attempts) VALUES('a',20402,'groq',2);
    DELETE FROM users WHERE id='a';
  `);
  for (const name of ['files', 'file_contents', 'security_events', 'workspaces', 'gateway_stats']) {
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + name).get().n, 0, name);
  }
  assert.equal(db.prepare('SELECT user_id FROM auth_sessions').get().user_id, 'b');
  assert.equal(db.prepare('SELECT user_id FROM gateway_usage').get().user_id, 'b');
  assert.equal(db.prepare('SELECT attempts FROM gateway_server_usage').get().attempts, 8);
  assert.equal(db.prepare('SELECT subject_id FROM admin_events').get().subject_id, null);
  assert.equal(db.prepare('SELECT actor_id FROM admin_events').get().actor_id, 'b');
});

test('Backup online inclui WAL e arquivos, restaura em outro caminho e revoga credenciais antigas', async (t) => {
  const { path, open } = fixture(t);
  const live = open('live');
  seed21(live);
  migrate(live);
  live.exec(`
    INSERT INTO files VALUES('doc','b','t.txt','text/plain',3,1);
    INSERT INTO file_contents VALUES('doc',X'414243');
  `);
  assert.ok(existsSync(path('live') + '-wal'));
  await copyDatabase('backup', path('live'), path('copy'));
  live.exec("DELETE FROM files WHERE id='doc'");
  await copyDatabase('restore', path('copy'), path('restored'));
  const restored = open('restored');
  assert.equal(
    restored.prepare('SELECT hex(content) AS bytes FROM file_contents').get().bytes,
    '414243',
  );
  assert.equal(restored.prepare('SELECT revision FROM workspaces').get().revision, 8);
  for (const table of ['auth_sessions', 'auth_tokens']) {
    assert.ok(live.prepare('SELECT * FROM ' + table).get());
    assert.equal(restored.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  }
  const snapshot = open('copy');
  assert.equal(snapshot.prepare('SELECT count(*) AS n FROM auth_sessions').get().n, 2);
  assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  await assert.rejects(copyDatabase('restore', path('copy'), path('live')), /já existe/);
  writeFileSync(path('orphan') + '-wal', 'guard');
  await assert.rejects(copyDatabase('restore', path('copy'), path('orphan')), /já existe/);
  assert.equal(readFileSync(path('orphan') + '-wal', 'utf8'), 'guard');
  await assert.rejects(copyDatabase('backup', path('missing'), path('fail')));
  assert.ok(!existsSync(path('fail')) && !existsSync(path('missing')));
});

test('Restauração de uma cópia 2.1 migra o novo banco e não altera a versão da origem', async (t) => {
  const { path, open } = fixture(t);
  const db = open('original');
  seed21(db);
  await copyDatabase('backup', path('original'), path('legacy'));
  await copyDatabase('restore', path('legacy'), path('restored'));
  assert.equal(open('legacy').prepare('PRAGMA user_version').get().user_version, 0);
  const restored = open('restored');
  assert.equal(restored.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(restored.prepare('SELECT revision FROM workspaces').get().revision, 8);
});

test('Duas conexões leem a mesma revisão e somente a primeira pode gravá-la', (t) => {
  const { open } = fixture(t);
  const first = open('concurrent');
  seed21(first);
  migrate(first);
  const second = open('concurrent');
  migrate(second);
  const read = (db) => db.prepare("SELECT state,revision FROM workspaces WHERE user_id='a'").get();
  const previous = read(first);
  assert.deepEqual(read(second), previous);
  const store = (db, value) =>
    db
      .prepare("UPDATE workspaces SET state=?, revision=revision+1 WHERE user_id='a' AND revision=?")
      .run(value, previous.revision).changes;
  const winner = JSON.stringify({ ...JSON.parse(previous.state), theme: 'dark' });
  transaction(first, () => {
    assert.equal(store(first, winner), 1);
    assert.deepEqual(read(second), previous);
  });
  assert.equal(store(second, previous.state), 0);
  assert.equal(read(second).state, winner);
  assert.equal(read(first).revision, previous.revision + 1);
});
