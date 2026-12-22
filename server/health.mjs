// Local session telemetry. Never store prompts, credentials or raw upstream errors.
const numberHeader = (h, k) => {
  const v = h?.get(k);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0
    ? Number(v)
    : null;
};
// Only accept duration syntax, never reflect arbitrary upstream header values.
function resetDuration(value) {
  return value && value.length <= 32 && /^(?:[0-9]+(?:[.][0-9]+)?(?:ms|[smhd]))+$/.test(value)
    ? value
    : null;
}
const retryMs = (h, now) => {
  const v = h?.get('retry-after');
  if (!v) return 0;
  const n = Number(v);
  const milliseconds = Number.isFinite(n) ? n * 1000 : Date.parse(v) - now;
  return Math.min(86_400_000, Math.max(0, milliseconds || 0));
};
export function createHealth(keys, limits = {}, now = Date.now) {
  const routes = new Map(),
    providers = new Map();
  const blank = () => ({
    attempts: 0,
    successes: 0,
    failures: 0,
    canceled: 0,
    latencyTotal: 0,
    latencySamples: 0,
    estimatedInputTokens: 0,
    reportedInputTokens: 0,
    reportedOutputTokens: 0,
    usageReports: 0,
    lastStatus: null,
    lastAt: null,
    blockedUntil: 0,
    consecutive: 0,
    quota: null,
  });
  function get(map, id) {
    if (!map.has(id)) map.set(id, blank());
    return map.get(id);
  }
  function check(provider, route) {
    const p = get(providers, provider),
      r = get(routes, route);
    const until = Math.max(p.blockedUntil, r.blockedUntil);
    if (until > now())
      return {
        status: 429,
        code: 'PROVIDER_COOLDOWN',
        message: `Circuit open for ${provider}/${route}; retry after ${new Date(until).toISOString()}.`,
      };
    const cap = limits[provider];
    if (Number.isInteger(cap) && cap > 0 && p.attempts >= cap)
      return {
        status: 429,
        code: 'PROVIDER_SESSION_LIMIT',
        message: `Local session request limit reached for ${provider}.`,
      };
    return null;
  }
  function begin(provider, route, chars) {
    const p = get(providers, provider),
      r = get(routes, route);
    for (const x of [p, r]) {
      x.attempts++;
      x.estimatedInputTokens += Math.ceil(chars / 4);
      x.lastAt = now();
    }
    return { provider, route, start: now(), done: false };
  }
  function headers(run, h) {
    const quota = {
      remainingRequests: numberHeader(h, 'x-ratelimit-remaining-requests'),
      remainingTokens: numberHeader(h, 'x-ratelimit-remaining-tokens'),
      limitRequests: numberHeader(h, 'x-ratelimit-limit-requests'),
      limitTokens: numberHeader(h, 'x-ratelimit-limit-tokens'),
      resetRequests: resetDuration(h?.get('x-ratelimit-reset-requests')),
      resetTokens: resetDuration(h?.get('x-ratelimit-reset-tokens')),
      observedAt: now(),
    };
    if (
      Object.values(quota)
        .slice(0, 6)
        .some((x) => x !== null)
    )
      get(routes, run.route).quota = quota;
  }
  function finish(run, status, h, usage, canceled = false) {
    if (run.done) return;
    run.done = true;
    const p = get(providers, run.provider),
      r = get(routes, run.route);
    for (const x of [p, r]) {
      if (!canceled) x.lastStatus = status;
      x.lastAt = now();
      x.latencyTotal += Math.max(0, now() - run.start);
      x.latencySamples++;
      if (canceled) x.canceled++;
      else if (status === 200) {
        x.successes++;
        x.consecutive = 0;
        if (x.blockedUntil <= now()) x.blockedUntil = 0;
      } else {
        x.failures++;
        x.consecutive++;
      }
      if (
        usage &&
        Number.isSafeInteger(usage.prompt_tokens) &&
        Number.isSafeInteger(usage.completion_tokens) &&
        usage.prompt_tokens >= 0 &&
        usage.completion_tokens >= 0
      ) {
        x.usageReports++;
        x.reportedInputTokens += usage.prompt_tokens;
        x.reportedOutputTokens += usage.completion_tokens;
      }
    }
    if (canceled) return;
    if (status === 402 || status === 401 || status === 403)
      p.blockedUntil = now() + Math.max(300000, retryMs(h, now()));
    else if (status === 429) r.blockedUntil = now() + Math.max(30000, retryMs(h, now()));
    else if (status >= 500 && r.consecutive >= 2) r.blockedUntil = now() + 60000;
  }
  function capacity(provider) {
    const x = get(providers, provider);
    const cap = limits[provider];
    return {
      limited: Number.isInteger(cap) && cap > 0 && x.attempts >= cap,
      blockedUntil: x.blockedUntil,
    };
  }
  function snapshot(shared = null) {
    const clean = (x) => ({
      ...x,
      averageMs: x.latencySamples ? Math.round(x.latencyTotal / x.latencySamples) : null,
    });
    return {
      scope: 'server-session',
      now: now(),
      providers: Object.fromEntries(
        ['openrouter', 'groq', 'gemini', 'cloudflare'].map((p) => {
          const x = get(providers, p);
          // Personal views share credentials and circuit breakers but never expose
          // another account's attempts, last response or observed quota headers.
          const traffic = (shared?.capacity ?? capacity)(p);
          const configured = !!keys?.[p]?.trim();
          const availability = !configured
            ? 'not-configured'
            : traffic.limited
              ? 'limited'
              : traffic.blockedUntil > now()
                ? 'cooldown'
                : x.lastStatus === 200
                  ? 'observed'
                  : x.lastStatus
                    ? 'error'
                    : 'unknown';
          return [
            p,
            {
              ...clean(x),
              configured,
              availability,
              blockedUntil: traffic.blockedUntil,
              sessionLimit: limits[p] ?? null,
            },
          ];
        }),
      ),
      routes: Object.fromEntries([...routes].map(([k, v]) => [k, clean(v)])),
    };
  }
  return { check, begin, headers, finish, snapshot, capacity };
}
