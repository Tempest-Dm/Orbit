import type { Model } from './types';
import { SMART, FAST, REASON, CODE, FREE_MODE, QWEN, CF_GLM, CF_GEMMA } from './advanced';
import { FREE, AUTO, GROQ_FAST, GROQ_REASONING, GEMINI, MULTI } from './gateway';
export const defaults: Model[] = [
  { id: SMART, name: 'Orbit Smart', provider: 'Orbit · por tarefa' },
  { id: FAST, name: 'Orbit Fast', provider: 'Orbit · prioriza rapidez' },
  { id: REASON, name: 'Orbit Reasoning', provider: 'Orbit · prioriza raciocínio' },
  { id: CODE, name: 'Orbit Code', provider: 'Orbit · prioriza código' },
  { id: FREE_MODE, name: 'Orbit Free', provider: 'Orbit · apenas contas gratuitas' },
  {
    id: QWEN,
    name: 'Groq · Qwen 3.8 27B',
    provider: 'Groq',
    source: 'groq',
    pricing: 'account-dependent',
  },
  {
    id: CF_GLM,
    name: 'Cloudflare · GLM 4.7 Flash',
    provider: 'Cloudflare',
    source: 'cloudflare',
    pricing: 'account-dependent',
  },
  {
    id: CF_GEMMA,
    name: 'Cloudflare · Gemma 4 26B',
    provider: 'Cloudflare',
    source: 'cloudflare',
    pricing: 'account-dependent',
  },
  {
    id: MULTI,
    name: 'Orbit Auto · OpenRouter → Groq → Gemini',
    provider: 'Orbit Gateway (rotas alternativas)',
  },
  { id: GROQ_FAST, name: 'Groq · GPT OSS 20B', provider: 'Groq (chave do servidor)' },
  { id: GROQ_REASONING, name: 'Groq · GPT OSS 120B', provider: 'Groq (chave do servidor)' },
  { id: GEMINI, name: 'Google · Gemini 3.1 Flash-Lite', provider: 'Gemini (chave do servidor)' },
  { id: FREE, name: 'OpenRouter · Free router', provider: 'OpenRouter (chave do servidor)' },
  { id: AUTO, name: 'Auto · Puter → OpenRouter free', provider: 'Orbit Gateway (rotas alternativas)' },
  { id: '', name: 'Puter · Automático', provider: 'Seleção automática do Puter' },
];
export const modelName = (id: string, catalog: Model[]) =>
  catalog.find((m) => m.id === id)?.name ||
  (id.startsWith('orbit:openrouter-model:') ? id.slice('orbit:openrouter-model:'.length) : id) ||
  'Puter · Automático';
export function normalizeModels(list: unknown): Model[] {
  if (!Array.isArray(list)) throw new Error('Unexpected catalog response');
  const map = new Map(defaults.map((m) => [m.id, m]));
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const id = m.puterId || m.id;
    if (
      typeof id !== 'string' ||
      !id ||
      id.startsWith('orbit:') ||
      id.startsWith('discovered:') ||
      (Array.isArray(m.modalities?.output) && !m.modalities.output.includes('text'))
    )
      continue;
    map.set(id, {
      id,
      name: typeof m.name === 'string' ? m.name : id,
      provider: typeof m.provider === 'string' ? m.provider : 'Puter',
      source: 'puter',
    });
  }
  return [...map.values()];
}
