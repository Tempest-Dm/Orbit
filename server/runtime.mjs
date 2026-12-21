import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { createApi } from './api.mjs';

export function openService(settings, dev = false) {
  // Development never uses production credentials for outgoing mail or its database.
  const env = dev
    ? {
        ...settings,
        ORBIT_PUBLIC_URL: 'http://127.0.0.1:5500',
        ORBIT_RESEND_KEY: '',
        ORBIT_MAIL_FROM: '',
        ORBIT_TRUST_PROXY: '0',
      }
    : settings;
  if (
    !dev &&
    (!env.ORBIT_PUBLIC_URL?.startsWith('https://') ||
      new URL(env.ORBIT_PUBLIC_URL).origin !== env.ORBIT_PUBLIC_URL ||
      !env.ORBIT_RESEND_KEY?.trim() ||
      !env.ORBIT_MAIL_FROM?.trim())
  ) {
    throw new Error(
      'Configure ORBIT_PUBLIC_URL (https, sem barra final), ORBIT_RESEND_KEY e ORBIT_MAIL_FROM. Para testar localmente use npm run dev.',
    );
  }
  const folder = dev ? join(homedir(), '.orbit-dev') : resolve(env.ORBIT_DATA_DIR || './data');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(join(folder, 'orbit.sqlite'));
  database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return { api: createApi({ db: database, env, dev }), close: () => database.close() };
}
