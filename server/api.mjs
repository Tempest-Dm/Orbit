import { isIP } from 'node:net';
import { createAccounts } from './accounts.mjs';
import { createGateway } from './gateway.mjs';
import { parseState } from '../src/core/storage.ts';

const MAX_WORKSPACE_BYTES = 12 * 1024 * 1024;
const publicAuth = new Set(['register', 'login', 'verify', 'resend', 'forgot', 'reset', 'me']);
const privateAuth = new Set(['password', 'profile', 'logout']);
const gatewayPaths = new Set([
  '/api/orbit/chat',
  '/api/orbit/health',
  '/api/orbit/models',
  '/api/orbit/key-usage',
]);

function reply(res, status, body) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function error(res, status, message) {
  reply(res, status, { error: message });
}

function createWorkspace(db, current) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      state TEXT NOT NULL,
      revision INTEGER NOT NULL
    ) STRICT
  `);
  const read = db.prepare('SELECT state, revision FROM workspaces WHERE user_id = ?');
  const insert = db.prepare('INSERT INTO workspaces VALUES (?, ?, 1) ON CONFLICT(user_id) DO NOTHING');
  const update = db.prepare(
    'UPDATE workspaces SET state = ?, revision = revision + 1 WHERE user_id = ? AND revision = ?',
  );

  async function store(req, res, userId) {
    const excessive = () =>
      error(res, 413, 'O histórico excede 12 MB. Exporte um backup e remova conversas antigas.');
    if (Number(req.headers['content-length']) > MAX_WORKSPACE_BYTES) return excessive();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > MAX_WORKSPACE_BYTES) return excessive();
      chunks.push(chunk);
    }

    // A password change or logout can revoke this session during a large upload.
    if (current(req)?.id !== userId)
      return error(res, 401, 'Sua sessão mudou ou expirou. Entre novamente.');
    let state, revision;
    try {
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      revision = input.revision;
      if (!Number.isSafeInteger(revision) || revision < 0) throw new Error();
      // Apply the same schema and interrupted-generation handling as a backup import.
      state = JSON.stringify(parseState(input.state));
      if (Buffer.byteLength(state) > MAX_WORKSPACE_BYTES) return excessive();
    } catch {
      return error(res, 400, 'Confira o formato e a versão do histórico.');
    }

    // A single conditional write avoids losing work saved by another tab or device.
    const result = revision === 0 ? insert.run(userId, state) : update.run(state, userId, revision);
    if (!result.changes)
      return error(
        res,
        409,
        'O histórico foi alterado em outra aba ou dispositivo. Exporte um backup antes de recarregar.',
      );
    reply(res, 200, { revision: revision + 1 });
  }

  const uploading = new Map();
  let uploads = 0;
  return async function workspace(req, res, userId) {
    if (req.method === 'GET') {
      const row = read.get(userId);
      return reply(
        res,
        200,
        row ? { state: JSON.parse(row.state), revision: row.revision } : { state: null, revision: 0 },
      );
    }
    // Bound pending upload buffers without blocking small reads from other tabs.
    const count = uploading.get(userId) ?? 0;
    if (count >= 2 || uploads >= 8)
      return error(res, 429, 'Muitos envios simultâneos. Tente novamente em instantes.');
    uploads++;
    uploading.set(userId, count + 1);
    try {
      await store(req, res, userId);
    } finally {
      uploads--;
      const remaining = uploading.get(userId) - 1;
      if (remaining) uploading.set(userId, remaining);
      else uploading.delete(userId);
    }
  };
}

function createUsage(db, env) {
  const configured = Number(env.ORBIT_DAILY_REQUESTS);
  const dailyLimit = Number.isSafeInteger(configured) && configured > 0 ? configured : 60;
  db.exec(`
    CREATE TABLE IF NOT EXISTS gateway_usage (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      utc_day INTEGER NOT NULL,
      attempts INTEGER NOT NULL
    ) STRICT
  `);
  const read = db.prepare('SELECT attempts FROM gateway_usage WHERE user_id = ? AND utc_day = ?');
  const reserve = db.prepare(`
    INSERT INTO gateway_usage(user_id, utc_day, attempts) VALUES (?, ?, 1)
    ON CONFLICT(user_id) DO UPDATE SET
      utc_day = excluded.utc_day,
      attempts = CASE WHEN utc_day = excluded.utc_day THEN attempts + 1 ELSE 1 END
    WHERE utc_day <> excluded.utc_day OR attempts < ?
  `);
  const utcDay = () => Math.floor(Date.now() / 86_400_000);
  return {
    snapshot: (id) => ({ dailyUsed: read.get(id, utcDay())?.attempts ?? 0, dailyLimit }),
    reserve: (id) => reserve.run(id, utcDay(), dailyLimit).changes === 1,
  };
}

function minuteLimit() {
  let window = 0;
  const counts = new Map();
  return (id, path) => {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== window) {
      counts.clear();
      window = minute;
    }
    const key = id + ':' + path;
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count <= (path === '/api/orbit/chat' ? 30 : path === '/api/workspace' ? 300 : 90);
  };
}

export function createApi({ db, env, dev = false, sendMail, fetcher = globalThis.fetch }) {
  const origin = new URL(env.ORBIT_PUBLIC_URL || (dev ? 'http://127.0.0.1:5500' : '')).origin;
  const accounts = createAccounts({ db, env, dev, sendMail });
  const workspace = createWorkspace(db, accounts.current);
  const usage = createUsage(db, env);
  const allow = minuteLimit();
  const adminEmail = env.ORBIT_ADMIN_EMAIL?.trim().toLowerCase();
  const keys = {
    openrouter: env.ORBIT_OPENROUTER_KEY,
    groq: env.ORBIT_GROQ_KEY,
    gemini: env.ORBIT_GEMINI_KEY,
    cloudflare: env.ORBIT_CLOUDFLARE_TOKEN,
    cloudflareAccount: env.ORBIT_CLOUDFLARE_ACCOUNT,
    cloudflareFree: env.ORBIT_CLOUDFLARE_FREE,
  };
  const limits = Object.fromEntries(
    ['openrouter', 'groq', 'gemini', 'cloudflare'].map((name) => [
      name,
      Number(env['ORBIT_LIMIT_' + name.toUpperCase()] || 0),
    ]),
  );
  const gateway = createGateway(keys, fetcher, limits);

  async function route(req, res, path) {
    const authPath = path.startsWith('/api/auth/') ? path.slice('/api/auth/'.length) : '';
    const auth = publicAuth.has(authPath) || privateAuth.has(authPath);
    const chats = path === '/api/workspace';
    if (!auth && !chats && !gatewayPaths.has(path)) return error(res, 404, 'Rota desconhecida.');

    const read = req.method === 'GET';
    if (chats ? !read && req.method !== 'PUT' : req.method !== (authPath === 'me' ? 'GET' : 'POST')) {
      return error(res, 405, 'Método não permitido.');
    }
    if ((!read || req.headers.origin !== undefined) && req.headers.origin !== origin) {
      return error(res, 403, 'Origem não autorizada.');
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return error(res, 403, 'Origem não autorizada.');
    if (
      !read &&
      req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json'
    ) {
      return error(res, 415, 'Envie os dados em JSON.');
    }
    if (env.ORBIT_TRUST_PROXY === '1') {
      // Only trust the nearest proxy's appended address, never the client-supplied prefix.
      const ip = req.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
      if (ip && isIP(ip)) req.orbitClientIp = ip;
    }

    if (publicAuth.has(authPath)) return accounts.handle(req, res);
    const user = accounts.current(req);
    // Cookies are shared between tabs. Never apply a tab's old state to a new login.
    if (!user || user.id !== req.headers['x-orbit-user']) {
      return error(res, 401, 'Sua sessão mudou ou expirou. Entre novamente.');
    }
    if (auth) return accounts.handle(req, res);
    if (!allow(user.id, path))
      return error(res, 429, 'Muitas solicitações. Tente novamente em um minuto.');
    if (chats) return workspace(req, res, user.id);
    const admin = dev || user.email.toLowerCase() === adminEmail;
    return gateway(req, res, { id: user.id, admin, usage, current: accounts.current });
  }

  return async (req, res) => {
    const path = req.url?.split('?')[0];
    if (!path?.startsWith('/api/')) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    req.url = path;
    try {
      await route(req, res, path);
    } catch {
      if (res.headersSent) res.destroy();
      else error(res, 500, 'Não foi possível concluir a solicitação. Tente novamente.');
    }
    return true;
  };
}
