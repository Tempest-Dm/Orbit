import { transaction } from './database.mjs';
import { limitsFor } from './policy.mjs';

const DAY = 86_400_000;
const providers = new Set(['openrouter', 'groq', 'gemini', 'cloudflare']);

function readLimit(raw, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (raw == null || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new RangeError('Limite inválido na configuração do gateway.');
  return value;
}

// A reservation is committed before the provider is called. No transaction spans
// I/O. An interrupted process may leave an attempt without a measured outcome.
export function createUsage(db, env = {}, now = Date.now) {
  const serverLimit = readLimit(env.ORBIT_SERVER_DAILY_REQUESTS, 0, 0);
  const controls = Object.freeze({
    userRpm: readLimit(env.ORBIT_GATEWAY_RPM, 30),
    serverRpm: readLimit(env.ORBIT_SERVER_RPM, 300),
    userConcurrency: readLimit(env.ORBIT_GATEWAY_CONCURRENCY, 2, 1, 100),
    serverConcurrency: readLimit(env.ORBIT_SERVER_CONCURRENCY, 20, 1, 1000),
  });
  const account = db.prepare(`SELECT daily_limit, storage_limit FROM users
      WHERE id = ? AND verified = 1 AND suspended = 0`);
  const daily = db.prepare('SELECT attempts FROM gateway_usage WHERE user_id = ? AND utc_day = ?');
  const total = db.prepare('SELECT attempts FROM gateway_server_usage WHERE utc_day = ?');
  const writeAccount = db.prepare(`
    INSERT INTO gateway_usage (user_id, utc_day, attempts) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET utc_day = excluded.utc_day, attempts = excluded.attempts`);
  const writeServer = db.prepare(`
    INSERT INTO gateway_server_usage (utc_day, attempts) VALUES (?, 1)
    ON CONFLICT(utc_day) DO UPDATE SET attempts = attempts + 1`);
  const writeProvider = db.prepare(`
    INSERT INTO gateway_stats
      (user_id, utc_day, provider, attempts, successes, failures, cancelled, latency_ms)
    VALUES (?, ?, ?, 1, 0, 0, 0, 0)
    ON CONFLICT(user_id, utc_day, provider) DO UPDATE SET attempts = attempts + 1`);
  const finish = db.prepare(`
    UPDATE gateway_stats
    SET successes = successes + ?, failures = failures + ?, cancelled = cancelled + ?,
        latency_ms = latency_ms + ?
    WHERE user_id = ? AND utc_day = ? AND provider = ?`);
  const byProvider = db.prepare(`
    SELECT provider, attempts, successes, failures, cancelled, latency_ms
    FROM gateway_stats WHERE user_id = ? AND utc_day = ?`);

  function snapshot(id) {
    const day = Math.floor(now() / DAY);
    const row = account.get(id);
    const dailyProviders = {};
    for (const entry of byProvider.all(id, day)) {
      const { provider, attempts, successes, failures, cancelled, latency_ms } = entry;
      const measured = successes + failures + cancelled;
      if (providers.has(provider)) {
        dailyProviders[provider] = {
          attempts,
          successes,
          failures,
          cancelled,
          averageMs: measured ? Math.round(latency_ms / measured) : null,
        };
      }
    }
    return {
      dailyLimit: row ? limitsFor(row, env).dailyLimit : 0,
      dailyUsed: daily.get(id, day)?.attempts ?? 0,
      dailyProviders,
    };
  }

  function reserve(id, provider) {
    if (!providers.has(provider)) throw new TypeError('Provedor desconhecido.');
    return transaction(db, () => {
      const day = Math.floor(now() / DAY);
      const row = account.get(id);
      if (!row) return { code: 'SESSION_EXPIRED' };
      const used = daily.get(id, day)?.attempts ?? 0;
      if (used >= limitsFor(row, env).dailyLimit) return { code: 'ORBIT_DAILY_LIMIT' };
      if (serverLimit && (total.get(day)?.attempts ?? 0) >= serverLimit)
        return { code: 'ORBIT_SERVER_DAILY_LIMIT' };
      writeAccount.run(id, day, used + 1);
      writeServer.run(day);
      writeProvider.run(id, day, provider);

      let closed = false;
      return {
        // A response may complete on the next UTC day or after account deletion.
        // Only update the original row, never recreate personal data in finish().
        finish(status, cancelled, elapsedMs) {
          if (closed) return;
          closed = true;
          finish.run(
            Number(!cancelled && status === 200),
            Number(!cancelled && status !== 200),
            Number(cancelled),
            Math.max(0, Math.round(elapsedMs)),
            id,
            day,
            provider,
          );
        },
      };
    });
  }

  return { controls, snapshot, reserve };
}
