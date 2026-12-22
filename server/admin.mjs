import { transaction } from './database.mjs';
import { HttpError, readJson, reply } from './http.mjs';
import { limitsFor, roleOf } from './policy.mjs';

const PAGE = 20;
const DAY = 86_400_000;
const restricted = () => new HttpError(403, 'Você não tem permissão para esta operação.');
const invalid = () => new HttpError(400, 'Confira os campos e os limites informados.');
const conflict = () => new HttpError(409, 'A conta mudou. Atualize a lista antes de continuar.');
const routes = new Map([
  ['/api/admin/summary', 'GET'],
  ['/api/admin/users', 'POST'],
  ['/api/admin/audit', 'POST'],
  ['/api/admin/update', 'POST'],
]);

// Values never become fragments of SQL. This is the complete set of supported filters.
const filters = new Map([
  ['all', '1'],
  ['active', 'u.verified = 1 AND u.suspended = 0 AND online = 1'],
  ['verified', 'u.verified = 1 AND u.suspended = 0'],
  ['pending', 'u.verified = 0 AND u.suspended = 0'],
  ['suspended', 'u.suspended = 1'],
  ['admins', "(u.role = 'admin' OR lower(u.email) = ?) AND u.verified = 1"],
]);

function only(data, keys) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => !keys.includes(key))
  )
    throw invalid();
}
function integer(value, max) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) throw invalid();
  return value;
}

const fields = 'id, name, email, role, verified, suspended, daily_limit, storage_limit, created';
const online = 'EXISTS (SELECT 1 FROM auth_sessions s WHERE s.user_id = u.id AND s.expires > ?)';

