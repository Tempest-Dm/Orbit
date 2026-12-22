import { useEffect, useState } from 'react';
import {
  Activity,
  CircleAlert,
  CircleCheck,
  Clock3,
  KeyRound,
  LockKeyhole,
  CircleMinus,
  Check,
  Cloud,
  TextQuote,
  RotateCcw,
  Route,
} from 'lucide-react';
import { Icon, Modal } from './Common';
import {
  providers,
  readPrefs,
  writePrefs,
  defaultPrefs,
  providerOf,
  type GatewayPrefs,
  type Provider,
} from '../core/advanced';
import { puterHealth } from '../core/gateway';
import { modelName, defaults } from '../core/models';
import { compactModel, type Destination } from '../core/destination';
import { sdk, errorText } from '../core/puter';
import { gatewayHeaders } from '../core/session';
import { download } from '../core/storage';
type Quota = {
  remainingRequests: number | null;
  remainingTokens: number | null;
  limitRequests: number | null;
  limitTokens: number | null;
  resetRequests: string | null;
  resetTokens: string | null;
  observedAt: number;
};
type Stats = {
  attempts: number;
  successes: number;
  failures: number;
  canceled: number;
  averageMs: number | null;
  estimatedInputTokens: number;
  reportedInputTokens: number;
  reportedOutputTokens: number;
  usageReports: number;
  lastStatus: number | null;
  blockedUntil: number;
  quota: Quota | null;
  configured?: boolean;
  sessionLimit?: number | null;
  availability?: 'not-configured' | 'limited' | 'cooldown' | 'observed' | 'unknown' | 'error';
};
type Health = {
  dailyLimit?: number;
  dailyUsed?: number;
  activeRequests?: number;
  concurrencyLimit?: number;
  dailyProviders?: Record<
    string,
    {
      attempts: number;
      successes: number;
      failures: number;
      cancelled: number;
      averageMs: number | null;
    }
  >;
  canViewKeyUsage?: boolean;
  scope: 'server-session' | 'user-session';
  now: number;
  providers: Record<string, Stats>;
  routes: Record<string, Stats>;
};
const fmt = (n: number | null | undefined) => (n == null ? 'Sem dados' : n.toLocaleString('pt-BR'));
const dollars = (n: number) => '$' + (n / 100000000).toFixed(4);

const labels: Record<string, string> = {
  openrouter: 'OpenRouter',
  groq: 'Groq',
  gemini: 'Gemini',
  cloudflare: 'Cloudflare',
  puter: 'Puter',
};
const clock = (value: number) => new Date(value).toLocaleTimeString('pt-BR');
const routeOwner = (id: string) => providerOf('orbit:' + id);
const routeName = (id: string) =>
  modelName('orbit:' + id, defaults)
    .replace(/^orbit:/, '')
    .split(' · ')
    .at(-1);

type Props = { close: () => void; busy: boolean; requested?: string; destination?: Destination };

