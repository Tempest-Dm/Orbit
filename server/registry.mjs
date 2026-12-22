// Local registry. Provider discovery never grants arbitrary paid model access.
const TTL = 5 * 60 * 1000;
const ERROR_TTL = 15_000;
export const OPEN_PREFIX = 'openrouter-model:';
const fixed = {
  groq: {
    'openai/gpt-oss-20b': 'groq-fast',
    'openai/gpt-oss-120b': 'groq-reasoning',
    'qwen/qwen3.8-27b': 'groq-qwen',
  },
  gemini: { 'gemini-3.1-flash-lite': 'gemini-lite' },
};
const positiveInt = (x) => (Number.isSafeInteger(x) && x > 0 ? x : undefined);
const zero = (x) =>
  (typeof x === 'number' || (typeof x === 'string' && x.trim() !== '')) && Number(x) === 0;
const safeId = (x) => typeof x === 'string' && x.length <= 200 && /^[a-zA-Z0-9._:/-]+$/.test(x);
export function freeTextModel(m) {
  return (
    safeId(m?.id) &&
    m.id.endsWith(':free') &&
    Array.isArray(m.architecture?.output_modalities) &&
    m.architecture.output_modalities.includes('text') &&
    Array.isArray(m.architecture?.input_modalities) &&
    m.architecture.input_modalities.includes('text') &&
    zero(m.pricing?.prompt) &&
    zero(m.pricing?.completion) &&
    Object.values(m.pricing).every(zero)
  );
}
const entry = (provider, id, name, route, context, pricing) => ({
  id: route ? 'orbit:' + route : 'discovered:' + provider + ':' + id,
  name: typeof name === 'string' ? name.slice(0, 200) : id,
  provider,
  source: provider,
  upstreamId: id,
  selectable: !!route,
  contextLength: positiveInt(context),
  pricing,
});
// Reject oversized provider responses after decompression as well.
export async function readProviderJson(response, maxBytes) {
  if (!response.body) throw new Error('Empty response');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error('Response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function createRegistry(keys, fetcher = globalThis.fetch, now = Date.now) {
  const cache = new Map(),
    pending = new Map();
  async function request(url, headers) {
    const r = await fetcher(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new Error('HTTP ' + r.status);
    }
    return readProviderJson(r, 8 * 1024 * 1024);
  }
  async function discover(provider) {
    const key = keys?.[provider]?.trim();
    if (!key) return { provider, status: 'not-configured', models: [] };
    let models = [];
    if (provider === 'openrouter') {
      const data = await request('https://openrouter.ai/api/v1/models', {
        Authorization: 'Bearer ' + key,
      });
      if (!Array.isArray(data.data)) throw new Error('Invalid model catalog');
      models = data.data
        .filter(freeTextModel)
        .map((m) => entry(provider, m.id, m.name, OPEN_PREFIX + m.id, m.context_length, 'free-listed'));
    } else if (provider === 'groq') {
      const data = await request('https://api.groq.com/openai/v1/models', {
        Authorization: 'Bearer ' + key,
      });
      if (!Array.isArray(data.data)) throw new Error('Invalid model catalog');
      models = data.data
        .filter((m) => safeId(m?.id) && m.active !== false)
        .map((m) =>
          entry(
            provider,
            m.id,
            m.id,
            Object.hasOwn(fixed.groq, m.id) ? fixed.groq[m.id] : undefined,
            m.context_window,
            'account-dependent',
          ),
        );
    } else {
      let page = '',
        pages = 0;
      do {
        const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
        url.searchParams.set('pageSize', '100');
        if (page) url.searchParams.set('pageToken', page);
        const data = await request(url.toString(), { 'x-goog-api-key': key });
        if (!Array.isArray(data.models)) throw new Error('Invalid model catalog');
        for (const m of data.models) {
          const id = typeof m?.name === 'string' ? m.name.replace(/^models\//, '') : '';
          if (!safeId(id) || !m.supportedGenerationMethods?.includes('generateContent')) continue;
          models.push(
            entry(
              provider,
              id,
              m.displayName,
              Object.hasOwn(fixed.gemini, id) ? fixed.gemini[id] : undefined,
              m.inputTokenLimit,
              'account-dependent',
            ),
          );
        }
        if (data.nextPageToken?.length > 4096) throw new Error('Invalid page token');
        page = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
        pages++;
      } while (page && pages < 10);
      if (page) throw new Error('Catalog exceeds pagination limit');
    }
    return { provider, status: 'loaded', models: [...new Map(models.map((m) => [m.id, m])).values()] };
  }
  async function get(provider, force = false) {
    const old = cache.get(provider);
    if (!force && old && now() - old.at < (old.value.status === 'error' ? ERROR_TTL : TTL))
      return old.value;
    if (pending.has(provider)) return pending.get(provider);
    const job = (async () => {
      try {
        const value = await discover(provider);
        cache.set(provider, { at: now(), value });
        return value;
      } catch (e) {
        const value = {
          provider,
          status: 'error',
          models: [],
          message:
            e instanceof Error && /^HTTP \d+$/.test(e.message) ? e.message : 'Catalog unavailable',
        };
        cache.set(provider, { at: now(), value });
        return value;
      } finally {
        pending.delete(provider);
      }
    })();
    pending.set(provider, job);
    return job;
  }
  return {
    async list(force = false) {
      return Promise.all(['openrouter', 'groq', 'gemini'].map((p) => get(p, force)));
    },
    async resolve(route) {
      if (typeof route !== 'string' || !route.startsWith(OPEN_PREFIX)) return null;
      const id = route.slice(OPEN_PREFIX.length);
      if (!safeId(id) || !id.endsWith(':free')) return null;
      const result = await get('openrouter');
      return result.status === 'loaded' && result.models.some((m) => m.upstreamId === id && m.selectable)
        ? id
        : null;
    },
  };
}
