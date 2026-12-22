import { randomUUID } from 'node:crypto';

// A callback must finish before the connection is released to any other request.
export function transaction(db, fn) {
  if (fn.constructor?.name === 'AsyncFunction') throw new TypeError('A transação deve ser síncrona.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    if (typeof value?.then === 'function') throw new TypeError('A transação deve ser síncrona.');
    db.exec('COMMIT');
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

// Version zero can be either an empty database or a 2.1 installation.
function baseline(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      avatar TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_sessions (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON auth_sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON auth_sessions(expires);
    CREATE TABLE IF NOT EXISTS auth_tokens (
      hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE (user_id, kind)
    );
    CREATE TABLE IF NOT EXISTS auth_limits (
      scope TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS limits_expiry ON auth_limits(expires);
    CREATE TABLE IF NOT EXISTS workspaces (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      state TEXT NOT NULL, revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS gateway_usage (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      utc_day INTEGER NOT NULL, attempts INTEGER NOT NULL
    ) STRICT;
  `);
}

function foundation(db) {
  db.exec(`
    ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin'));
    ALTER TABLE users ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0,1));
    ALTER TABLE users ADD COLUMN daily_limit INTEGER CHECK (
      daily_limit IS NULL OR (typeof(daily_limit)='integer' AND daily_limit >= 0)
    );
    ALTER TABLE users ADD COLUMN storage_limit INTEGER CHECK (
      storage_limit IS NULL OR (typeof(storage_limit)='integer' AND storage_limit >= 0)
    );
    CREATE INDEX users_created ON users(created DESC, id DESC);
    CREATE INDEX users_verified ON users(verified, created DESC, id DESC);
    CREATE INDEX users_suspended ON users(suspended, created DESC, id DESC);
    CREATE INDEX users_role ON users(role, created DESC, id DESC);

    ALTER TABLE auth_sessions ADD COLUMN id TEXT NOT NULL DEFAULT '';
    ALTER TABLE auth_sessions ADD COLUMN created INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE auth_sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX tokens_expiry ON auth_tokens(expires);

    CREATE TABLE security_events (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL, created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX security_by_user ON security_events(user_id, created DESC, id DESC);
    CREATE INDEX security_by_date ON security_events(created);

    CREATE TABLE admin_events (
      id INTEGER PRIMARY KEY,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      subject_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL, details TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details)),
      created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX admin_by_date ON admin_events(created DESC, id DESC);
    CREATE INDEX admin_by_actor ON admin_events(actor_id);
    CREATE INDEX admin_by_subject ON admin_events(subject_id);

    CREATE TABLE files (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL CHECK (size >= 0),
      created INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX files_by_user ON files(user_id, created DESC, id DESC, size);
    CREATE TABLE file_contents (
      file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
      content BLOB NOT NULL
    ) STRICT;

    CREATE TABLE gateway_server_usage (
      utc_day INTEGER PRIMARY KEY, attempts INTEGER NOT NULL CHECK (attempts >= 0)
    ) STRICT;
    INSERT INTO gateway_server_usage (utc_day, attempts)
      SELECT utc_day, sum(attempts) FROM gateway_usage GROUP BY utc_day;

    CREATE TABLE gateway_stats (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      utc_day INTEGER NOT NULL, provider TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      successes INTEGER NOT NULL DEFAULT 0 CHECK (successes >= 0),
      failures INTEGER NOT NULL DEFAULT 0 CHECK (failures >= 0),
      cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled >= 0),
      latency_ms INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
      PRIMARY KEY (user_id, utc_day, provider)
    ) STRICT;
    CREATE INDEX gateway_by_day ON gateway_stats(utc_day, provider);
  `);

  // 2.1 stored only the expiry, exactly fourteen days after sign-in.
  // Never derive the public ID from a session secret or mark it active now.
  const lifetime = 14 * 86_400_000;
  const batch = db.prepare(
    'SELECT rowid, expires FROM auth_sessions WHERE rowid > ? ORDER BY rowid LIMIT 512',
  );
  const update = db.prepare('UPDATE auth_sessions SET id=?, created=?, last_seen=? WHERE rowid=?');
  let last = Number.MIN_SAFE_INTEGER;
  for (;;) {
    const rows = batch.all(last);
    if (!rows.length) break;
    for (const { rowid, expires } of rows) {
      const created = Math.max(0, expires - lifetime);
      update.run(randomUUID(), created, created, rowid);
      last = rowid;
    }
  }
  db.exec(`
    CREATE UNIQUE INDEX sessions_public_id ON auth_sessions(id);
    CREATE INDEX sessions_seen ON auth_sessions(last_seen);
    CREATE TRIGGER sessions_require_id BEFORE INSERT ON auth_sessions
    WHEN NEW.id = '' OR NEW.created <= 0 OR NEW.last_seen <= 0
    BEGIN SELECT RAISE(ABORT, 'Incomplete session'); END;
  `);
}

const migrations = [baseline, foundation];
export const SCHEMA_VERSION = migrations.length;

export function migrate(db) {
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  if (!db.prepare('PRAGMA foreign_keys').get().foreign_keys)
    throw new Error('O banco precisa de chaves estrangeiras ativas.');
  // Read the version under the write lock, even if two instances start together.
  return transaction(db, () => {
    const { user_version: current } = db.prepare('PRAGMA user_version').get();
    if (current < 0 || current > SCHEMA_VERSION)
      throw new Error('Versão incompatível do banco. Use a versão correta do Orbit.');
    for (let i = current; i < SCHEMA_VERSION; i++) {
      migrations[i](db);
      db.exec('PRAGMA user_version = ' + (i + 1));
    }
    if (current !== SCHEMA_VERSION && db.prepare('PRAGMA foreign_key_check').get())
      throw new Error('A migração encontrou referências inválidas no banco.');
    return SCHEMA_VERSION;
  });
}
