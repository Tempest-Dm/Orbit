import { isIP } from 'node:net';
import { createAccounts } from './accounts.mjs';
import { createGateway } from './gateway.mjs';
import { migrate } from './database.mjs';
import { createStorage } from './storage.mjs';
import { createAdmin } from './admin.mjs';
import { createUsage } from './usage.mjs';
import { createWorkspace } from './workspace.mjs';
import { HttpError, fail } from './http.mjs';
import { roleOf, limitsFor, setting } from './policy.mjs';

const publicAuth = new Set(['register', 'login', 'verify', 'resend', 'forgot', 'reset', 'me']);
const privateAuth = new Set(['password', 'profile', 'logout', 'sessions', 'revoke', 'export', 'delete']);
const gatewayPaths = new Set([
  '/api/orbit/chat',
  '/api/orbit/health',
  '/api/orbit/models',
  '/api/orbit/key-usage',
]);

// Keep method checks and authorization in one place. Unknown paths never become public.
function classify(path) {
  if (path.startsWith('/api/auth/')) {
    const action = path.slice(10);
    if (publicAuth.has(action)) return ['public', action === 'me' ? 'GET' : 'POST'];
    if (privateAuth.has(action)) return ['auth', 'POST'];
  }
  if (path === '/api/workspace') return ['history', 'GET PUT'];
  if (path === '/api/workspace/revision') return ['history', 'GET'];
  if (path === '/api/files' || path.startsWith('/api/files/')) return ['files', 'GET POST'];
  if (path.startsWith('/api/admin/')) return ['admin', 'GET POST'];
  if (gatewayPaths.has(path)) return ['gateway', 'POST'];
  throw new HttpError(404, 'Rota desconhecida.');
}

function createLimiter() {
  const counts = new Map();
  let window = -1;
  return (id, group, path) => {
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== window) {
      counts.clear();
      window = minute;
    }
    if (path === '/api/orbit/chat') return; // Gateway enforces configurable request limits.
    const bucket = path === '/api/auth/export' ? 'export' : group;
    const cap = { history: 300, admin: 120, files: 90, gateway: 90, auth: 60, export: 5 }[bucket];
    const key = id + ':' + bucket;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (n > cap) throw new HttpError(429, 'Muitas solicitações. Tente novamente em um minuto.');
  };
}

export function createApi({ db, env, dev = false, sendMail, fetcher = globalThis.fetch }) {
  const origin = new URL(env.ORBIT_PUBLIC_URL || (dev ? 'http://127.0.0.1:5500' : '')).origin;
  limitsFor({}, env);
  migrate(db);
  const accounts = createAccounts({ db, env, dev, sendMail });
  const current = accounts.current;
  const files = createStorage({ db, env, current });
  const adminCenter = createAdmin({ db, env, current });
  const workspace = createWorkspace(db, current);
  const usage = createUsage(db, env);
  const limit = createLimiter();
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
      setting(env['ORBIT_LIMIT_' + name.toUpperCase()], 0, Number.MAX_SAFE_INTEGER),
    ]),
  );
  const gateway = createGateway(keys, fetcher, limits);
  async function route(req, res, path) {
    const [group, methods] = classify(path);
    if (!methods.split(' ').includes(req.method)) throw new HttpError(405, 'Método não permitido.');
    const read = req.method === 'GET';
    if (
      ((!read || req.headers.origin !== undefined) && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    )
      throw new HttpError(403, 'Origem não autorizada.');
    if (!read && req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw new HttpError(415, 'Envie os dados em JSON.');
    if (env.ORBIT_TRUST_PROXY === '1') {
      const ip = req.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
      if (ip && isIP(ip)) req.orbitClientIp = ip;
    }
    if (group === 'public') return accounts.handle(req, res);
    const user = current(req);
    if (!user || user.id !== req.headers['x-orbit-user'])
      throw new HttpError(401, 'Sua sessão mudou ou expirou. Entre novamente.');
    if (path !== '/api/auth/logout') limit(user.id, group, path);
    const privileged = roleOf(user, env) !== 'user';
    switch (group) {
      case 'auth':
        return accounts.handle(req, res);
      case 'history':
        return workspace(req, res, user.id, path);
      case 'files':
        return files(req, res, user, path);
      case 'admin':
        if (!privileged) throw new HttpError(403, 'Acesso administrativo necessário.');
        return adminCenter(req, res, user, path);
      case 'gateway':
        return gateway(req, res, { id: user.id, admin: privileged, usage, current });
    }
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
    } catch (err) {
      fail(res, err);
    }
    return true;
  };
}
