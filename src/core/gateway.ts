import { gatewayHeaders } from './session';
import type { ContextMessage } from './types';
import { streamChat, errorText } from './puter';
import {
  automaticModes,
  allowed,
  plan,
  QWEN,
  CF_GLM,
  CF_GEMMA,
  defaultPrefs,
  type GatewayPrefs,
} from './advanced';
export const FREE = 'orbit:openrouter-free';
export const AUTO = 'orbit:auto';
export const GROQ_FAST = 'orbit:groq-fast';
export const GROQ_REASONING = 'orbit:groq-reasoning';
export const GEMINI = 'orbit:gemini-lite';
export const MULTI = 'orbit:multi';
const routes: Record<string, string> = {
  [FREE]: 'openrouter-free',
  [GROQ_FAST]: 'groq-fast',
  [GROQ_REASONING]: 'groq-reasoning',
  [GEMINI]: 'gemini-lite',
  [QWEN]: 'groq-qwen',
  [CF_GLM]: 'cf-glm',
  [CF_GEMMA]: 'cf-gemma',
};
// Only call with the concrete target reported by streamGateway, after routing.
export function routeForTarget(target: string) {
  if (Object.hasOwn(routes, target)) return routes[target];
  if (target.startsWith('orbit:openrouter-model:')) return target.slice(6);
  return 'puter';
}
// Account and server controls apply to every model. Retrying on a different
// provider cannot resolve them and would multiply requests while throttled.
function isLocalBlock(error: unknown) {
  const e = error as { code?: unknown; status?: unknown } | null;
  return e?.status === 401 || (typeof e?.code === 'string' && e.code.startsWith('ORBIT_'));
}
export function canFallback(error: unknown): boolean {
  // Explicit payment / rate-limit failures only; never silently retry unknown errors.
  const e = error as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    error?: { code?: unknown; status?: unknown; message?: unknown };
  } | null;
  if (isLocalBlock(e)) return false;
  return /(?:\b402\b|\b429\b|insufficient[_ -]funds|payment required|rate[_ -]limit|quota exceeded)/i.test(
    [
      errorText(error),
      e?.status,
      e?.statusCode,
      e?.code,
      e?.error?.code,
      e?.error?.status,
      e?.error?.message,
    ].join(' '),
  );
}
// Puter uses the browser SDK, so its breaker is scoped to this page session.
let puterBlockedUntil = 0,
  puterAttempts = 0,
  puterFailures = 0;
