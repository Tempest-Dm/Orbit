import { gatewayHeaders } from './session';
import type { Model, ModelSource } from './types';
import { defaults, normalizeModels } from './models';
import { sdk, loadPuter } from './puter';
import { providerOf } from './advanced';
export const sourceOf = (m: Model): ModelSource => m.source ?? providerOf(m.id);
export function mergeCatalog(previous: Model[], updates: Model[], sources: ModelSource[]): Model[] {
  const map = new Map(defaults.map((m) => [m.id, m]));
  for (const m of previous) if (!sources.includes(sourceOf(m))) map.set(m.id, m);
  for (const m of updates) map.set(m.id, m);
  return [...map.values()];
}
export function filterCatalog(catalog: Model[], query: string, source: string, usableOnly: boolean) {
  const q = query.trim().toLowerCase();
  return catalog.filter(
    (m) =>
      (source === 'all' || sourceOf(m) === source) &&
      (!usableOnly || m.selectable !== false) &&
      [m.id, m.name, m.provider, m.upstreamId].filter(Boolean).join(' ').toLowerCase().includes(q),
  );
}
function withDeadline<T>(task: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Catalog timeout')), ms);
    task.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
export async function refreshRegistry(previous: Model[]) {
  const results = await Promise.allSettled([
    withDeadline(
      loadPuter()
        .then(() => sdk().ai.listModels())
        .then(normalizeModels),
      12000,
    ),
    fetch('/api/orbit/models', {
      method: 'POST',
      headers: gatewayHeaders(),
      signal: AbortSignal.timeout(35000),
    }).then(async (r) => {
      if (!r.ok) throw new Error('Gateway HTTP ' + r.status);
      const data = await r.json();
      if (!Array.isArray(data.providers)) throw new Error('Invalid catalog');
      return data.providers;
    }),
  ]);
  const updates: Model[] = [];
  const sources: ModelSource[] = [];
  const status: string[] = [];
  if (results[0].status === 'fulfilled') {
    updates.push(...results[0].value.filter((m) => sourceOf(m) === 'puter'));
    sources.push('puter');
    status.push('Puter disponível');
  } else status.push('Puter: indisponível');
  if (results[1].status === 'fulfilled') {
    for (const p of results[1].value) {
      if (!['openrouter', 'groq', 'gemini'].includes(p.provider)) continue;
      const source = p.provider as ModelSource;
      status.push(`${source}: ${p.status === 'loaded' ? p.models.length + ' modelos' : p.status}`);
      if (p.status === 'loaded' || p.status === 'not-configured') {
        sources.push(source);
        if (Array.isArray(p.models))
          updates.push(
            ...p.models.filter(
              (m: Model) =>
                m && typeof m.id === 'string' && typeof m.name === 'string' && m.source === source,
            ),
          );
      } else if (p.status === 'error') {
        sources.push(source);
      }
    }
  } else status.push('Local Gateway: indisponível');
  return { catalog: mergeCatalog(previous, updates, sources), status: status.join(' · ') };
}
