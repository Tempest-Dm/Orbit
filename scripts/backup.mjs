import { backup, DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { migrate, SCHEMA_VERSION, transaction } from '../server/database.mjs';

function check(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version < 0 || version > SCHEMA_VERSION) throw new Error('Versão de banco incompatível.');
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
    .all()
    .map((r) => r.name);
  const expected = [
    'users',
    'auth_sessions',
    'auth_tokens',
    'auth_limits',
    'workspaces',
    'gateway_usage',
  ];
  if (version >= 2)
    expected.push(
      'files',
      'file_contents',
      'security_events',
      'admin_events',
      'gateway_stats',
      'gateway_server_usage',
    );
  if (!expected.every((name) => tables.includes(name))) throw new Error('Esquema do Orbit incompleto.');
  if (
    db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw new Error('A cópia não passou na verificação de integridade.');
}

function assertNewPath(destination) {
  if (['', '-wal', '-shm', '-journal'].some((suffix) => existsSync(destination + suffix)))
    throw new Error('O destino ou um arquivo auxiliar já existe. Escolha um caminho novo.');
}

export async function copyDatabase(action, source, destination) {
  if (!['backup', 'restore'].includes(action) || !source || !destination)
    throw new Error('Uso: node scripts/backup.mjs backup|restore origem.sqlite destino.sqlite');
  const target = resolve(destination);
  assertNewPath(target);
  // Work under the destination directory so the final hard link is atomic and refuses replacement.
  const temp = mkdtempSync(join(dirname(target), '.orbit-copy-'));
  try {
    const file = join(temp, 'orbit.sqlite');
    const input = new DatabaseSync(resolve(source), { readOnly: true });
    try {
      await backup(input, file);
    } finally {
      input.close();
    }
    chmodSync(file, 0o600);
    const copy = new DatabaseSync(file);
    try {
      // Consolidate the copy into a self-contained file. The server re-enables WAL at startup.
      copy.exec('PRAGMA journal_mode=DELETE');
      check(copy);
      if (action === 'restore') {
        migrate(copy);
        // An old snapshot must not revive a session or link revoked after it was taken.
        transaction(copy, () => copy.exec('DELETE FROM auth_sessions; DELETE FROM auth_tokens;'));
        check(copy);
      }
    } finally {
      copy.close();
    }
    assertNewPath(target);
    linkSync(file, target);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    await copyDatabase(...process.argv.slice(2));
    console.log('Cópia concluída e verificada.');
  } catch (err) {
    console.error('Falha ao copiar o banco.', err.message);
    process.exitCode = 1;
  }
}
