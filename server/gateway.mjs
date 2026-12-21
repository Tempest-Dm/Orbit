import { createRegistry, OPEN_PREFIX } from './registry.mjs';
import { createHealth } from './health.mjs';
const ROUTES = Object.freeze({
  'openrouter-free': {
    name: 'OpenRouter',
    key: 'openrouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openrouter/free',
  },
  'groq-fast': {
    name: 'Groq',
    key: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-20b',
  },
  'groq-reasoning': {
    name: 'Groq',
    key: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
  },
  'groq-qwen': {
    name: 'Groq',
    key: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'qwen/qwen3.8-27b',
  },
  'cf-glm': { name: 'Cloudflare', key: 'cloudflare', model: '@cf/zai-org/glm-4.7-flash' },
  'cf-gemma': { name: 'Cloudflare', key: 'cloudflare', model: '@cf/google/gemma-4-26b-a4b-it' },
  'gemini-lite': {
    name: 'Gemini',
    key: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    model: 'gemini-3.1-flash-lite',
  },
});

const MAX_BYTES = 512 * 1024;
const validAccount = (id) => /^[a-f0-9]{32}$/i.test(id ?? '');

function json(res, status, body) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(typeof body === 'string' ? { error: body } : body));
}

async function keyUsage(key, fetcher, res) {
  if (!key?.trim()) return json(res, 503, 'OpenRouter não configurado.');
  try {
    const response = await fetcher('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: 'Bearer ' + key.trim() },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return json(res, 502, 'Uso da chave indisponível (HTTP ' + response.status + ').');
    }
    const data = (await response.json()).data ?? {};
    const num = (k) => (Number.isFinite(data[k]) ? data[k] : null);
    return json(res, 200, {
      usage: num('usage'),
      usageDaily: num('usage_daily'),
      usageMonthly: num('usage_monthly'),
      limit: num('limit'),
      limitRemaining: num('limit_remaining'),
      limitReset: ['daily', 'weekly', 'monthly'].includes(data.limit_reset) ? data.limit_reset : null,
      freeTier: typeof data.is_free_tier === 'boolean' ? data.is_free_tier : null,
    });
  } catch {
    return json(res, 502, 'Uso da chave indisponível.');
  }
}

// Forward only the content and terminal events the Orbit client consumes.
// Upstream diagnostics, identifiers and quota metadata stay on the server.
async function streamResponse(body, res, signal) {
  let buffer = '',
    complete = false,
    failed = false,
    usage;
  const decoder = new TextDecoder();
  function consume(line) {
    if (complete || !line.startsWith('data:')) return '';
    const data = line.slice(5).trim();
    if (!data) return '';
    if (data === '[DONE]') {
      complete = true;
      return 'data: [DONE]\n\n';
    }
    const part = JSON.parse(data);
    usage = part.usage ?? part.x_groq?.usage ?? usage;
    const choice = part.choices?.[0];
    if (part.error || choice?.finish_reason === 'error') {
      failed = true;
      complete = true;
      return 'data: {"error":true}\n\n';
    }
    const content = choice?.delta?.content;
    if (typeof content !== 'string' || !content) return '';
    return 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
  }

  for await (const chunk of body) {
    if (signal.aborted) break;
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    if (buffer.length > 1_000_000) throw new Error('Evento excessivo.');
    const output = lines.map(consume).join('');
    if (output && !res.write(output)) {
      await new Promise((resolve) => {
        const release = () => {
          res.off('drain', release);
          res.off('close', release);
          signal.removeEventListener('abort', release);
          resolve();
        };
        res.once('drain', release);
        res.once('close', release);
        signal.addEventListener('abort', release, { once: true });
        if (res.destroyed || signal.aborted) release();
      });
    }
    if (complete) break;
  }
  if (!signal.aborted && !complete && buffer) {
    const last = consume(buffer + decoder.decode());
    if (last) res.write(last);
  }
  return { ok: complete && !failed, usage };
}

