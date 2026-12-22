import { createRegistry, OPEN_PREFIX, readProviderJson } from './registry.mjs';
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

const errorCodes = {
  400: 'INVALID_REQUEST',
  401: 'SESSION_EXPIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'ORBIT_RATE_LIMIT',
  502: 'PROVIDER_ERROR',
  503: 'PROVIDER_UNAVAILABLE',
  504: 'PROVIDER_TIMEOUT',
};

function json(res, status, body, code = errorCodes[status] ?? 'GATEWAY_ERROR') {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(typeof body === 'string' ? { error: body, code } : body));
}

async function keyUsage(key, fetcher, res, validSession) {
  if (!key?.trim()) return json(res, 503, 'OpenRouter não configurado.');
  try {
    const response = await fetcher('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: 'Bearer ' + key.trim() },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return json(res, 502, 'Uso da chave indisponível (HTTP ' + response.status + ').');
    }
    const data = (await readProviderJson(response, 64 * 1024)).data ?? {};
    if (!validSession()) return json(res, 401, 'Sua sessão mudou ou expirou. Entre novamente.');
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
    contentSeen = false,
    received = 0,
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
    if (content.trim()) contentSeen = true;
    return 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
  }

  for await (const chunk of body) {
    if (signal.aborted) break;
    received += chunk.byteLength;
    if (received > 8 * 1024 * 1024) throw new Error('Resposta excessiva.');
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
  return { ok: complete && contentSeen && !failed, usage };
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
  // Version 2.2 accepts text only. Unsupported requests never reach a provider.
  if (body?.tools !== undefined || body?.tool_choice !== undefined || body?.attachments !== undefined)
    return json(res, 400, 'O gateway aceita apenas conversas de texto.', 'TEXT_ONLY');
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

// One adapter for the allowlisted OpenAI-compatible text endpoints. A future
// adapter must explicitly opt in to other content types and handle their events.
export function textRequest(route, messages) {
  return {
    model: route.model,
    messages: messages.map(({ role, content }) => ({ role, content })),
    stream: true,
    ...(route.key === 'groq' ? { max_completion_tokens: 2048 } : { max_tokens: 2048 }),
    ...(route.key === 'groq' && route.model.startsWith('openai/gpt-oss')
      ? { reasoning_effort: 'low' }
      : {}),
    ...(route.key === 'gemini' ? { reasoning_effort: 'minimal' } : {}),
  };
}

const defaultControls = Object.freeze({
  userRpm: 30,
  serverRpm: 300,
  userConcurrency: 2,
  serverConcurrency: 20,
});

function createRateGate() {
  const counts = new Map();
  let window = 0,
    accepted = 0;
  return (id, controls) => {
    const minute = Math.floor(Date.now() / 60_000);
    if (window !== minute) {
      window = minute;
      counts.clear();
      accepted = 0;
    }
    const used = counts.get(id) ?? 0;
    if (used >= controls.userRpm || accepted >= controls.serverRpm) return false;
    counts.set(id, used + 1);
    accepted++;
    return true;
  };
}

// The public server always calls this after checking the session in api.mjs.
export function createGateway(keys, fetcher = globalThis.fetch, limits = {}) {
  let active = 0;
  const activeByUser = new Map();
  const allow = createRateGate();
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
    const controls = usage?.controls ?? defaultControls;
    const validSession = () => !access.current || access.current(req)?.id === id;
    const expired = () => json(res, 401, 'Sua sessão mudou ou expirou. Entre novamente.');
    if (req.method !== 'POST') return json(res, 405, 'Use POST nesta rota.');
    if (path === '/api/orbit/key-usage') {
      if (!admin) return json(res, 403, 'O uso da chave é restrito ao administrador.');
      return keyUsage(keys.openrouter, fetcher, res, validSession);
    }
    if (path === '/api/orbit/health') {
      const stats = admin ? health.snapshot() : userStats(id).snapshot(health);
      return json(res, 200, {
        ...stats,
        scope: admin ? 'server-session' : 'user-session',
        canViewKeyUsage: admin,
        activeRequests: activeByUser.get(id) ?? 0,
        concurrencyLimit: Math.min(controls.userConcurrency, controls.serverConcurrency),
        ...usage?.snapshot(id),
      });
    }
    if (path === '/api/orbit/models') {
      const providers = await registry.list(false);
      if (!validSession()) return expired();
      return json(res, 200, { providers });
    }
    if (path !== '/api/orbit/chat') return json(res, 404, 'Rota desconhecida.');
    if (!allow(id, controls)) {
      res.setHeader('Retry-After', Math.ceil((60_000 - (Date.now() % 60_000)) / 1000));
      return json(res, 429, 'Limite de solicitações do Orbit. Aguarde um minuto.', 'ORBIT_RATE_LIMIT');
    }
    if ((activeByUser.get(id) ?? 0) >= controls.userConcurrency)
      return json(res, 429, 'Limite de respostas simultâneas da conta atingido.', 'ORBIT_CONCURRENCY');
    if (active >= controls.serverConcurrency)
      return json(
        res,
        429,
        'O servidor está ocupado. Tente novamente em instantes.',
        'ORBIT_CONCURRENCY',
      );

    active++;
    activeByUser.set(id, (activeByUser.get(id) ?? 0) + 1);
    const controller = new AbortController();
    let timedOut = false,
      revoked = false,
      reservation,
      heartbeat;
    const stop = () => controller.abort();
    res.once('close', stop);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, 120_000);
    const runs = [];
    const finish = (status, headers, tokens) => {
      if (!runs.length || runs[0][1].done) return;
      const canceled = controller.signal.aborted && !timedOut;
      for (const [stats, run] of runs) {
        stats.finish(run, status, headers, tokens, canceled);
      }
      try {
        reservation?.finish(status, canceled, performance.now() - startedAt);
      } catch {
        // A failed telemetry write must not interrupt the response or leak data.
        console.error('[Orbit] Falha ao registrar a conclusão de uma solicitação.');
      }
    };
    let startedAt;
    try {
      const input = await readChat(req, res);
      if (!input) return;
      if (!validSession()) return expired();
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
      if (!validSession()) return expired();
      const blocked = health.check(route.key, routeId);
      if (blocked)
        return json(
          res,
          blocked.status,
          blocked.code === 'PROVIDER_SESSION_LIMIT'
            ? 'O limite interno do Orbit para esse provedor foi atingido.'
            : 'Provedor temporariamente indisponível. Tente outra rota.',
          blocked.code,
        );
      if (usage) {
        try {
          reservation = usage.reserve(id, route.key);
        } catch {
          return json(
            res,
            503,
            'Não foi possível consultar a cota. Tente novamente.',
            'ORBIT_LIMIT_UNAVAILABLE',
          );
        }
        if (reservation.code === 'SESSION_EXPIRED') return expired();
        if (reservation.code) {
          const server = reservation.code === 'ORBIT_SERVER_DAILY_LIMIT';
          return json(
            res,
            429,
            server
              ? 'Limite diário do servidor Orbit atingido. Renovação à meia-noite UTC.'
              : 'Limite diário da conta no Orbit atingido. Renovação à meia-noite UTC.',
            reservation.code,
          );
        }
      }
      if (access.current) {
        // Session revocation also stops long-running upstream requests.
        heartbeat = setInterval(() => {
          try {
            if (validSession()) return;
          } catch {
            /* unavailable session store */
          }
          revoked = true;
          stop();
        }, 3000);
      }
      startedAt = performance.now();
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
        body: JSON.stringify(textRequest(route, messages)),
        redirect: 'error',
        signal: controller.signal,
      });
      if (!validSession()) {
        revoked = true;
        stop();
        await response.body?.cancel().catch(() => {});
        return expired();
      }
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
          status === 429 ? 'PROVIDER_RATE_LIMIT' : 'PROVIDER_ERROR',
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
      finish(timedOut ? 504 : 502);
      if (res.headersSent) {
        if (!res.destroyed) res.end('data: {"error":true}\n\n');
      } else if (revoked) expired();
      else json(res, timedOut ? 504 : 502, 'Conexão com o provedor indisponível ou interrompida.');
    } finally {
      finish(timedOut ? 504 : 502);
      clearTimeout(timer);
      clearInterval(heartbeat);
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
