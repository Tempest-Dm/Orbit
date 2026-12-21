import { useMemo, useRef, useState } from 'react';
import { Box, ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-react';
import type { Appearance } from '../core/appearance';
import type { Model } from '../core/types';
import { NexusScene, useMedia } from './Nexus';
import { Modal } from './Common';
import { useHealth } from './SystemPanel';

const PAGE_SIZE = 12;
const providerNames: Record<string, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  cloudflare: 'Cloudflare',
  groq: 'Groq',
  puter: 'Puter',
};
type Entry = { id: string; name: string; summary: string; detail: string; alert?: boolean };

// Keep the controls in a fixed ring. Moving the camera only rotates the 3D core.
function Diagram({
  a,
  entries,
  selected,
  pick,
}: {
  a: Appearance;
  entries: Entry[];
  selected: number;
  pick: (index: number) => void;
}) {
  const start = Math.floor(selected / PAGE_SIZE) * PAGE_SIZE;
  const page = entries.slice(start, start + PAGE_SIZE);
  const points = page.map((entry, i) => {
    const angle = (i * 2 * Math.PI) / page.length;
    return { entry, index: start + i, x: 50 + 40 * Math.sin(angle), y: 50 - 40 * Math.cos(angle) };
  });
  return (
    <section className="diagram" aria-label="Mapa interativo">
      <div className="diagram-caption">
        {entries.length > PAGE_SIZE && (
          <button
            className="icon-btn"
            disabled={!start}
            aria-label="Grupo anterior"
            onClick={() => pick(start - PAGE_SIZE)}
          >
            <ChevronLeft />
          </button>
        )}
        <strong aria-live="polite" aria-atomic="true">
          {selected + 1} · {entries[selected].name}
        </strong>
        {entries.length > PAGE_SIZE && (
          <button
            className="icon-btn"
            disabled={start + PAGE_SIZE >= entries.length}
            aria-label="Próximo grupo"
            onClick={() => pick(start + PAGE_SIZE)}
          >
            <ChevronRight />
          </button>
        )}
      </div>
      <NexusScene a={a} styleName="network-scene">
        <svg
          className="diagram-lines"
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <ellipse cx="50" cy="50" rx="40" ry="40" />
          {points.map(({ entry, index, x, y }) => (
            <line
              key={entry.id}
              x1="50"
              y1="50"
              x2={x}
              y2={y}
              className={index === selected ? 'active' : ''}
            />
          ))}
        </svg>
        {points.map(({ entry, index, x, y }) => (
          <button
            className="diagram-point"
            key={entry.id}
            style={{ left: x + '%', top: y + '%' }}
            aria-label={`Ponto ${index + 1} · ${entry.name}`}
            aria-pressed={index === selected}
            onClick={() => pick(index)}
          >
            {index + 1}
          </button>
        ))}
      </NexusScene>
    </section>
  );
}