export function createAdmin({ db, env, current }) {
  // SQLite's built-in lower() only handles ASCII. Use the same normalization
  // for both sides of this literal substring search, including Portuguese names.
  const fold = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  db.function('orbit_fold', { deterministic: true }, fold);
  const owner = env.ORBIT_ADMIN_EMAIL?.trim().toLowerCase() || '';
  const readUser = db.prepare(`SELECT ${fields} FROM users WHERE id = ?`);
  const version = db.prepare(
    'SELECT coalesce(max(id), 0) AS value FROM admin_events WHERE subject_id = ?',
  );
  const revision = (id) => version.get(id).value;
  const defaults = limitsFor({ daily_limit: null, storage_limit: null }, env);

  function authorize(req, expectedId) {
    const session = current(req);
    if (!session || session.id !== expectedId || session.id !== req.headers['x-orbit-user'])
      throw new HttpError(401, 'Sua sessão mudou. Entre novamente.');
    // Always resolve privileges from the live row, even if the session was opened before a demotion.
    const row = readUser.get(session.id);
    const role = row && roleOf(row, env);
    if (!row?.verified || row.suspended || !['owner', 'admin'].includes(role)) throw restricted();
    return { id: row.id, role };
  }

  function canManage(actor, row) {
    return (
      !!row.verified &&
      row.id !== actor.id &&
      row.email.toLowerCase() !== owner &&
      (actor.role === 'owner' || row.role === 'user')
    );
  }

  function summary(now) {
    const counts = db
      .prepare(
        `
      SELECT count(*) AS total,
        count(*) FILTER (WHERE verified=1 AND suspended=0 AND ${online}) AS active,
        count(*) FILTER (WHERE verified=0 AND suspended=0) AS pending,
        count(*) FILTER (WHERE suspended=1) AS suspended
      FROM users u`,
      )
      .get(now);
    const files = db
      .prepare('SELECT count(*) AS count, coalesce(sum(size), 0) AS bytes FROM files')
      .get();
    const providers = db
      .prepare(
        `
      SELECT provider, sum(attempts) AS attempts, sum(successes) AS successes,
        sum(failures) AS failures, sum(cancelled) AS cancelled,
        round(1.0 * sum(latency_ms) / nullif(sum(successes + failures + cancelled), 0)) AS averageMs
      FROM gateway_stats WHERE utc_day = ? GROUP BY provider ORDER BY attempts DESC, provider ASC
    `,
      )
      .all(Math.floor(now / DAY));
    return { now, counts, files, providers, defaults };
  }

  function users(actor, data, now) {
    only(data, ['query', 'filter', 'page']);
    const { query = '', filter = 'all', page = 0 } = data;
    integer(page, 1_000_000);
    if (typeof query !== 'string' || query.length > 254 || query.includes('\0') || !filters.has(filter))
      throw invalid();
    const search = fold(query.trim());
    const params = [now];
    if (filter === 'admins') params.push(owner);
    if (search) params.push(search, search);
    const where = `
      FROM (SELECT ${fields}, ${online} AS online FROM users u) u
      WHERE ${filters.get(filter)}
      ${search ? 'AND (instr(orbit_fold(u.name), ?) > 0 OR instr(orbit_fold(u.email), ?) > 0)' : ''}
    `;
    const total = db.prepare('SELECT count(*) AS n ' + where).get(...params).n;
    const rows = db
      .prepare(
        `
      SELECT u.*, coalesce((SELECT sum(size) FROM files WHERE user_id=u.id), 0) AS bytes,
        coalesce((SELECT attempts FROM gateway_usage WHERE user_id=u.id AND utc_day=?), 0) AS attempts,
        coalesce((SELECT max(id) FROM admin_events WHERE subject_id=u.id), 0) AS version
      ${where} ORDER BY u.created DESC, u.id ASC LIMIT ? OFFSET ?
    `,
      )
      .all(Math.floor(now / DAY), ...params, PAGE, page * PAGE);
    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      // Display the stored role even when access is suspended.
      role: row.verified && row.email.toLowerCase() === owner ? 'owner' : row.role,
      state: row.suspended
        ? 'suspended'
        : !row.verified
          ? 'pending'
          : row.online
            ? 'active'
            : 'verified',
      manageable: canManage(actor, row),
      version: row.version,
      attempts: row.attempts,
      bytes: row.bytes,
      daily: row.daily_limit,
      storage: row.storage_limit,
    }));
    return { items, total, page, pageSize: PAGE, defaults, canGrant: actor.role === 'owner' };
  }

  function audit(data) {
    only(data, ['page']);
    const page = integer(data.page ?? 0, 1_000_000);
    const { total } = db.prepare('SELECT count(*) AS total FROM admin_events').get();
    // Do not duplicate names or emails in the audit log. Deleted users are anonymized by the FK.
    const events = db
      .prepare(
        `
      SELECT e.id, e.action, e.created, e.details, a.name AS actor, t.name AS subject,
        substr(a.id,1,8) AS actorRef, substr(t.id,1,8) AS subjectRef
      FROM admin_events e LEFT JOIN users a ON a.id=e.actor_id LEFT JOIN users t ON t.id=e.subject_id
      ORDER BY e.id DESC LIMIT ? OFFSET ?
    `,
      )
      .all(PAGE, page * PAGE);
    return {
      items: events.map((e) => ({ ...e, details: JSON.parse(e.details) })),
      total,
      page,
      pageSize: PAGE,
    };
  }

  function update(actor, data, now) {
    const { id, action } = data;
    if (typeof id !== 'string' || !id || id.length > 128) throw invalid();
    const target = readUser.get(id);
    if (!target || !canManage(actor, target)) throw restricted();
    const common = ['id', 'action', 'version'];
    if (integer(data.version, Number.MAX_SAFE_INTEGER) !== revision(id)) throw conflict();
    let details;
    if (action === 'limits') {
      only(data, [...common, 'daily', 'storage']);
      const daily = data.daily === null ? null : integer(data.daily, 100_000);
      const storage = data.storage === null ? null : integer(data.storage, 10 * 1024 ** 3);
      if (daily === target.daily_limit && storage === target.storage_limit) throw conflict();
      db.prepare('UPDATE users SET daily_limit=?, storage_limit=? WHERE id=?').run(daily, storage, id);
      details = {
        from: { daily: target.daily_limit, storage: target.storage_limit },
        to: { daily, storage },
      };
    } else if (action === 'role') {
      only(data, [...common, 'role']);
      if (actor.role !== 'owner') throw restricted();
      if (!['admin', 'user'].includes(data.role)) throw invalid();
      if (target.role === data.role || (target.suspended && data.role === 'admin')) throw conflict();
      db.prepare('UPDATE users SET role=? WHERE id=?').run(data.role, id);
      details = { from: target.role, to: data.role };
    } else if (action === 'suspend' || action === 'reactivate') {
      only(data, common);
      const suspend = action === 'suspend';
      if (suspend === !!target.suspended) throw conflict();
      db.prepare('UPDATE users SET suspended=? WHERE id=?').run(Number(suspend), id);
      details = { from: !suspend, to: suspend };
    } else throw invalid();

    if (action !== 'limits') {
      db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(id);
      db.prepare('DELETE FROM auth_tokens WHERE user_id=?').run(id);
    }
    db.prepare('INSERT INTO security_events(user_id, action, created) VALUES (?,?,?)').run(
      id,
      'admin.' + action,
      now,
    );
    db.prepare(
      `DELETE FROM security_events WHERE user_id=? AND id IN (
      SELECT id FROM security_events WHERE user_id=? ORDER BY created DESC,id DESC LIMIT -1 OFFSET 100
    )`,
    ).run(id, id);
    db.prepare(
      'INSERT INTO admin_events(actor_id,subject_id,action,details,created) VALUES (?,?,?,?,?)',
    ).run(actor.id, id, action, JSON.stringify(details), now);
    return { ok: true };
  }

  return async (req, res, user, path) => {
    if (!['owner', 'admin'].includes(roleOf(user, env))) throw restricted();
    if (!routes.has(path)) throw new HttpError(404, 'Rota desconhecida.');
    if (routes.get(path) !== req.method) throw new HttpError(405, 'Método não permitido.');
    const data = req.method === 'POST' ? await readJson(req, 4096) : {};
    const now = Date.now();
    if (path === '/api/admin/update') {
      only(data, ['id', 'action', 'version', 'role', 'daily', 'storage']);
      const result = transaction(db, () => update(authorize(req, user.id), data, now));
      return reply(res, 200, result);
    }
    const actor = authorize(req, user.id);
    if (path === '/api/admin/summary') return reply(res, 200, summary(now));
    if (path === '/api/admin/users') return reply(res, 200, users(actor, data, now));
    return reply(res, 200, audit(data));
  };
}
