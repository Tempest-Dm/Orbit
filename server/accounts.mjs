import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createMailer } from './mail.mjs';

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const SESSION_TTL = 14 * DAY;
const MAX_AVATAR = 100 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const digest = (text) => createHash('sha256').update(text).digest('hex');
const randomToken = () => randomBytes(32).toString('base64url');
const derive = promisify(scrypt);
const actions = new Set([
  'register',
  'resend',
  'forgot',
  'verify',
  'reset',
  'login',
  'logout',
  'profile',
  'password',
]);

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function valid(condition, message) {
  if (!condition) throw new RequestError(400, message);
}

async function readBody(req, maxSize) {
  const oversized = new RequestError(413, 'Dados muito grandes.');
  if (Number(req.headers['content-length']) > maxSize) throw oversized;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSize) throw oversized;
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {}
  valid(body && typeof body === 'object' && !Array.isArray(body), 'Envie os dados como JSON.');
  return body;
}

function readEmail(input) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  const [local, domain] = email.split('@');
  valid(
    email.length <= 254 &&
      local.length <= 64 &&
      !local.startsWith('.') &&
      !local.endsWith('.') &&
      !email.includes('..') &&
      /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/.test(email) &&
      domain.includes('.') &&
      domain
        .split('.')
        .every(
          (label) =>
            label.length > 0 && label.length <= 63 && !label.startsWith('-') && !label.endsWith('-'),
        ),
    'Informe um e-mail válido.',
  );
  return email;
}

function readName(input) {
  const name = typeof input === 'string' ? input.trim() : '';
  valid(
    name && name.length <= 80 && name.isWellFormed() && !/[\x00-\x1F\x7F]/.test(name),
    'Informe um nome de até 80 caracteres.',
  );
  return name;
}

function readPassword(value) {
  valid(
    typeof value === 'string' &&
      value.isWellFormed() &&
      value.trim() &&
      value.length >= 10 &&
      value.length <= 128,
    'A senha deve ter entre 10 e 128 caracteres.',
  );
  return value;
}

function readAvatar(url) {
  if (url === '') return '';
  const prefix = 'data:image/jpeg;base64,';
  const error = 'Use uma imagem JPEG de até 100 KB.';
  valid(typeof url === 'string' && url.startsWith(prefix), error);
  const data = url.slice(prefix.length);
  const bytes = Buffer.from(data, 'base64');
  valid(
    bytes.length <= MAX_AVATAR &&
      bytes.toString('base64') === data &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217,
    error,
  );
  return url;
}

// Version the scrypt parameters and bound memory when multiple requests arrive together.
let deriving = 0;
async function hashPassword(password, salt = randomToken()) {
  if (deriving >= 4) throw new RequestError(503, 'O servidor está ocupado. Tente em instantes.');
  deriving++;
  try {
    const key = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 });
    return 'scrypt1:' + salt + ':' + key.toString('base64url');
  } finally {
    deriving--;
  }
}

async function matches(password, stored) {
  // Work through scrypt even when the supplied e-mail is unknown.
  const candidate = await hashPassword(password, stored?.split(':')[1]);
  return (
    !!stored &&
    stored.length === candidate.length &&
    timingSafeEqual(Buffer.from(candidate), Buffer.from(stored))
  );
}

function publicUser({ id, name, email, avatar }) {
  return { id, name, email, avatar };
}