async function readChat(req, res) {
  const excessive = () => json(res, 413, 'Conversa muito grande. Inicie uma nova conversa.');
  if (Number(req.headers['content-length']) > MAX_BYTES) return excessive();
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) return excessive();
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return json(res, 400, 'JSON inválido.');
  }
  const messages = body?.messages;
  if (
    !Array.isArray(messages) ||
    !messages.length ||
    messages.length > 250 ||
    messages.some(
      (m) =>
        !m ||
        !['system', 'user', 'assistant'].includes(m.role) ||
        typeof m.content !== 'string' ||
        !m.content.trim(),
    )
  )
    return json(res, 400, 'Contexto da conversa inválido ou muito longo.');
  return body;
}

// The public server always calls this after checking the session in api.mjs.
export function createGateway(keys, fetcher = globalThis.fetch, limits = {}) {
  let active = 0;
  const activeByUser = new Map();
  const registry = createRegistry(keys, fetcher);
  const configured = {
    ...keys,
    cloudflare:
      validAccount(keys.cloudflareAccount) && keys.cloudflareFree === 'true'
        ? keys.cloudflare
        : undefined,
  };
  const health = createHealth(configured, limits);
  const personalStats = new Map();
  function userStats(id) {
    // Bound telemetry memory independently of account and persistent quota storage.
    const stats = personalStats.get(id) ?? createHealth(configured);
    personalStats.delete(id);
    personalStats.set(id, stats);
    if (personalStats.size > 500) personalStats.delete(personalStats.keys().next().value);
    return stats;
  }

  return async function handle(req, res, access) {
    const path = req.url?.split('?')[0];
    if (!access?.id) return json(res, 401, 'Entre no Orbit para continuar.');
    const { id, admin, usage } = access;
    if (req.method !== 'POST') return json(res, 405, 'Use POST nesta rota.');
    if (path === '/api/orbit/key-usage') {
      if (!admin) return json(res, 403, 'O uso da chave é restrito ao administrador.');
      return keyUsage(keys.openrouter, fetcher, res);
    }
    if (path === '/api/orbit/health') {
      const stats = admin ? health.snapshot() : userStats(id).snapshot();
      return json(res, 200, {
        ...stats,
        scope: admin ? 'server-session' : 'user-session',
        canViewKeyUsage: admin,
        ...usage?.snapshot(id),
      });
    }
    if (path === '/api/orbit/models') {
      const providers = await registry.list(false);
      return json(res, 200, { providers });
    }
    if (path !== '/api/orbit/chat') return json(res, 404, 'Rota desconhecida.');
    if ((activeByUser.get(id) ?? 0) >= 2)
      return json(res, 429, 'Já há duas respostas em andamento para esta conta.');
    if (active >= 20) return json(res, 429, 'O servidor está ocupado. Tente novamente em instantes.');

    active++;
    activeByUser.set(id, (activeByUser.get(id) ?? 0) + 1);
    const controller = new AbortController();
    const stop = () => controller.abort();
    res.once('close', stop);
    const timer = setTimeout(stop, 120_000);
    const runs = [];
    const finish = (status, headers, tokens) => {
      for (const [stats, run] of runs) {
        if (!run.done) stats.finish(run, status, headers, tokens, controller.signal.aborted);
      }
    };
    try {
      const input = await readChat(req, res);
      if (!input) return;
      const { messages } = input;
      const routeId = input.route ?? 'openrouter-free';
      if (typeof routeId !== 'string') return json(res, 400, 'Rota inválida.');
      let route = Object.hasOwn(ROUTES, routeId) ? ROUTES[routeId] : null;
      if (!route && routeId.startsWith(OPEN_PREFIX)) {
        const model = await registry.resolve(routeId);
        if (model) route = { ...ROUTES['openrouter-free'], model };
      }
      if (!route) return json(res, 400, 'Rota desconhecida ou indisponível. Atualize o catálogo.');
      const key = configured[route.key]?.trim();
      if (!key) return json(res, 503, route.name + ' não configurado. Escolha outro provedor.');
      const url =
        route.key === 'cloudflare'
          ? 'https://api.cloudflare.com/client/v4/accounts/' +
            keys.cloudflareAccount +
            '/ai/v1/chat/completions'
          : route.url;

      if (controller.signal.aborted) return json(res, 504, 'Tempo de solicitação esgotado.');
      if (access.current && access.current(req)?.id !== id)
        return json(res, 401, 'Sua sessão mudou ou expirou. Entre novamente.');
      const blocked = health.check(route.key, routeId);
      if (blocked)
        return json(res, blocked.status, 'Provedor temporariamente indisponível. Tente outra rota.');
      if (usage && !usage.reserve(id))
        return json(res, 429, 'Limite diário da conta atingido. A cota é renovada à meia-noite UTC.');

      const chars = messages.reduce((n, m) => n + m.content.length, 0);
      runs.push([health, health.begin(route.key, routeId, chars)]);
      if (!admin) {
        const stats = userStats(id);
        runs.push([stats, stats.begin(route.key, routeId, chars)]);
      }
      // Only explicitly allowlisted routes and parameters are sent upstream.
      const response = await fetcher(url, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          model: route.model,
          messages: messages.map(({ role, content }) => ({ role, content })),
          stream: true,
          ...(route.key === 'groq' ? { max_completion_tokens: 2048 } : { max_tokens: 2048 }),
          ...(route.key === 'groq' && route.model.startsWith('openai/gpt-oss')
            ? { reasoning_effort: 'low' }
            : {}),
          ...(route.key === 'gemini' ? { reasoning_effort: 'minimal' } : {}),
        }),
        signal: controller.signal,
      });
      health.headers(runs[0][1], response.headers);
      if (!response.ok) {
        const status = response.status;
        finish(status, response.headers);
        await response.body?.cancel().catch(() => {});
        // 401 on the public API is reserved for an expired Orbit session.
        return json(
          res,
          status !== 401 && status >= 400 && status < 600 ? status : 502,
          route.name + ' retornou HTTP ' + status + '. Tente outra rota ou consulte o administrador.',
        );
      }
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        finish(502, response.headers);
        await response.body?.cancel().catch(() => {});
        return json(res, 502, route.name + ' não enviou uma resposta em fluxo.');
      }
      if (res.destroyed) return;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Content-Type-Options': 'nosniff',
        'X-Accel-Buffering': 'no',
      });
      const result = await streamResponse(response.body, res, controller.signal);
      finish(result.ok ? 200 : 502, response.headers, result.usage);
      if (!res.destroyed) {
        if (controller.signal.aborted) res.destroy();
        else res.end();
      }
    } catch {
      if (res.headersSent) res.destroy();
      else
        json(
          res,
          controller.signal.aborted ? 504 : 502,
          'Conexão com o provedor indisponível ou interrompida.',
        );
    } finally {
      finish(502);
      clearTimeout(timer);
      res.off('close', stop);
      active--;
      const remaining = activeByUser.get(id) - 1;
      if (remaining > 0) activeByUser.set(id, remaining);
      else activeByUser.delete(id);
    }
  };
}

// Legacy standalone plugin, intentionally loopback-only. Public routes use createApi.
export function gatewayPlugin(keys, fetcher, limits) {
  const gateway = createGateway(keys, fetcher, limits);
  return {
    name: 'orbit-local-gateway',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0];
        if (
          ![
            '/api/orbit/chat',
            '/api/orbit/models',
            '/api/orbit/health',
            '/api/orbit/key-usage',
          ].includes(path)
        )
          return next();
        if (
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
          req.headers.host !== '127.0.0.1:5500' ||
          req.headers.origin !== 'http://127.0.0.1:5500' ||
          req.headers['x-orbit-local'] !== '1'
        )
          return json(res, 403, 'Abra http://127.0.0.1:5500/ para usar o Orbit local.');
        return gateway(req, res, { id: 'loopback', admin: true });
      });
    },
  };
}