export function puterHealth() {
  return { blockedUntil: puterBlockedUntil, attempts: puterAttempts, failures: puterFailures };
}
export function resetPuterHealth() {
  puterBlockedUntil = 0;
  puterAttempts = 0;
  puterFailures = 0;
}
async function guardedPuter(
  context: ContextMessage[],
  model: string,
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  if (puterBlockedUntil > Date.now())
    throw Object.assign(
      new Error(
        'Cota do Puter esgotada. Tente após ' + new Date(puterBlockedUntil).toLocaleTimeString(),
      ),
      { status: 429 },
    );
  puterAttempts++;
  try {
    await streamChat(context, model, signal, onText);
  } catch (e) {
    if (!signal.aborted) {
      puterFailures++;
      if (canFallback(e)) puterBlockedUntil = Date.now() + 300000;
    }
    throw e;
  }
}
export async function streamLocal(
  context: ContextMessage[],
  signal: AbortSignal,
  onText: (text: string) => void,
  route: string,
) {
  let response: Response;
  try {
    response = await fetch('/api/orbit/chat', {
      method: 'POST',
      headers: gatewayHeaders(),
      body: JSON.stringify({ messages: context, route }),
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw Object.assign(new Error('Sem conexão com o servidor.'), { status: 502 });
  }
  if (!response.ok) {
    if (response.status === 401 && gatewayHeaders()['X-Orbit-User'])
      window.dispatchEvent(new Event('orbit-expired'));
    let code: string | undefined;
    let message = `Gateway HTTP ${response.status}`;
    try {
      const data = await response.json();
      if (typeof data.error === 'string') message = data.error;
      if (typeof data.code === 'string') code = data.code;
    } catch {}
    throw Object.assign(new Error(message), { status: response.status, code });
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream'))
    throw new Error('Servidor de IA indisponível.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  function event(line: string) {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') {
      completed = true;
      return;
    }
    const obj = JSON.parse(data);
    if (obj.error) throw Object.assign(new Error('O provedor interrompeu a resposta.'), { status: 502 });
    const choice = obj.choices?.[0];
    if (choice?.finish_reason === 'error')
      throw Object.assign(new Error('O modelo não conseguiu gerar a resposta.'), { status: 502 });
    const content = choice?.delta?.content;
    if (typeof content === 'string') onText(content);
  }
  try {
    while (!signal.aborted && !completed) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (signal.aborted || completed) break;
        event(line.trimEnd());
      }
    }
    if (!signal.aborted && !completed && buffer.trim()) event(buffer.trimEnd());
    if (!signal.aborted && !completed)
      throw Object.assign(new Error('A transmissão da resposta foi interrompida.'), { status: 502 });
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function streamGateway(
  context: ContextMessage[],
  model: string,
  signal: AbortSignal,
  onText: (text: string) => void,
  onModel: (model: string) => void,
  prefs: GatewayPrefs = defaultPrefs(),
) {
  if (!allowed(model, prefs)) throw new Error('Provedor desativado nas preferências do gateway.');
  if (automaticModes.includes(model)) {
    const errors: string[] = [];
    for (const target of plan(model, context, prefs)) {
      if (signal.aborted) return;
      let emitted = false;
      onModel(target);
      try {
        return await streamLocal(
          context,
          signal,
          (t) => {
            if (t) emitted = true;
            onText(t);
          },
          routes[target],
        );
      } catch (e) {
        if (signal.aborted || emitted || isLocalBlock(e)) throw e;
        const status = (e as { status?: number })?.status;
        if (!canFallback(e) && !(status && [403, 404, 500, 502, 503, 504].includes(status))) throw e;
        errors.push(errorText(e));
      }
    }
    throw new Error(
      'Nenhum modelo respondeu. Se não tiver chaves no servidor, escolha o Puter em Modelos. ' +
        (errors.at(-1) ?? ''),
    );
  }

  if (model.startsWith('orbit:openrouter-model:')) {
    onModel(model);
    return streamLocal(context, signal, onText, model.slice(6));
  }
  if (Object.hasOwn(routes, model)) {
    onModel(model);
    return streamLocal(context, signal, onText, routes[model]);
  }
  if (model === MULTI) {
    const errors: string[] = [];
    // Explicit opt-in. Avoid Puter here; keep legacy Auto behavior unchanged.
    for (const target of [FREE, GROQ_FAST, GEMINI].filter((id) => allowed(id, prefs))) {
      if (signal.aborted) return;
      let emitted = false;
      onModel(target);
      try {
        return await streamLocal(
          context,
          signal,
          (t) => {
            if (t) emitted = true;
            onText(t);
          },
          routes[target],
        );
      } catch (e) {
        if (signal.aborted || emitted || isLocalBlock(e)) throw e;
        const status = (e as { status?: number })?.status;
        // Only explicit quota/payment or missing local configuration.
        if (
          !canFallback(e) &&
          !(status === 503 && /not configured|não configurad[oa]/i.test(errorText(e)))
        )
          throw e;
        errors.push(errorText(e));
      }
    }
    throw new Error('Nenhum provedor respondeu. ' + errors.join(' | '));
  }
  if (model.startsWith('orbit:') && model !== AUTO) throw new Error('Escolha um modelo do catálogo.');
  if (model !== AUTO) {
    onModel(model);
    return guardedPuter(context, model, signal, onText);
  }
  if (!allowed('', prefs)) {
    if (!allowed(FREE, prefs)) throw new Error('Os dois provedores estão desativados.');
    onModel(FREE);
    return streamLocal(context, signal, onText, routes[FREE]);
  }
  let emitted = false;
  onModel('');
  try {
    return await guardedPuter(context, '', signal, (t) => {
      if (t) emitted = true;
      onText(t);
    });
  } catch (e) {
    if (signal.aborted || emitted || !canFallback(e)) throw e;
  }
  if (!allowed(FREE, prefs)) throw new Error('Falha no Puter. O OpenRouter está desativado.');
  onModel(FREE);
  return streamLocal(context, signal, onText, routes[FREE]);
}