export function createAccounts({ db, env = {}, dev = false, sendMail }) {
  const base = new URL(env.ORBIT_PUBLIC_URL || (dev ? 'http://127.0.0.1:5500' : ''));
  const secure = base.protocol === 'https:';
  if ((!secure && !(dev && base.protocol === 'http:')) || base.href !== base.origin + '/')
    throw new Error('Informe apenas a origem em ORBIT_PUBLIC_URL. Em produção, use HTTPS.');
  const deliver = sendMail ?? createMailer(env, dev);
  const cookieName = secure ? '__Host-orbit_session' : 'orbit_session';
  const cookie = (value, seconds) =>
    `${cookieName}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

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
  `);

  // All writes in a transaction are synchronous. Never hold a database lock across await.
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const userByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const sessionQuery = db.prepare(`SELECT u.id,u.name,u.email,u.avatar FROM users u
    JOIN auth_sessions s ON u.id=s.user_id WHERE s.hash=? AND s.expires>? AND u.verified=1`);
  const limitQuery = db.prepare(`INSERT INTO auth_limits (scope,attempts,expires) VALUES (?,1,?)
    ON CONFLICT(scope) DO UPDATE SET
      attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
      expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
    RETURNING attempts`);
  let nextCleanup = 0;

  function withinLimit(scope, max, interval = 15 * MINUTE) {
    const now = Date.now();
    if (now >= nextCleanup) {
      db.prepare('DELETE FROM auth_sessions WHERE expires<=?').run(now);
      db.prepare('DELETE FROM auth_tokens WHERE expires<=?').run(now);
      db.prepare('DELETE FROM auth_limits WHERE expires<=?').run(now);
      db.prepare(
        `DELETE FROM users WHERE verified=0 AND created<=? AND NOT EXISTS
        (SELECT 1 FROM auth_tokens WHERE user_id=users.id)`,
      ).run(now - 7 * DAY);
      nextCleanup = now + 5 * MINUTE;
    }
    const { attempts } = limitQuery.get(digest(scope), now + interval, now, now);
    return attempts <= max;
  }

  function limit(scope, max, interval) {
    if (!withinLimit(scope, max, interval))
      throw new RequestError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
  }

  function sessionHash(req) {
    const part = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookieName + '='));
    const value = part?.slice(cookieName.length + 1);
    return value && TOKEN.test(value) ? digest(value) : '';
  }

  function current(req) {
    const hash = sessionHash(req);
    return hash ? (sessionQuery.get(hash, Date.now()) ?? null) : null;
  }

  function requireUser(req) {
    const user = current(req);
    if (!user) throw new RequestError(401, 'Entre na sua conta para continuar.');
    return user;
  }

  function issueLink(user, kind) {
    const token = randomToken();
    const expires = Date.now() + (kind === 'verify' ? DAY : 30 * MINUTE);
    db.prepare('INSERT OR REPLACE INTO auth_tokens (hash,user_id,kind,expires) VALUES (?,?,?,?)').run(
      digest(token),
      user.id,
      kind,
      expires,
    );
    return { to: user.email, kind, url: `${base.origin}/#${kind}=${token}` };
  }

  function linkOwner(token, kind) {
    const error = 'Link inválido ou expirado. Solicite outro link.';
    if (typeof token !== 'string' || !TOKEN.test(token))
      throw new RequestError(400, error, 'INVALID_LINK');
    const row = db
      .prepare('SELECT user_id FROM auth_tokens WHERE hash=? AND kind=? AND expires>?')
      .get(digest(token), kind, Date.now());
    if (!row) throw new RequestError(400, error, 'INVALID_LINK');
    return row.user_id;
  }

  function revoke(userId) {
    db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(userId);
    db.prepare('DELETE FROM auth_tokens WHERE user_id=?').run(userId);
    const { email } = db.prepare('SELECT email FROM users WHERE id=?').get(userId);
    db.prepare('DELETE FROM auth_limits WHERE scope=?').run(digest('login:' + email));
  }

  function mailFailure() {
    console.error(
      '[Orbit] Não foi possível enviar o e-mail. Confira o Resend e o domínio do remetente.',
    );
  }

  async function recover(email) {
    // The account-specific quota must not reveal prior recovery requests.
    if (!withinLimit('reset:' + email, 5)) return;
    const user = userByEmail.get(email);
    if (user?.verified) await deliver(issueLink(user, 'reset'));
  }

  async function requestMail(action, ip, data) {
    const email = readEmail(data.email);
    limit('mail:' + ip, 30, 60 * MINUTE);
    if (action === 'forgot') {
      // Finish the public response before doing any address-specific work.
      // Local tests and the development terminal expect links synchronously.
      if (dev) await recover(email).catch(mailFailure);
      else setImmediate(() => void recover(email).catch(mailFailure));
      return;
    }
    limit('verify:' + email, 5);
    let letter;
    if (action === 'register') {
      const name = readName(data.name);
      const hash = await hashPassword(readPassword(data.password));
      letter = transaction(() => {
        const existing = userByEmail.get(email);
        if (existing?.verified) return;
        // A new registration replaces pending credentials and invalidates their old link together.
        const id = existing?.id ?? randomUUID();
        db.prepare(
          `INSERT INTO users (id,name,email,password_hash,created) VALUES (?,?,?,?,?)
          ON CONFLICT(email) DO UPDATE SET name=excluded.name,password_hash=excluded.password_hash,
          created=excluded.created`,
        ).run(id, name, email, hash, Date.now());
        return issueLink({ id, email }, 'verify');
      });
    } else {
      const user = userByEmail.get(email);
      if (user && !user.verified) letter = issueLink(user, 'verify');
    }
    if (!letter) return;
    // In production, the response cannot disclose whether an address exists via
    // delivery latency or provider errors. Keep links and addresses out of logs.
    const pending = Promise.resolve()
      .then(() => deliver(letter))
      .catch(() => {
        mailFailure();
        if (dev)
          throw new RequestError(503, 'Não foi possível enviar o e-mail. Tente novamente em instantes.');
      });
    if (dev) await pending;
  }

  async function login(req, res, data) {
    const email = readEmail(data.email);
    const password = readPassword(data.password);
    limit('login:' + email, 8);
    const stored = userByEmail.get(email)?.password_hash;
    const matched = await matches(password, stored);
    const token = randomToken();
    const user = transaction(() => {
      const live = userByEmail.get(email);
      if (!matched || !live || live.password_hash !== stored)
        throw new RequestError(401, 'E-mail ou senha incorretos.');
      if (!live.verified)
        throw new RequestError(403, 'Confirme seu e-mail antes de entrar.', 'UNVERIFIED');
      db.prepare('DELETE FROM auth_sessions WHERE hash=?').run(sessionHash(req));
      db.prepare('INSERT INTO auth_sessions (hash,user_id,expires) VALUES (?,?,?)').run(
        digest(token),
        live.id,
        Date.now() + SESSION_TTL,
      );
      db.prepare('DELETE FROM auth_limits WHERE scope=?').run(digest('login:' + email));
      return publicUser(live);
    });
    res.setHeader('Set-Cookie', cookie(token, SESSION_TTL / 1000));
    return { user };
  }

  async function processRequest(req, res) {
    const action = req.url.slice('/api/auth/'.length);
    if (action === 'me' && req.method === 'GET') return { user: current(req) };
    if (!actions.has(action)) throw new RequestError(404, 'Rota de conta não encontrada.');
    if (req.method !== 'POST') throw new RequestError(405, 'Use POST.');
    const ip = req.orbitClientIp ?? req.socket.remoteAddress;
    limit('ip:' + ip, 80);
    const data = await readBody(req, action === 'profile' ? 144 * 1024 : 8 * 1024);

    switch (action) {
      case 'register':
      case 'resend':
      case 'forgot':
        await requestMail(action, ip, data);
        break;
      case 'login':
        return login(req, res, data);
      case 'verify':
        transaction(() => {
          const id = linkOwner(data.token, 'verify');
          db.prepare('UPDATE users SET verified=1 WHERE id=?').run(id);
          db.prepare('DELETE FROM auth_tokens WHERE user_id=? AND kind=?').run(id, 'verify');
        });
        break;
      case 'reset': {
        linkOwner(data.token, 'reset');
        const hash = await hashPassword(readPassword(data.password));
        transaction(() => {
          const id = linkOwner(data.token, 'reset');
          db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash, id);
          revoke(id);
        });
        break;
      }
      case 'logout':
        db.prepare('DELETE FROM auth_sessions WHERE hash=?').run(sessionHash(req));
        res.setHeader('Set-Cookie', cookie('', 0));
        break;
      case 'profile': {
        const user = requireUser(req);
        const name = readName(data.name);
        const avatar = readAvatar(data.avatar);
        db.prepare('UPDATE users SET name=?,avatar=? WHERE id=?').run(name, avatar, user.id);
        return { user: { ...user, name, avatar } };
      }
      case 'password': {
        const user = requireUser(req);
        limit('password:' + user.id, 5);
        const password = readPassword(data.password);
        if (
          !(await matches(readPassword(data.currentPassword), userByEmail.get(user.email).password_hash))
        )
          throw new RequestError(403, 'A senha atual está incorreta.');
        const hash = await hashPassword(password);
        transaction(() => {
          requireUser(req);
          db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash, user.id);
          revoke(user.id);
        });
        res.setHeader('Set-Cookie', cookie('', 0));
        break;
      }
    }
    return { ok: true };
  }

  async function handle(req, res) {
    let body;
    try {
      body = await processRequest(req, res);
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      res.statusCode = error.status;
      body = { error: error.message, code: error.code };
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  }
  return { handle, current };
}