const symbols = {
  done: CircleCheck,
  failed: CircleAlert,
  paused: CircleMinus,
  blocked: LockKeyhole,
  running: Activity,
  waiting: Clock3,
};
function Status({ kind, children }: { kind: keyof typeof symbols; children: React.ReactNode }) {
  const Symbol = symbols[kind];
  return (
    <span className="provider-status" data-state={kind}>
      <Symbol aria-hidden size={15} />
      {children}
    </span>
  );
}
function RouteSummary({ busy, requested, destination }: Omit<Props, 'close'>) {
  const state = destination?.status || (busy ? 'Aguardando rota' : 'Em espera');
  const kind =
    state === 'Falha'
      ? 'failed'
      : state === 'Interrompido'
        ? 'paused'
        : state === 'Concluído'
          ? 'done'
          : state === 'Em andamento'
            ? 'running'
            : 'waiting';
  const title = busy
    ? 'Solicitação atual'
    : destination
      ? state === 'Concluído'
        ? 'Última resposta'
        : 'Última tentativa'
      : 'Próximo envio';
  const name = destination?.name || requested || 'Sem modelo selecionado';
  const hasRoute = destination && destination.route !== '—';
  const label = hasRoute ? destination.provider + ' · ' + name : name;
  return (
    <section className="gw-destination" aria-label={title} aria-live="polite">
      <div className="gw-headline">
        <span className="gw-caption">
          <Route size={16} aria-hidden />
          {title}
        </span>
        <Status kind={kind}>{state}</Status>
      </div>
      <strong>{label}</strong>
      <div className="gw-route-detail">
        {hasRoute ? (
          <>
            Rota <code>{destination.route}</code>
          </>
        ) : state === 'Falha' ? (
          'Nenhum destino confirmado.'
        ) : (
          'A rota aparece quando a solicitação é enviada.'
        )}
        {destination && requested && requested !== label && compactModel(requested) !== name && (
          <span>Seleção atual · {requested}</span>
        )}
      </div>
    </section>
  );
}
function Result({
  stats: s,
  now,
  active,
  providerBlock = 0,
}: {
  stats: Stats;
  now: number;
  active: boolean;
  providerBlock?: number;
}) {
  const until = Math.max(s.blockedUntil, providerBlock);
  if (active || s.attempts > s.successes + s.failures + s.canceled)
    return <Status kind="running">Em andamento</Status>;
  if (until > now)
    return (
      <Status kind="blocked">
        Bloqueio até {clock(until)}
        {s.lastStatus && s.lastStatus >= 400 ? ' · HTTP ' + s.lastStatus : ''}
      </Status>
    );
  if (s.lastStatus === 200) return <Status kind="done">Último envio concluído</Status>;
  if (s.lastStatus === 429) return <Status kind="failed">Limite atingido · HTTP 429</Status>;
  // A canceled request and a network failure may share the same HTTP code.
  if (s.canceled && !s.failures) return <Status kind="paused">Envio interrompido</Status>;
  if (s.lastStatus)
    return (
      <Status kind="failed">
        {s.canceled ? 'Envio não concluído' : 'Falha no último envio'} · HTTP {s.lastStatus}
      </Status>
    );
  if (s.configured === false) return <Status kind="paused">Sem configuração</Status>;
  return <Status kind="waiting">Sem envios</Status>;
}
// Cloudflare used to have two independent preferences. Respect the previous
// effective state until the user explicitly changes it.
function enabled(prefs: GatewayPrefs, provider: Provider) {
  return !prefs.disabled.includes(provider) && (provider !== 'cloudflare' || prefs.cloudflare);
}
const contextLabel = (budget: number) => (budget ? fmt(budget) + ' caracteres' : 'Histórico completo');

function availability(name: Provider, health: Health | null) {
  if (name === 'puter') {
    const until = puterHealth().blockedUntil;
    if (until > Date.now()) return 'Pausa nesta aba até ' + clock(until);
    try {
      if (window.puter?.auth) return sdk().auth.isSignedIn() ? 'Conta conectada' : 'Conta desconectada';
    } catch {
      /* The external SDK is optional. */
    }
    return 'Sessão não consultada';
  }
  const s = health?.providers[name];
  if (!health || !s || s.configured == null) return 'Sem dados do servidor';
  if (!s.configured) return 'Sem configuração no servidor';
  if (s.availability === 'limited') return 'Limite do servidor atingido';
  if (s.blockedUntil > health.now) return 'Pausa até ' + clock(s.blockedUntil);
  if (s.availability === 'cooldown') return 'Pausa temporária';
  const blocked = Object.entries(health.routes).filter(
    ([id, r]) => routeOwner(id) === name && r.blockedUntil > health.now,
  );
  if (blocked.length)
    return blocked.length === 1 ? '1 rota em pausa' : blocked.length + ' rotas em pausa';
  if (s.attempts > s.successes + s.failures + s.canceled) return 'Envio em andamento';
  if (s.availability === 'observed' || s.lastStatus === 200) return 'Último envio concluído';
  if (s.availability === 'error' || s.lastStatus) return 'Último envio sem êxito';
  return 'Configurado · sem teste';
}

