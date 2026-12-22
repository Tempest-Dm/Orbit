// The owner is configured outside the database. No client can grant that role.
export function roleOf(user, env) {
  if (!user || user.suspended || user.verified === 0 || user.verified === false) return 'user';
  const owner = env.ORBIT_ADMIN_EMAIL?.trim().toLowerCase();
  if (owner && user.email?.toLowerCase() === owner) return 'owner';
  return user.role === 'admin' ? 'admin' : 'user';
}
export function setting(value, fallback, max) {
  if (value == null || String(value).trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > max)
    throw new Error('Limite do Orbit fora da faixa permitida. Confira a configuração.');
  return n;
}
export function limitsFor(user, env) {
  return {
    dailyLimit: user.daily_limit ?? setting(env.ORBIT_DAILY_REQUESTS, 60, 100000),
    storageLimit: user.storage_limit ?? setting(env.ORBIT_STORAGE_MIB, 50, 10240) * 1024 * 1024,
  };
}
