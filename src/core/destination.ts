import { routeForTarget } from './gateway';
import { modelName } from './models';
import type { Model } from './types';

export function compactModel(label: string) {
  if (label.startsWith('Orbit Auto ·')) return 'Orbit Auto';
  if (label.startsWith('Auto ·')) return 'Auto · Puter';
  if (label === 'Google · Gemini 3.1 Flash-Lite') return 'Gemini 3.1 Flash-Lite';
  return label.replace(/^(Groq|Google|Cloudflare|OpenRouter) · /, '');
}

export interface Destination {
  name: string;
  provider: string;
  route: string;
  status: string;
}

export function describeDestination(
  delivery: { requested: string; target?: string; status: string } | undefined,
  catalog: Model[],
): Destination | undefined {
  if (!delivery) return;
  const { target, status } = delivery;
  if (target === undefined) {
    return { name: modelName(delivery.requested, catalog), provider: 'Sem destino', route: '—', status };
  }
  const route = routeForTarget(target);
  const provider = route.startsWith('groq-')
    ? 'Groq'
    : route.startsWith('gemini-')
      ? 'Gemini'
      : route.startsWith('cf-')
        ? 'Cloudflare'
        : route.startsWith('openrouter-')
          ? 'OpenRouter'
          : 'Puter';
  const name = compactModel(modelName(target, catalog)).replace(/^Puter · /, '');
  return { name, provider, route, status };
}