function ProviderSwitch({
  name,
  prefs,
  health,
  disabled,
  update,
}: {
  name: Provider;
  prefs: GatewayPrefs;
  health: Health | null;
  disabled: boolean;
  update: (next: GatewayPrefs) => void;
}) {
  const checked = enabled(prefs, name);
  const statusId = 'gw-state-' + name;
  return (
    <label className="gw-provider-switch">
      <span className="gw-provider-info">
        <strong>{labels[name]}</strong>
        <span id={statusId}>{availability(name, health)}</span>
      </span>
      <span className="gw-choice" aria-hidden="true">
        {checked ? 'Ativo' : 'Inativo'}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={labels[name]}
        aria-describedby={statusId}
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          const on = e.target.checked;
          const other = prefs.disabled.filter((p) => p !== name);
          update({
            ...prefs,
            disabled: on || name === 'cloudflare' ? other : [...other, name],
            cloudflare: name === 'cloudflare' ? on : prefs.cloudflare,
          });
        }}
      />
    </label>
  );
}

function DailyUsage({ health }: { health: Health }) {
  const entries = Object.entries(health.dailyProviders ?? {});
  return (
    <section className="gw-daily">
      <h3>Minha conta no Orbit</h3>
      {health.activeRequests != null && health.concurrencyLimit != null && (
        <p>
          Envios simultâneos em andamento · {fmt(health.activeRequests)} de{' '}
          {fmt(health.concurrencyLimit)}
        </p>
      )}
      {entries.length ? (
        <ul>
          {entries.map(([name, record]) => (
            <li key={name}>
              <strong>{labels[name] ?? name}</strong>
              <span>
                {fmt(record.attempts)} {record.attempts === 1 ? 'tentativa' : 'tentativas'}
              </span>
              <span>
                {fmt(record.successes)} com êxito · {fmt(record.failures)}{' '}
                {record.failures === 1 ? 'falha' : 'falhas'} · {fmt(record.cancelled)}{' '}
                {record.cancelled === 1 ? 'cancelada' : 'canceladas'}
              </span>
              <span>
                Duração média · {record.averageMs == null ? 'Sem dados' : fmt(record.averageMs) + ' ms'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>Sem registros por provedor para hoje.</p>
      )}
      <p>
        Os totais diários usam o horário UTC. Cada tentativa enviada pelo servidor conta para o limite do
        Orbit, inclusive em comparações e trocas de rota.
      </p>
    </section>
  );
}

export function GatewayPanel({ close, busy, requested, destination }: Props) {
  const [applied, setApplied] = useState(readPrefs);
  const [prefs, setPrefs] = useState(applied);
  const dirty =
    prefs.contextBudget !== applied.contextBudget ||
    providers.some((p) => enabled(prefs, p) !== enabled(applied, p));
  const selected = providers.filter((p) => enabled(prefs, p));
  const [health, setHealth] = useState<Health | null>(null);
  const [failure, setFailure] = useState('');
  const [revision, refresh] = useState(0);
  const [puter, setPuter] = useState('Sem consulta');
  const [orUsage, setOrUsage] = useState('Sem consulta');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState(false);
  function edit(next: GatewayPrefs, message = '') {
    setPrefs(next);
    setNotice(message);
    setSaveError(false);
  }
  function save() {
    if (busy || !dirty) return;
    try {
      const next = { ...prefs, favorites: readPrefs().favorites };
      writePrefs(next);
      setApplied(next);
      edit(next, 'Configurações salvas neste navegador.');
    } catch {
      setNotice('Falha ao salvar. Permita o armazenamento no navegador e tente novamente.');
      setSaveError(true);
    }
  }
  function leave() {
    if (!dirty || window.confirm('Descartar alterações do gateway que ainda não foram salvas?')) close();
  }
  const [tab, setTab] = useState<'overview' | 'routes' | 'settings' | 'usage'>('overview');

  const currentRoute = destination?.route?.replace(/^orbit:/, '');
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let disposed = false;
    setLoading(true);
    async function update() {
      try {
        const r = await fetch('/api/orbit/health', {
          method: 'POST',
          headers: gatewayHeaders(),
          signal: controller.signal,
        });
        if (!r.ok) throw Error('HTTP ' + r.status);
        const next: Health = await r.json();
        if (!disposed) {
          setHealth(next);
          setFailure('');
        }
      } catch (e) {
        if (!disposed)
          setFailure(
            controller.signal.aborted
              ? 'Tempo de espera esgotado.'
              : e instanceof Error && /^HTTP [0-9]+$/.test(e.message)
                ? e.message
                : 'Verifique a conexão.',
          );
      } finally {
        clearTimeout(timer);
        if (!disposed) setLoading(false);
      }
    }
    void update();
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [revision, busy, currentRoute]);
  async function openrouterUsage() {
    try {
      const r = await fetch('/api/orbit/key-usage', {
        method: 'POST',
        headers: gatewayHeaders(),
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw Error('Falha ao consultar consumo. HTTP ' + r.status);
      const d = await r.json();
      const usd = (n: unknown) => (typeof n === 'number' ? '$' + n.toFixed(4) : 'Sem dados');
      setOrUsage(
        `Gastos de hoje · ${usd(d.usageDaily)}. Mês · ${usd(d.usageMonthly)}. Limite restante · ${usd(d.limitRemaining)}. Renovação · ${d.limitReset === 'daily' ? 'diária' : d.limitReset === 'weekly' ? 'semanal' : d.limitReset === 'monthly' ? 'mensal' : 'não definida'}. A cota gratuita é calculada à parte.`,
      );
    } catch (e) {
      setOrUsage(errorText(e));
    }
  }
  async function usage() {
    try {
      const auth = sdk().auth;
      if (!auth.isSignedIn()) throw Error('Entre no Puter para consultar o saldo.');
      const result = await auth.getMonthlyUsage?.();
      const a = result?.allowanceInfo;
      if (
        typeof a?.monthUsageAllowance !== 'number' ||
        typeof a.remaining !== 'number' ||
        !Number.isFinite(a.remaining) ||
        !Number.isFinite(a.monthUsageAllowance)
      )
        throw Error('Saldo indisponível.');
      setPuter(
        `Restam ${dollars(a.remaining)} de ${dollars(a.monthUsageAllowance)} mensais para todos os recursos da conta.`,
      );
    } catch (e) {
      setPuter(errorText(e));
    }
  }
  const totals = Object.values(health?.providers || {}).reduce(
    (t, s) => ({
      configured: t.configured + (s.configured ? 1 : 0),
      attempts: t.attempts + s.attempts,
      successes: t.successes + s.successes,
      failures: t.failures + s.failures,
    }),
    { configured: 0, attempts: 0, successes: 0, failures: 0 },
  );

  const scope = health?.scope === 'server-session' ? 'Servidor' : 'Minha sessão';
  const routeEntries = Object.entries(health?.routes || {});
  const currentProvider = destination?.provider.toLowerCase() || '';
  const providerEntries = Object.entries(health?.providers || {}).sort(
    ([a, x], [b, y]) =>
      Number(b === currentProvider) - Number(a === currentProvider) ||
      Number(!!y.configured) - Number(!!x.configured),
  );
  const reload = () => refresh((n) => n + 1);
  return (
    <Modal title="Central do gateway" close={leave} workspace>
      <div className="tool-layout gw-dashboard">
        <nav className="tool-nav" aria-label="Seções do gateway">
          <div className="tech-label">ORBIT GATEWAY</div>
          {(
            [
              ['overview', 'Visão geral', 'activity'],
              ['routes', 'Rotas e cotas', 'network'],
              ['settings', 'Configuração', 'settings'],
              ['usage', 'Uso da conta', 'layers'],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              className={tab === id ? 'selected' : ''}
              key={id}
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
          <div className="tool-nav-foot">
            {health?.scope === 'server-session' ? 'SESSÃO DO SERVIDOR' : 'MINHA SESSÃO'}
            <br />
            Orbit Gateway
          </div>
        </nav>
        <section key={tab} className="tool-content">
          <header className="tool-title">
            <div>
              <h2>
                {
                  {
                    overview: 'Visão geral',
                    routes: 'Rotas e cotas',
                    settings: 'Configuração',
                    usage: 'Uso da conta',
                  }[tab]
                }
              </h2>
            </div>

            {!failure && (
              <button className="secondary" disabled={loading} onClick={reload}>
                <Icon name="refresh" /> {loading ? 'Atualizando…' : 'Atualizar'}
              </button>
            )}
          </header>
          {failure && (
            <div className="gw-alert" role="alert">
              <CircleAlert aria-hidden size={19} />
              <div>
                <strong>Falha ao atualizar</strong>
                <div>{failure}</div>
                {health && <div>Dados anteriores · Última consulta às {clock(health.now)}.</div>}
              </div>
              <button className="secondary" disabled={loading} onClick={reload}>
                <Icon name="refresh" />
                {loading ? 'Atualizando…' : 'Tentar novamente'}
              </button>
            </div>
          )}
          {(tab === 'overview' || tab === 'routes') && (
            <RouteSummary busy={busy} requested={requested} destination={destination} />
          )}
          <p className="tool-status" role="status">
            {!failure &&
              (loading
                ? 'Consultando o gateway…'
                : health && 'Atualizado às ' + clock(health.now) + '. ')}
            {health?.dailyUsed != null && health.dailyLimit != null && (
              <>
                {' '}
                Cota do Orbit {failure ? '(último registro)' : 'hoje'} · {fmt(health.dailyUsed)} de{' '}
                {fmt(health.dailyLimit)} solicitações.{' '}
                {health.dailyLimit === 0
                  ? 'Envios pelo servidor desativados.'
                  : 'Renovação à meia-noite UTC.'}
              </>
            )}
          </p>
          {tab === 'overview' && health && (
            <>
              <div className="metric-grid">
                {[
                  [totals.configured === 1 ? 'Configurado' : 'Configurados', totals.configured],
                  [totals.attempts === 1 ? 'Tentativa' : 'Tentativas', totals.attempts],
                  ['Com êxito', totals.successes],
                  [totals.failures === 1 ? 'Falha' : 'Falhas', totals.failures],
                ].map(([label, n]) => (
                  <div className="metric-card" key={label}>
                    <span>{label}</span>
                    <strong>{n}</strong>
                    <small>{scope}</small>
                  </div>
                ))}
              </div>
              <div className="section-heading">
                <h3>Rede de provedores</h3>
                <span>{failure ? 'Dados anteriores' : scope}</span>
              </div>
              <div className="gw-provider-grid">
                {providerEntries.map(([name, s]) => {
                  const blocked = routeEntries.filter(
                    ([id, r]) => routeOwner(id) === name && r.blockedUntil > health.now,
                  );
                  return (
                    <article className="gw-tile" key={name}>
                      <div className="gw-headline">
                        <strong className="provider-name">{labels[name] || name}</strong>
                        {s.configured && (
                          <span className="gw-caption">
                            <KeyRound size={14} aria-hidden /> Chave configurada
                          </span>
                        )}
                      </div>
                      <Result stats={s} now={health.now} active={busy && currentProvider === name} />
                      {blocked.map(([id, r]) => (
                        <button key={id} className="gw-limit" onClick={() => setTab('routes')}>
                          <LockKeyhole aria-hidden size={15} /> {id} · Bloqueio até{' '}
                          {clock(r.blockedUntil)}
                        </button>
                      ))}
                      <div className="gw-counts">
                        <span>
                          {fmt(s.attempts)} {s.attempts === 1 ? 'tentativa' : 'tentativas'}
                        </span>
                        <span>{fmt(s.successes)} com êxito</span>
                        <span>
                          {fmt(s.failures)} {s.failures === 1 ? 'falha' : 'falhas'}
                        </span>
                        {s.canceled > 0 && (
                          <span>
                            {fmt(s.canceled)} {s.canceled === 1 ? 'cancelada' : 'canceladas'}
                          </span>
                        )}
                      </div>
                      <details>
                        <summary>Duração e consumo</summary>
                        <small>Duração média · {s.averageMs == null ? '—' : s.averageMs + ' ms'}</small>
                        <small>Entrada estimada · {fmt(s.estimatedInputTokens)} tokens</small>
                        <small>
                          Tokens informados ·{' '}
                          {s.usageReports
                            ? fmt(s.reportedInputTokens) +
                              ' de entrada e ' +
                              fmt(s.reportedOutputTokens) +
                              ' de saída (' +
                              fmt(s.usageReports) +
                              ' registros)'
                            : 'Sem dados'}
                        </small>
                        {s.sessionLimit != null && s.sessionLimit > 0 && (
                          <small>Limite da sessão · {fmt(s.sessionLimit)}</small>
                        )}
                      </details>
                    </article>
                  );
                })}
              </div>
              <p>
                Os contadores da sessão são zerados ao reiniciar o servidor. O uso diário é preservado.
              </p>
            </>
          )}
          {tab === 'routes' && health && (
            <>
              <h3>{failure ? 'Registro anterior das rotas' : 'Rotas e limites dos provedores'}</h3>
              {routeEntries.length === 0 && (
                <p>Nenhuma solicitação registrada nas rotas do servidor nesta sessão.</p>
              )}
              {routeEntries.map(([id, s]) => {
                const provider = routeOwner(id);
                return (
                  <div className="gw-route" key={id}>
                    <div className="gw-headline">
                      <strong>
                        {labels[provider] || provider} · {routeName(id)}
                      </strong>
                      <Result
                        stats={s}
                        now={health.now}
                        active={busy && id === currentRoute}
                        providerBlock={health.providers[provider]?.blockedUntil}
                      />
                    </div>
                    <code>{id}</code>
                    {s.quota && (
                      <small>
                        Solicitações restantes · {fmt(s.quota.remainingRequests)} /{' '}
                        {fmt(s.quota.limitRequests)} · Tokens restantes · {fmt(s.quota.remainingTokens)}{' '}
                        / {fmt(s.quota.limitTokens)} · Renovação · {s.quota.resetRequests ?? 'Sem dados'}{' '}
                        / {s.quota.resetTokens ?? 'Sem dados'} · Registro às {clock(s.quota.observedAt)}
                      </small>
                    )}
                  </div>
                );
              })}
              <button
                className="secondary"
                onClick={() =>
                  download(
                    'orbit-gateway-metrics.json',
                    JSON.stringify(health, null, 2),
                    'application/json',
                  )
                }
              >
                Exportar métricas da sessão
              </button>
            </>
          )}
          {tab === 'settings' && (
            <>
              <div className="gw-settings">
                <section className="gw-panel" aria-labelledby="gw-providers-title">
                  <header>
                    <h3 id="gw-providers-title">Provedores</h3>
                    <span>
                      {selected.length} de {providers.length} ativos
                    </span>
                  </header>
                  <p>
                    Escolha quais o Orbit pode usar. A ativação não configura chaves nem testa a conexão.
                  </p>
                  {(['groq', 'gemini', 'openrouter', 'puter'] as const).map((name) => (
                    <ProviderSwitch
                      key={name}
                      name={name}
                      health={health}
                      prefs={prefs}
                      disabled={busy}
                      update={edit}
                    />
                  ))}
                </section>
                <section className="gw-panel gw-cloud" aria-labelledby="gw-cloud-title">
                  <header>
                    <h3 id="gw-cloud-title">
                      <Cloud size={18} aria-hidden />
                      Cloudflare Workers AI
                    </h3>
                    <span>Opcional</span>
                  </header>
                  <ProviderSwitch
                    name="cloudflare"
                    health={health}
                    prefs={prefs}
                    disabled={busy}
                    update={edit}
                  />
                  <p>
                    Requer conta e token no servidor, com o plano Workers Free confirmado pelo
                    administrador.
                  </p>
                </section>
                <section className="gw-panel gw-context" aria-labelledby="gw-context-title">
                  <header>
                    <h3 id="gw-context-title">
                      <TextQuote size={18} aria-hidden />
                      Contexto
                    </h3>
                  </header>
                  <label htmlFor="gw-context">Orçamento por envio</label>
                  <select
                    id="gw-context"
                    className="field"
                    aria-describedby="gw-context-description"
                    disabled={busy}
                    value={prefs.contextBudget}
                    onChange={(e) => edit({ ...prefs, contextBudget: Number(e.target.value) })}
                  >
                    {[0, 8000, 12000, 18000, 24000, 48000].map((n) => (
                      <option key={n} value={n}>
                        {contextLabel(n)}
                      </option>
                    ))}
                  </select>
                  <p id="gw-context-description">
                    {prefs.contextBudget
                      ? 'O limite é aproximado. O Orbit prioriza as instruções e mensagens recentes, sem apagar o histórico.'
                      : 'O Orbit envia todo o histórico disponível. O modelo e o servidor podem limitar o tamanho da solicitação.'}
                  </p>
                </section>
              </div>
              <div className="gw-config-actions">
                <div className="gw-config-feedback" role="status">
                  {busy ? (
                    'Aguarde a resposta para editar.'
                  ) : (
                    <span className={saveError ? 'gw-save-error' : ''}>
                      {notice ||
                        (dirty ? 'Alterações por salvar' : 'Preferências desta conta neste navegador')}
                    </span>
                  )}
                  {selected.length === 0 ? (
                    <span className="gw-save-error">Os envios ficarão desativados.</span>
                  ) : selected.length === 1 && selected[0] === 'puter' ? (
                    <span>Só o Puter estará ativo. Escolha um modelo dele para enviar.</span>
                  ) : null}
                </div>
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const defaults = { ...defaultPrefs(), favorites: prefs.favorites };
                    const changes =
                      applied.contextBudget !== defaults.contextBudget ||
                      providers.some((p) => enabled(defaults, p) !== enabled(applied, p));
                    edit(
                      defaults,
                      changes ? 'Padrões restaurados. Salve para aplicar.' : 'Padrões já aplicados.',
                    );
                  }}
                >
                  <RotateCcw size={16} aria-hidden />
                  Restaurar padrões
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={save}
                  disabled={busy}
                  aria-disabled={!dirty || busy}
                >
                  <Check size={16} aria-hidden />
                  Salvar configurações
                </button>
              </div>
            </>
          )}
          {tab === 'usage' && (
            <section className="tool-section">
              {health?.dailyProviders && <DailyUsage health={health} />}
              {health?.canViewKeyUsage === true && (
                <>
                  <h3>Uso da chave do OpenRouter</h3>
                  <p>{orUsage}</p>
                  <button className="secondary" onClick={() => void openrouterUsage()}>
                    Consultar uso do OpenRouter
                  </button>
                </>
              )}
              <h3>Cota mensal do Puter</h3>
              <p>
                Nesta aba · {puterHealth().attempts} tentativas · {puterHealth().failures} falhas ·{' '}
                {puterHealth().blockedUntil > Date.now() ? 'Bloqueio temporário' : 'Sem bloqueio'}
              </p>
              <p>{puter}</p>
              <button className="secondary" onClick={() => void usage()}>
                Consultar cota do Puter
              </button>
              <p>
                O Puter tem uma cota própria para toda a conta. Os dados de consumo podem levar algum
                tempo para atualizar.
              </p>
            </section>
          )}
          <footer className="tool-note">
            Cada provedor tem cotas próprias, separadas das do Orbit. Mesmo nos modos gratuitos, o uso
            pode gerar cobranças conforme o plano.
          </footer>
        </section>
      </div>
    </Modal>
  );
}
