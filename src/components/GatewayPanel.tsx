import { useEffect, useState } from 'react';
import {
  Activity,
  CircleAlert,
  CircleCheck,
  Clock3,
  KeyRound,
  LockKeyhole,
  CircleMinus,
  Route,
} from 'lucide-react';
import { Icon, Modal } from './Common';
import { providers, readPrefs, writePrefs, defaultPrefs, providerOf } from '../core/advanced';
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
};
type Health = {
  dailyLimit?: number;
  dailyUsed?: number;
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
export function GatewayPanel({ close, busy, requested, destination }: Props) {
  const [prefs, setPrefs] = useState(readPrefs);
  const [health, setHealth] = useState<Health | null>(null);
  const [failure, setFailure] = useState('');
  const [revision, refresh] = useState(0);
  const [puter, setPuter] = useState('Sem consulta');
  const [orUsage, setOrUsage] = useState('Sem consulta');
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState('');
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
    <Modal title="Central do gateway" close={close} workspace>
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
                {failure ? 'Último registro' : 'Hoje'} · {fmt(health.dailyUsed)} de{' '}
                {fmt(health.dailyLimit)} solicitações. Renovação à meia-noite UTC.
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
            <section className="tool-section">
              <h3>Configurações dos provedores</h3>
              <div className="gw-provider-grid">
                {providers.map((p) => (
                  <label className="gw-tile" key={p}>
                    <strong>{labels[p]}</strong>
                    <span>
                      <input
                        type="checkbox"
                        checked={!prefs.disabled.includes(p)}
                        disabled={busy}
                        onChange={(e) =>
                          setPrefs((old) => ({
                            ...old,
                            disabled: e.target.checked
                              ? old.disabled.filter((x) => x !== p)
                              : [...old.disabled, p],
                          }))
                        }
                      />{' '}
                      Ativo no Orbit
                    </span>
                  </label>
                ))}
              </div>
              <label className="gw-check">
                <input
                  type="checkbox"
                  checked={prefs.cloudflare}
                  disabled={busy}
                  onChange={(e) => setPrefs({ ...prefs, cloudflare: e.target.checked })}
                />{' '}
                Ativar rotas da Cloudflare (requer conta Workers Free configurada no servidor)
              </label>
              <label className="setting-label" htmlFor="gw-context">
                Limite de contexto
              </label>
              <select
                id="gw-context"
                className="field"
                disabled={busy}
                value={prefs.contextBudget}
                onChange={(e) => setPrefs({ ...prefs, contextBudget: Number(e.target.value) })}
              >
                {[0, 8000, 12000, 18000, 24000, 48000].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Histórico completo' : `${n.toLocaleString('pt-BR')} caracteres`}
                  </option>
                ))}
              </select>
              <p>
                O Orbit mantém as instruções e as mensagens recentes. Mensagens mais antigas podem ficar
                de fora do envio, mas continuam no histórico. O limite em caracteres é aproximado.
              </p>
              <div className="modal-controls">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    try {
                      writePrefs(prefs);
                      setSaved('Configurações salvas.');
                    } catch {
                      setSaved('Não foi possível salvar as configurações.');
                    }
                  }}
                >
                  Salvar configurações
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => setPrefs((old) => ({ ...defaultPrefs(), favorites: old.favorites }))}
                >
                  Restaurar padrões
                </button>
              </div>
              <p role="status">{saved}</p>
            </section>
          )}
          {tab === 'usage' && (
            <section className="tool-section">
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
            Cada provedor define suas cotas. Mesmo em modos gratuitos, pode haver cobranças conforme o
            plano contratado.
          </footer>
        </section>
      </div>
    </Modal>
  );
}
