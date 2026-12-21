import { api } from '../core/session';
import { useEffect } from 'react';
import {
  Star,
  Check,
  SlidersHorizontal,
  Download,
  Upload,
  Trash2,
  ScanLine,
  CodeXml,
  Brain,
  Zap,
  Orbit,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { Model, State } from '../core/types';
import { Modal } from './Common';
import { filterCatalog, refreshRegistry, sourceOf } from '../core/registry';
import { modelName } from '../core/models';
import { errorText } from '../core/puter';
import { download, parseState, loadState, KEY } from '../core/storage';
import { allowed, capabilities, readPrefs, writePrefs } from '../core/advanced';
export function ModelsDialog({
  model,
  catalog,
  setCatalog,
  choose,
  close,
}: {
  model: string;
  catalog: Model[];
  setCatalog: (m: Model[]) => void;
  choose: (id: string) => void;
  close: () => void;
}) {
  const [q, setQ] = useState('');
  const [custom, setCustom] = useState('');
  const [source, setSource] = useState('all');
  const [usable, setUsable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(
    'O modo automático pode enviar contexto para vários provedores. Cada serviço tem sua própria cota.',
  );
  const [prefs, setPrefs] = useState(readPrefs);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tag, setTag] = useState('all');
  const matches = filterCatalog(catalog, q, source, usable).filter(
    (m) =>
      (!usable || allowed(m.id, prefs)) &&
      (!favoritesOnly || prefs.favorites.includes(m.id)) &&
      (tag === 'all' || capabilities(m).includes(tag)),
  );
  function favorite(id: string) {
    const next = {
      ...prefs,
      favorites: prefs.favorites.includes(id)
        ? prefs.favorites.filter((x) => x !== id)
        : [...prefs.favorites, id],
    };
    try {
      writePrefs(next);
      setPrefs(next);
    } catch {
      setStatus('Não foi possível salvar os favoritos.');
    }
  }
  async function load() {
    setLoading(true);
    setStatus('Atualizando catálogo…');
    try {
      const next = await refreshRegistry(catalog);
      setCatalog(next.catalog);
      setStatus(next.status + ' · O catálogo pode ficar em cache por até 5 min.');
    } catch (e) {
      setStatus('Falha na atualização. ' + errorText(e));
    } finally {
      setLoading(false);
    }
  }
  const [filter, show] = useState(false);
  const tags: Record<string, string> = {
    all: 'Todas as tarefas',
    'reasoning candidate': 'Raciocínio',
    'code candidate': 'Programação',
    'fast candidate': 'Rapidez',
  };
  const roles: Record<string, string> = {
    'orbit:smart': 'Seleciona uma rota conforme a pergunta',
    'orbit:fast': 'Prioriza respostas rápidas',
    'orbit:reason': 'Para raciocínio e análises',
    'orbit:code': 'Prioriza modelos para programação',
    'orbit:free-mode': 'Para provedores com cota gratuita configurada',
    '': 'Usa sua conta externa do Puter',
  };
  const [configs, loaded] = useState<Record<string, { configured: boolean }>>({});
  useEffect(() => {
    void api<{ providers: typeof configs }>('orbit/health', {})
      .then(({ providers }) => loaded(providers))
      .catch(() => {});
  }, []);
  const noKeys = Object.keys(configs).length > 0 && !Object.values(configs).some((p) => p.configured);
  const priority = (m: Model) => (m.id === model ? 2 : noKeys && m.id === '' ? 1 : 0);
  const models = matches.sort((a, b) => priority(b) - priority(a));
  return (
    <Modal title="Escolher modelo" close={close}>
      <div className="modal-controls">
        <input
          className="field"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar modelos"
          aria-label="Buscar modelos"
        />
        <button className="secondary" aria-expanded={filter} onClick={() => show(!filter)}>
          <SlidersHorizontal />
          Filtros
        </button>
        <button
          className="secondary"
          aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly(!favoritesOnly)}
          aria-label="Somente favoritos"
        >
          <Star fill={favoritesOnly ? 'var(--accent)' : 'none'} />
        </button>
      </div>
      {filter && (
        <div className="registry-filters">
          <select
            className="field"
            aria-label="Provedor"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            {[
              ['all', 'Todos os provedores'],
              ['orbit', 'Orbit Auto'],
              ['puter', 'Puter'],
              ['openrouter', 'OpenRouter'],
              ['groq', 'Groq'],
              ['gemini', 'Gemini'],
              ['cloudflare', 'Cloudflare'],
            ].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            className="field"
            aria-label="Tarefa"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
          >
            {Object.entries(tags).map(([id, v]) => (
              <option key={id} value={id}>
                {v}
              </option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={usable} onChange={(e) => setUsable(e.target.checked)} />{' '}
            Somente selecionáveis
          </label>
        </div>
      )}
      <p role="status">
        {noKeys
          ? 'O servidor ainda não tem chaves de IA. Selecione o Puter para usar uma conta externa ou configure um provedor no servidor. '
          : ''}
        {status}
      </p>
      {models[0]?.id !== model && (
        <p className="catalog-current">
          <Check aria-hidden="true" /> Modelo atual · {modelName(model, catalog)}
        </p>
      )}
      <div className="model-list">
        {models.slice(0, 300).map((m) => {
          const src = sourceOf(m);
          const disabled = m.selectable === false || !allowed(m.id, prefs);
          const favoriteModel = prefs.favorites.includes(m.id);
          const Mark =
            (
              { 'orbit:fast': Zap, 'orbit:code': CodeXml, 'orbit:reason': Brain } as Record<
                string,
                typeof Zap
              >
            )[m.id] ?? (src === 'orbit' ? Orbit : ScanLine);
          return (
            <div className="model-row" key={m.id}>
              <button
                disabled={disabled}
                className={'model-item' + (m.id === model ? ' selected' : '')}
                aria-current={m.id === model ? 'true' : undefined}
                onClick={() => choose(m.id)}
              >
                <Mark />
                <span>
                  {m.id === model && <span className="catalog-label">Modelo atual</span>}
                  <strong>{m.name}</strong>
                  <small>
                    {Object.hasOwn(roles, m.id)
                      ? roles[m.id]
                      : [
                          m.provider || src,
                          m.upstreamId,
                          m.contextLength ? m.contextLength.toLocaleString('pt-BR') + ' tokens' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                    {disabled
                      ? ' · Indisponível'
                      : configs[src]?.configured === false
                        ? ' · Sem chave'
                        : m.pricing === 'free-listed'
                          ? ' · Cota gratuita'
                          : ''}
                  </small>
                </span>
                {m.id === model && <Check />}
              </button>
              <button
                className="icon-btn"
                aria-label={favoriteModel ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                aria-pressed={favoriteModel}
                onClick={() => favorite(m.id)}
              >
                <Star fill={favoriteModel ? 'var(--accent)' : 'none'} />
              </button>
            </div>
          );
        })}
        {!matches.length && <p>Nenhum modelo encontrado.</p>}
        {matches.length > 300 && (
          <p>Exibindo os primeiros 300 resultados. Refine a busca para ver outros modelos.</p>
        )}
      </div>
      <div className="model-extra">
        <button className="secondary" disabled={loading} onClick={load}>
          {loading ? 'Atualizando…' : 'Atualizar catálogo'}
        </button>
        <small>{matches.length} resultados</small>
      </div>
      <p>A atualização também consulta o Puter. As sugestões por tarefa são estimativas.</p>
      <details>
        <summary>Usar um ID personalizado do Puter</summary>
        <div className="modal-controls">
          <input
            value={custom}
            className="field"
            aria-label="ID do modelo Puter"
            onChange={(e) => setCustom(e.target.value)}
            placeholder="ID do modelo Puter"
          />
          <button
            className="primary"
            disabled={
              !custom.trim() ||
              !allowed(custom.trim(), prefs) ||
              /^(orbit:|discovered:)/i.test(custom.trim())
            }
            onClick={() => choose(custom.trim())}
          >
            Selecionar
          </button>
        </div>
      </details>
    </Modal>
  );
}
export function SettingsDialog({
  state,
  busy,
  close,
  save,
  clear,
  restore,
  toast,
}: {
  state: State;
  busy: boolean;
  close: () => void;
  save: (s: string) => void;
  clear: () => void;
  restore: (s: State) => void;
  toast: (s: string) => void;
}) {
  const [system, setSystem] = useState(state.system);
  const [warning, warn] = useState('');
  const [legacy] = useState(() => {
    try {
      return !!localStorage.getItem(KEY);
    } catch {
      return false;
    }
  });
  const file = useRef<HTMLInputElement>(null);
  function load(next: State) {
    if (
      confirm(
        'Importar ' +
          next.chats.length +
          ' conversas para a conta atual? O histórico e as instruções atuais serão substituídos.',
      )
    ) {
      restore(next);
      close();
      toast('Backup importado.');
    }
  }
  return (
    <Modal title="Preferências" close={close}>
      <label className="setting-label" htmlFor="systemPrompt">
        Instruções para a IA
      </label>
      <textarea
        id="systemPrompt"
        className="field"
        rows={4}
        value={system}
        onChange={(e) => setSystem(e.target.value)}
        placeholder="Como você prefere que o Orbit responda?"
      />
      <p>Estas instruções serão enviadas nas próximas mensagens de todas as conversas.</p>
      <button
        className="primary"
        onClick={() => {
          save(system);
          close();
          toast('Instruções atualizadas.');
        }}
      >
        Salvar instruções
      </button>
      <h3>Dados e privacidade</h3>
      <p>
        Suas conversas ficam na sua conta no servidor. As mensagens e instruções são processadas pelo
        provedor escolhido. Modos automáticos podem consultar mais de um provedor. Evite enviar dados
        sensíveis.
      </p>
      <div className="backup-row">
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            download('orbit-backup.json', JSON.stringify(state, null, 2), 'application/json')
          }
        >
          <Download />
          Exportar backup
        </button>
        <button className="secondary" disabled={busy} onClick={() => file.current?.click()}>
          <Upload />
          Importar backup
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const input = e.currentTarget;
            const f = input.files?.[0];
            if (!f) return;
            try {
              if (f.size > 12 * 1024 * 1024) throw Error('O backup excede 12 MB.');
              load(parseState(JSON.parse(await f.text())));
            } catch (err) {
              warn(
                err instanceof SyntaxError ? 'O arquivo não é um backup JSON válido.' : errorText(err),
              );
            } finally {
              input.value = '';
            }
          }}
        />
      </div>
      <p>
        O backup JSON inclui conversas, modelo e instruções. A importação substitui esses dados. Guarde
        uma cópia antes de importar.
      </p>
      {legacy && (
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              try {
                load(loadState());
              } catch {
                warn('Não foi possível ler o histórico antigo.');
              }
            }}
          >
            Importar histórico local da versão anterior
          </button>
          <p>Faça isso somente se o histórico deste navegador for seu. A cópia local será mantida.</p>
        </>
      )}
      {warning && (
        <div className="auth-error" role="alert">
          {warning}
        </div>
      )}
      <button className="secondary sign-out" disabled={busy} onClick={clear}>
        <Trash2 />
        Apagar todas as conversas
      </button>
    </Modal>
  );
}