function Explorer({
  a,
  entries,
  actions,
  empty,
}: {
  a: Appearance;
  entries: Entry[];
  actions: React.ReactNode;
  empty: React.ReactNode;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const desktop = useMedia('(min-width: 761px) and (min-height: 660px)');
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const allowScene = a.scene && !reduced && a.profile !== 'static' && a.profile !== 'performance';
  const [preference, setPreference] = useState<boolean | null>(null);
  const showMap = allowScene && (preference ?? desktop) && entries.length > 0;
  const selected = Math.max(
    0,
    entries.findIndex((e) => e.id === chosen),
  );
  function pick(index: number) {
    setChosen(entries[index].id);
    if (desktop && list.current) {
      const target = list.current.children[index] as HTMLElement;
      list.current.scrollTop = target.offsetTop - (list.current.clientHeight - target.offsetHeight) / 2;
    }
  }
  return (
    <section className="network-tool">
      <div className="network-actions">
        {actions}
        {allowScene && (
          <button
            className="secondary"
            disabled={!entries.length}
            aria-pressed={showMap}
            onClick={() => setPreference(!showMap)}
          >
            <Box />
            Mapa 3D
          </button>
        )}
      </div>
      {entries.length === 0 ? (
        <div className="network-empty" role="status">
          {empty}
        </div>
      ) : (
        <div className={'network-body' + (showMap ? ' with-diagram' : '')}>
          {showMap && <Diagram a={a} entries={entries} selected={selected} pick={pick} />}
          <div className="network-list" ref={list}>
            {entries.map((entry, i) => (
              <button
                key={entry.id}
                className="network-entry"
                aria-pressed={selected === i}
                onClick={() => setChosen(entry.id)}
              >
                <span aria-hidden="true" className="entry-number">
                  {i + 1}
                </span>
                <span className="network-copy">
                  <strong>{entry.name}</strong>
                  <small className={entry.alert ? 'entry-error' : ''}>{entry.summary}</small>
                  {(selected === i || entry.alert !== undefined) && <small>{entry.detail}</small>}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Providers({ a }: { a: Appearance }) {
  const { health, error, refresh } = useHealth();
  const entries = Object.entries(health?.providers || {}).map(([id, s]) => {
    const blocked = s.blockedUntil > health!.now;
    return {
      id,
      name: providerNames[id] || id,
      alert: blocked || s.failures > 0,
      summary: blocked
        ? 'Bloqueado até ' + new Date(s.blockedUntil).toLocaleTimeString('pt-BR')
        : !s.configured
          ? 'Sem configuração'
          : s.attempts
            ? 'Configurado'
            : 'Configurado · sem testes',
      detail: `${s.successes} com êxito · ${s.failures} ${s.failures === 1 ? 'falha' : 'falhas'}`,
    };
  });
  return (
    <>
      <p className={error ? 'network-message entry-error' : 'network-message'} role="status">
        {error
          ? error + (health ? ' · Exibindo dados da última consulta.' : '')
          : 'Consulte as tentativas e os bloqueios de cada provedor.'}
      </p>
      <Explorer
        a={a}
        entries={entries}
        empty={
          error
            ? 'Tente atualizar a rede.'
            : health
              ? 'Nenhum provedor disponível.'
              : 'Consultando provedores…'
        }
        actions={
          <button className="secondary" onClick={refresh}>
            <RefreshCw />
            Atualizar rede
          </button>
        }
      />
    </>
  );
}

function Universe({ a, catalog }: { a: Appearance; catalog: Model[] }) {
  const [filter, setFilter] = useState('');
  const entries = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase('pt-BR');
    return catalog
      .filter((m) => (m.name + ' ' + m.provider).toLocaleLowerCase('pt-BR').includes(query))
      .map((m) => ({
        id: m.id,
        name: m.name,
        summary:
          m.provider +
          (m.selectable === false ? ' · Só para consulta' : '') +
          (m.contextLength ? ' · ' + m.contextLength.toLocaleString('pt-BR') + ' tokens' : ''),
        detail:
          (m.upstreamId || m.id || 'Padrão') +
          ' · ' +
          (m.pricing === 'free-listed' ? 'Listado como gratuito' : 'Depende da conta'),
      }));
  }, [catalog, filter]);
  return (
    <>
      <p className="network-message">
        Explore o catálogo. Para trocar de modelo, use o seletor do chat.
      </p>
      <Explorer
        a={a}
        entries={entries}
        empty={
          <>
            Nenhum modelo encontrado.{' '}
            {filter && (
              <button className="secondary" onClick={() => setFilter('')}>
                Limpar busca
              </button>
            )}
          </>
        }
        actions={
          <label className="network-filter">
            <Search />
            <input
              type="search"
              className="field"
              aria-label="Filtrar modelos"
              placeholder="Filtrar modelos…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        }
      />
      <p className="network-count" role="status">
        {entries.length} de {catalog.length} modelos
      </p>
    </>
  );
}
export function NetworkDialog({
  a,
  catalog,
  kind,
  close,
}: {
  a: Appearance;
  catalog: Model[];
  kind: 'network' | 'universe';
  close: () => void;
}) {
  return (
    <Modal title={kind === 'network' ? 'Rede de provedores' : 'Universo de modelos'} close={close}>
      {kind === 'network' ? <Providers a={a} /> : <Universe a={a} catalog={catalog} />}
    </Modal>
  );
}
