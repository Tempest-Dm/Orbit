import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction as atomic } from './database.mjs';
import { readJson, HttpError as RequestError, reply } from './http.mjs';
import { roleOf, limitsFor } from './policy.mjs';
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
  'sessions',
  'revoke',
  'export',
  'delete',
]);

function valid(condition, message) {
  if (!condition) throw new RequestError(400, message);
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

export function createAccounts({ db, env = {}, dev = false, sendMail }) {
  const base = new URL(env.ORBIT_PUBLIC_URL || (dev ? 'http://127.0.0.1:5500' : ''));
  const secure = base.protocol === 'https:';
  if ((!secure && !(dev && base.protocol === 'http:')) || base.href !== base.origin + '/')
    throw new Error('Informe apenas a origem em ORBIT_PUBLIC_URL. Em produção, use HTTPS.');
  const deliver = sendMail ?? createMailer(env, dev);
  const cookieName = secure ? '__Host-orbit_session' : 'orbit_session';
  const cookie = (value, seconds) =>
    `${cookieName}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

  const transaction = (fn) => atomic(db, fn);
  function publicUser(row) {
    const { id, name, email, avatar } = row;
    const role = roleOf(row, env);
    // Preserve the original shape for normal accounts.
    return role === 'user' ? { id, name, email, avatar } : { id, name, email, avatar, role };
  }
  const insertEvent = db.prepare('INSERT INTO security_events(user_id,action,created) VALUES (?,?,?)');
  const pruneEvents = db.prepare(`
    DELETE FROM security_events WHERE user_id=? AND id IN (
      SELECT id FROM security_events WHERE user_id=? ORDER BY created DESC,id DESC LIMIT -1 OFFSET 100
    )
  `);
  function record(userId, action) {
    // Event codes only. Never store a submitted field, cookie, IP, hash or token.
    insertEvent.run(userId, action, Date.now());
    pruneEvents.run(userId, userId);
  }

  const userByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
  const sessionQuery =
    db.prepare(`SELECT u.id,u.name,u.email,u.avatar,u.role,u.verified,u.suspended,s.last_seen FROM users u
    JOIN auth_sessions s ON u.id=s.user_id WHERE s.hash=? AND s.expires>? AND u.verified=1 AND u.suspended=0`);
  const touch = db.prepare('UPDATE auth_sessions SET last_seen = ? WHERE hash = ? AND last_seen < ?');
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
        `DELETE FROM users WHERE verified=0 AND suspended=0 AND created<=? AND NOT EXISTS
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
    if (!hash) return null;
    const now = Date.now();
    const row = sessionQuery.get(hash, now);
    if (!row) return null;
    if (row.last_seen < now - MINUTE) touch.run(now, hash, now - MINUTE);
    return publicUser(row);
  }

  function requireUser(req) {
    const user = current(req);
    if (!user || user.id !== req.headers['x-orbit-user'])
      throw new RequestError(401, 'Entre na sua conta para continuar.');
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
      .prepare(
        'SELECT t.user_id FROM auth_tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=? AND t.kind=? AND t.expires>? AND u.suspended=0',
      )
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
    if (user?.verified && !user.suspended) await deliver(issueLink(user, 'reset'));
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
        if (existing?.verified || existing?.suspended) return;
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
      if (user && !user.verified && !user.suspended) letter = issueLink(user, 'verify');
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
      if (live.suspended)
        throw new RequestError(
          403,
          'Conta suspensa. Entre em contato com a administração do Orbit.',
          'SUSPENDED',
        );
      if (!live.verified)
        throw new RequestError(403, 'Confirme seu e-mail antes de entrar.', 'UNVERIFIED');
      db.prepare('DELETE FROM auth_sessions WHERE hash=?').run(sessionHash(req));
      const now = Date.now();
      db.prepare(
        'INSERT INTO auth_sessions (hash,user_id,expires,id,created,last_seen) VALUES (?,?,?,?,?,?)',
      ).run(digest(token), live.id, now + SESSION_TTL, randomUUID(), now, now);
      record(live.id, 'session.started');
      db.prepare('DELETE FROM auth_limits WHERE scope=?').run(digest('login:' + email));
      return publicUser(live);
    });
    res.setHeader('Set-Cookie', cookie(token, SESSION_TTL / 1000));
    return { user };
  }

  const listSessions = db.prepare(`
    SELECT id, created, last_seen AS lastSeen, expires, hash = ? AS current
    FROM auth_sessions WHERE user_id = ? AND expires > ?
    ORDER BY current DESC, last_seen DESC, created DESC`);
  const listEvents = db.prepare(
    'SELECT action,created FROM security_events WHERE user_id=? ORDER BY created DESC,id DESC LIMIT ?',
  );
  function overview(req, userId, count = 10) {
    return {
      sessions: listSessions
        .all(sessionHash(req), userId, Date.now())
        .map((row) => ({ ...row, current: !!row.current })),
      events: listEvents.all(userId, count),
    };
  }

  function endSessions(req, data) {
    return transaction(() => {
      const { id } = requireUser(req);
      const allOthers = data.others === true && data.id === undefined;
      valid(
        allOthers ||
          (data.others === undefined &&
            typeof data.id === 'string' &&
            /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(data.id)),
        'Escolha outra sessão.',
      );
      const sql = 'DELETE FROM auth_sessions WHERE user_id=? AND hash<>? AND expires>?';
      const args = [id, sessionHash(req), Date.now()];
      const result = allOthers
        ? db.prepare(sql).run(...args)
        : db.prepare(sql + ' AND id=?').run(...args, data.id);
      if (!allOthers && !result.changes)
        throw new RequestError(404, 'Sessão não encontrada ou já encerrada.');
      if (result.changes) record(id, allOthers ? 'sessions.revoked' : 'session.revoked');
      return { ...overview(req, id), revoked: result.changes };
    });
  }

  function personalData(req, row) {
    const id = row.id;
    const workspace = db.prepare('SELECT revision,state FROM workspaces WHERE user_id=?').get(id);
    record(id, 'account.exported');
    return {
      format: 'orbit-personal-v1',
      exportedAt: new Date().toISOString(),
      profile: {
        ...publicUser(row),
        created: row.created,
        verified: !!row.verified,
        role: roleOf(row, env),
      },
      workspace: workspace ? { revision: workspace.revision, state: JSON.parse(workspace.state) } : null,
      files: db
        .prepare('SELECT id,name,mime,size,created FROM files WHERE user_id=? ORDER BY created')
        .all(id),
      limits: limitsFor(row, env),
      gatewayUsage:
        db.prepare('SELECT utc_day,attempts FROM gateway_usage WHERE user_id=?').get(id) ?? null,
      gatewayStats: db
        .prepare(
          'SELECT utc_day,provider,attempts,successes,failures,cancelled,latency_ms FROM gateway_stats WHERE user_id=? ORDER BY utc_day DESC,provider',
        )
        .all(id),
      ...overview(req, id, 100),
    };
  }

  async function sensitiveAction(req, res, data, action) {
    const user = requireUser(req);
    if (action === 'delete') {
      valid(data.confirmation === 'EXCLUIR', 'Digite EXCLUIR para confirmar.');
      if (user.role === 'owner')
        throw new RequestError(403, 'Transfira a administração principal antes de excluir a conta.');
    }
    const password = action === 'password' ? readPassword(data.password) : null;
    const currentPassword = readPassword(data.currentPassword);
    limit('password:' + user.id, 5);
    const stored = userByEmail.get(user.email).password_hash;
    if (!(await matches(currentPassword, stored))) {
      if (current(req)?.id === user.id) record(user.id, 'challenge.failed');
      throw new RequestError(403, 'A senha atual está incorreta.');
    }
    const replacement = password ? await hashPassword(password) : null;
    const result = transaction(() => {
      // Credentials and permissions can change while scrypt is running.
      const actor = requireUser(req);
      const live = userByEmail.get(user.email);
      if (actor.id !== user.id || live?.id !== user.id || live.password_hash !== stored)
        throw new RequestError(401, 'Sua sessão mudou. Entre novamente.');
      if (action === 'export') return personalData(req, live);
      if (action === 'delete') {
        if (roleOf(live, env) === 'owner')
          throw new RequestError(403, 'Transfira a administração principal antes de excluir a conta.');
        revoke(user.id);
        db.prepare('DELETE FROM users WHERE id=?').run(user.id);
        // Foreign keys erase the workspace, files, events and usage in this transaction.
      } else {
        db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(replacement, user.id);
        revoke(user.id);
        record(user.id, 'password.changed');
      }
      return { ok: true };
    });
    if (action !== 'export') res.setHeader('Set-Cookie', cookie('', 0));
    return result;
  }

  async function processRequest(req, res) {
    const action = req.url.slice('/api/auth/'.length);
    if (action === 'me' && req.method === 'GET') return { user: current(req) };
    if (!actions.has(action)) throw new RequestError(404, 'Rota de conta não encontrada.');
    if (req.method !== 'POST') throw new RequestError(405, 'Use POST.');
    const ip = req.orbitClientIp ?? req.socket.remoteAddress;
    if (action !== 'logout') limit('ip:' + ip, 80);
    const data = await readJson(req, action === 'profile' ? 144 * 1024 : 8 * 1024);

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
          record(id, 'account.verified');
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
          record(id, 'password.reset');
        });
        break;
      }
      case 'logout':
        transaction(() => {
          const { id } = requireUser(req);
          db.prepare('DELETE FROM auth_sessions WHERE hash=?').run(sessionHash(req));
          record(id, 'session.ended');
        });
        res.setHeader('Set-Cookie', cookie('', 0));
        break;
      case 'profile': {
        const user = requireUser(req);
        const name = readName(data.name);
        const avatar = readAvatar(data.avatar);
        transaction(() => {
          db.prepare('UPDATE users SET name=?,avatar=? WHERE id=?').run(name, avatar, user.id);
          record(user.id, 'profile.updated');
        });
        return { user: { ...user, name, avatar } };
      }
      case 'sessions':
        return overview(req, requireUser(req).id);
      case 'revoke':
        return endSessions(req, data);
      case 'password':
      case 'export':
      case 'delete':
        return sensitiveAction(req, res, data, action);
    }
    return { ok: true };
  }

  async function handle(req, res) {
    const body = await processRequest(req, res);
    reply(res, 200, body);
  }
  return { handle, current };
}
