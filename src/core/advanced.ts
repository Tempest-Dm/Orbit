import { localKey } from './session';
import type { ContextMessage, Model } from './types';
export const FAST = 'orbit:fast',
  REASON = 'orbit:reason',
  CODE = 'orbit:code',
  SMART = 'orbit:smart',
  FREE_MODE = 'orbit:free-mode';
export const QWEN = 'orbit:groq-qwen',
  CF_GLM = 'orbit:cf-glm',
  CF_GEMMA = 'orbit:cf-gemma';
export const automaticModes = [FAST, REASON, CODE, SMART, FREE_MODE];
export type Provider = 'puter' | 'openrouter' | 'groq' | 'gemini' | 'cloudflare';
export const providers: Provider[] = ['puter', 'openrouter', 'groq', 'gemini', 'cloudflare'];
export type GatewayPrefs = {
  disabled: Provider[];
  contextBudget: number;
  favorites: string[];
  cloudflare: boolean;
};
export const defaultPrefs = (): GatewayPrefs => ({
  disabled: [],
  contextBudget: 18000,
  favorites: [],
  cloudflare: false,
});
export function parsePrefs(raw: unknown): GatewayPrefs {
  const x = raw as Partial<GatewayPrefs> | null;
  return {
    disabled: Array.isArray(x?.disabled) ? providers.filter((p) => x.disabled?.includes(p)) : [],
    contextBudget:
      typeof x?.contextBudget === 'number' &&
      [0, 8000, 12000, 18000, 24000, 48000].includes(x.contextBudget)
        ? x.contextBudget
        : 18000,
    favorites: Array.isArray(x?.favorites)
      ? [...new Set(x.favorites.filter((v) => typeof v === 'string' && v.length <= 250))].slice(0, 500)
      : [],
    cloudflare: x?.cloudflare === true,
  };
}
export function readPrefs(): GatewayPrefs {
  try {
    return parsePrefs(JSON.parse(localStorage.getItem(localKey('orbit-gateway-v13')) || 'null'));
  } catch {
    return defaultPrefs();
  }
}
export function writePrefs(p: GatewayPrefs) {
  localStorage.setItem(localKey('orbit-gateway-v13'), JSON.stringify(parsePrefs(p)));
}
export function providerOf(id: string): Provider | 'orbit' {
  if (id.startsWith('orbit:openrouter')) return 'openrouter';
  if (id.startsWith('orbit:groq')) return 'groq';
  if (id.startsWith('orbit:gemini')) return 'gemini';
  if (id.startsWith('orbit:cf-')) return 'cloudflare';
  return id.startsWith('orbit:') ? 'orbit' : 'puter';
}
export function allowed(id: string, p: GatewayPrefs) {
  const provider = providerOf(id);
  return (
    provider === 'orbit' ||
    (!p.disabled.includes(provider) && (provider !== 'cloudflare' || p.cloudflare))
  );
}
export function taskType(text: string): 'code' | 'reason' | 'chat' {
  if (
    /\b(c[oó]digo|programa[cç][aã]o|python|javascript|typescript|debug|algoritmo|sql|react|code|programming|refator|bug|function)\b/i.test(
      text,
    )
  )
    return 'code';
  if (
    /\b(matem[aá]tica|racioc[ií]nio|demonstre|prove|equation|equação|calcule|derive|logic|an[aá]lise|mathematics|reasoning)\b/i.test(
      text,
    )
  )
    return 'reason';
  return 'chat';
}
export function plan(mode: string, context: ContextMessage[], p: GatewayPrefs) {
  const type =
    mode === SMART
      ? taskType([...context].reverse().find((m) => m.role === 'user')?.content || '')
      : mode === CODE
        ? 'code'
        : mode === REASON
          ? 'reason'
          : 'chat';
  const free = 'orbit:openrouter-free',
    fast = 'orbit:groq-fast',
    reason = 'orbit:groq-reasoning',
    gemini = 'orbit:gemini-lite';
  let list =
    mode === FREE_MODE
      ? [free, fast, gemini, QWEN, CF_GLM, CF_GEMMA]
      : type === 'code'
        ? [QWEN, reason, gemini, free, CF_GLM]
        : type === 'reason'
          ? [reason, QWEN, gemini, free, CF_GLM]
          : [fast, gemini, free, QWEN, CF_GEMMA];
  return list.filter((id) => allowed(id, p));
}
// No extra AI call, no fabricated summary. Keep the system prompt and a contiguous recent suffix.
export function optimizeContext(context: ContextMessage[], budget: number) {
  if (!budget) return { messages: context, omitted: 0 };
  const mandatory = context.filter((m) => m.role === 'system');
  const turns = context.filter((m) => m.role !== 'system');
  const size = (m: ContextMessage) => m.content.length + 24;
  let remaining = budget - mandatory.reduce((n, m) => n + size(m), 0);
  const keep: ContextMessage[] = [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const m = turns[i];
    if (keep.length && size(m) > remaining) break;
    keep.unshift(m);
    remaining -= size(m);
  }
  while (keep.length > 1 && keep[0].role === 'assistant') keep.shift();
  return { messages: [...mandatory, ...keep], omitted: turns.length - keep.length };
}
export function capabilities(m: Model): string[] {
  const id = (m.upstreamId || m.id).toLowerCase();
  const tags = ['text'];
  if (/gpt-oss|qwen|deepseek-r1|reason|glm-4\.7/.test(id)) tags.push('reasoning candidate');
  if (/qwen|coder|gpt-oss/.test(id)) tags.push('code candidate');
  if (/lite|20b|8b|fast/.test(id)) tags.push('fast candidate');
  return tags;
}
export function canCompare(m: Model, p: GatewayPrefs) {
  return (
    m.selectable !== false &&
    providerOf(m.id) !== 'orbit' &&
    providerOf(m.id) !== 'puter' &&
    allowed(m.id, p)
  );
}
