import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CirclePause,
  Clock3,
  Database,
  History,
  LayoutDashboard,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Modal } from './Common';
import { api, RequestError, type User } from '../core/session';
import '../admin22.css';

const MiB = 1024 ** 2;
const number = (n: number) => n.toLocaleString('pt-BR');
const count = (n: number, noun: string) => number(n) + ' ' + noun + (n === 1 ? '' : 's');
const bytes = (n: number) => {
  if (n < 1024) return number(n) + ' B';
  const unit = n >= 1024 * MiB ? 'GiB' : n >= MiB ? 'MiB' : 'KiB';
  const size = n / { GiB: 1024 * MiB, MiB, KiB: 1024 }[unit];
  return size.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' ' + unit;
};
const date = (ms: number) =>
  new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const roles = { owner: 'Proprietário', admin: 'Administrador', user: 'Usuário' };
const states = { active: 'Ativa', verified: 'Confirmada', pending: 'Pendente', suspended: 'Suspensa' };
const actions = {
  role: 'Alteração de papel',
  suspend: 'Suspensão',
  reactivate: 'Reativação',
  limits: 'Ajuste de cotas',
};
const views = [
  ['summary', 'Resumo', LayoutDashboard],
  ['users', 'Usuários', Users],
  ['audit', 'Auditoria', History],
] as const;
type View = (typeof views)[number][0];
type Limits = { daily: number | null; storage: number | null };
type Defaults = { dailyLimit: number; storageLimit: number };
type Summary = {
  now: number;
  counts: { total: number; active: number; pending: number; suspended: number };
  files: { count: number; bytes: number };
  defaults: Defaults;
  providers: Array<{
    provider: string;
    attempts: number;
    successes: number;
    failures: number;
    cancelled: number;
    averageMs: number | null;
  }>;
};
type Row = Limits & {
  id: string;
  name: string;
  email: string;
  role: keyof typeof roles;
  state: keyof typeof states;
  manageable: boolean;
  version: number;
  attempts: number;
  bytes: number;
};
type Event = {
  id: number;
  actor: string | null;
  actorRef: string | null;
  subject: string | null;
  subjectRef: string | null;
  created: number;
} & (
  | { action: 'limits'; details: { from: Limits; to: Limits } }
  | { action: 'role'; details: { from: 'admin' | 'user'; to: 'admin' | 'user' } }
  | { action: 'suspend' | 'reactivate' }
);
type Page<T> = { items: T[]; page: number; total: number; pageSize: number };
type People = Page<Row> & { defaults: Defaults; canGrant: boolean };
type Change =
  | ({ action: 'limits' } & Limits)
  | { action: 'role'; role: 'admin' | 'user' }
  | { action: 'suspend' | 'reactivate' };
const quotaLabel = (limits: Limits) =>
  (limits.daily === null ? 'Padrão' : number(limits.daily)) +
  ' por dia · ' +
  (limits.storage === null ? 'armazenamento padrão' : bytes(limits.storage));

function Overview({ data }: { data: Summary }) {
  const { counts, providers, files, defaults } = data;
  return (
    <>
      <div className="admin-insight">
        <ShieldCheck aria-hidden />
        <div>
          <strong>Contas e acesso</strong>
          <p>
            Ativas são as contas confirmadas, sem suspensão e com pelo menos uma sessão válida. Cada
            pessoa conta uma vez.
          </p>
        </div>
      </div>
      <div className="metric-grid">
        {(
          [
            ['Cadastradas', counts.total],
            ['Ativas', counts.active],
            ['Pendentes', counts.pending],
            ['Suspensas', counts.suspended],
          ] as const
        ).map(([label, count]) => (
          <div key={label} className="metric-card">
            <span>{label}</span>
            <strong>{number(count)}</strong>
          </div>
        ))}
      </div>
      <h3>
        <Activity aria-hidden /> Gateway de hoje
      </h3>
      <p>
        Dia UTC · Limite padrão de {number(defaults.dailyLimit)} tentativas por pessoa. Cada provedor
        também aplica suas cotas.
      </p>
      {providers.length === 0 ? (
        <p className="admin-empty">Nenhum uso por provedor registrado hoje.</p>
      ) : (
        <div className="admin-box">
          {providers.map((p) => (
            <div className="admin-provider" key={p.provider}>
              <strong>
                {{ groq: 'Groq', gemini: 'Gemini', openrouter: 'OpenRouter', cloudflare: 'Cloudflare' }[
                  p.provider
                ] || p.provider}
              </strong>
              <span>{count(p.attempts, 'envio')}</span>
              <span>{number(p.successes)} com êxito</span>
              <span>{count(p.failures, 'falha')}</span>
              <span>{count(p.cancelled, 'cancelado')}</span>
              <span>{p.averageMs == null ? 'Sem média' : number(p.averageMs) + ' ms em média'}</span>
            </div>
          ))}
        </div>
      )}
      <h3>
        <Database aria-hidden /> Armazenamento
      </h3>
      <p>
        {count(files.count, 'arquivo')} {files.count === 1 ? 'ocupa' : 'ocupam'} {bytes(files.bytes)}.
        Cada conta dispõe de {bytes(defaults.storageLimit)} por padrão.
      </p>
      <p>Somente os totais são exibidos. As conversas e os arquivos são privados.</p>
      <small>Atualizado em {date(data.now)} · Horário local</small>
    </>
  );
}

function Status({ state }: { state: Row['state'] }) {
  const Symbol = state === 'suspended' ? CirclePause : state === 'pending' ? Clock3 : CheckCircle2;
  return (
    <span className={'admin-state ' + state}>
      <Symbol aria-hidden /> {states[state]}
    </span>
  );
}

function Pagination({ data, go }: { data: Page<unknown>; go: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (pages <= 1 && !data.page) return null;
  return (
    <div className="admin-pager">
      <button className="secondary" disabled={!data.page} onClick={() => go(data.page - 1)}>
        <ArrowLeft aria-hidden /> Anterior
      </button>
      <span>
        {data.page + 1} / {pages}
      </span>
      <button className="secondary" disabled={data.page + 1 >= pages} onClick={() => go(data.page + 1)}>
        Próxima <ArrowRight aria-hidden />
      </button>
    </div>
  );
}

function Audit({ data }: { data: Page<Event> }) {
  return (
    <>
      <p>
        As ações mostram o nome atual e o início do identificador da conta. As datas seguem o horário
        local.
      </p>
      {data.total === 0 ? (
        <p className="admin-empty">Nenhuma alteração administrativa registrada.</p>
      ) : (
        <ol className="admin-box">
          {data.items.map((e) => (
            <li className="admin-event" key={e.id}>
              <div className="admin-line">
                <strong>{actions[e.action]}</strong>
                <small>
                  #{e.id} · {date(e.created)}
                </small>
              </div>
              <div>
                {e.actor ? e.actor + ' · ' + e.actorRef : 'Conta removida'} →{' '}
                {e.subject ? e.subject + ' · ' + e.subjectRef : 'Conta removida'}
              </div>
              {e.action === 'role' && (
                <small>
                  {roles[e.details.from]} → {roles[e.details.to]}
                </small>
              )}
              {e.action === 'limits' && (
                <small>
                  {quotaLabel(e.details.from)} → {quotaLabel(e.details.to)}
                </small>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function AccountEditor({
  row,
  data,
  back,
  saved,
}: {
  row: Row;
  data: People;
  back: () => void;
  saved: () => void;
}) {
  const [pending, confirm] = useState<Change | null>(null);
  const [error, fail] = useState('');
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const roleButton = useRef<HTMLButtonElement>(null);
  const accessButton = useRef<HTMLButtonElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const suspended = row.state === 'suspended';
  const promoting = row.role !== 'admin';
  function cancel() {
    const trigger =
      pending?.action === 'limits' ? saveButton : pending?.action === 'role' ? roleButton : accessButton;
    confirm(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  function showError(message: string) {
    fail(message);
    requestAnimationFrame(() => alert.current?.focus());
  }
  function saveLimits(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const daily = form.get('daily') === '' ? null : Number(form.get('daily'));
    const storage = form.get('storage') === '' ? null : Math.round(Number(form.get('storage')) * MiB);
    if (daily === row.daily && storage === row.storage) return showError('Nenhuma cota foi alterada.');
    fail('');
    confirm({ action: 'limits', daily, storage });
  }
  async function apply() {
    if (!pending || lock.current) return;
    lock.current = true;
    setSaving(true);
    fail('');
    try {
      await api('admin/update', { id: row.id, version: row.version, ...pending });
      saved();
    } catch (e) {
      showError((e as Error).message);
      confirm(null);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="admin-editor">
      <button autoFocus className="secondary" disabled={saving} onClick={back}>
        <ArrowLeft aria-hidden /> Voltar à lista
      </button>
      <div className="admin-line">
        <div>
          <h3>{row.name}</h3>
          <div>{row.email}</div>
        </div>
        <Status state={row.state} />
      </div>
      {error && (
        <p role="alert" ref={alert} tabIndex={-1}>
          {error}
        </p>
      )}
      <form onSubmit={saveLimits} hidden={!!pending}>
        <h3>Cotas individuais</h3>
        <p>
          Deixe o campo vazio para usar o limite padrão. Zero bloqueia novos envios. Reduzir o limite
          mantém os arquivos existentes.
        </p>
        <div className="admin-fields">
          <label>
            Pedidos por dia UTC
            <input
              type="number"
              className="field"
              name="daily"
              min="0"
              max="100000"
              step="1"
              defaultValue={row.daily ?? ''}
              placeholder={String(data.defaults.dailyLimit)}
            />
            <small>
              {count(row.attempts, 'usado')} · Padrão {number(data.defaults.dailyLimit)}
            </small>
          </label>
          <label>
            Armazenamento em MiB
            <input
              type="number"
              className="field"
              name="storage"
              min="0"
              max="10240"
              step="any"
              defaultValue={row.storage === null ? '' : row.storage / MiB}
              placeholder={String(data.defaults.storageLimit / MiB)}
            />
            <small>
              {bytes(row.bytes)} usados · Padrão {bytes(data.defaults.storageLimit)}
            </small>
          </label>
        </div>
        <button ref={saveButton} className="primary">
          Salvar cotas
        </button>
      </form>
      {!pending && (
        <>
          <h3>Acesso e papel</h3>
          <p>{roles[row.role]}. Alterar o papel ou suspender encerra todas as sessões dessa conta.</p>
          <div className="admin-controls">
            {data.canGrant && (!suspended || !promoting) && (
              <button
                ref={roleButton}
                className="secondary"
                onClick={() => {
                  fail('');
                  confirm({ action: 'role', role: promoting ? 'admin' : 'user' });
                }}
              >
                {promoting ? 'Tornar administrador' : 'Remover permissão administrativa'}
              </button>
            )}
            <button
              ref={accessButton}
              className={'secondary' + (suspended ? '' : ' admin-warn')}
              onClick={() => {
                fail('');
                confirm({ action: suspended ? 'reactivate' : 'suspend' });
              }}
            >
              {suspended ? 'Reativar conta' : 'Suspender conta'}
            </button>
          </div>
        </>
      )}
      {pending && (
        <section className="admin-confirm" aria-labelledby="admin-confirm-title">
          <h3 id="admin-confirm-title">{actions[pending.action]}</h3>
          <p role="status">
            {pending.action === 'limits' && (
              <>
                Novas cotas para {row.email} · {quotaLabel(pending)}.
              </>
            )}
            {pending.action === 'suspend' && (
              <>
                Suspender {row.email} encerra suas sessões, invalida links e bloqueia o acesso até a
                reativação.
              </>
            )}
            {pending.action === 'reactivate' && <>A conta de {row.email} poderá entrar novamente.</>}
            {pending.action === 'role' && (
              <>
                Você vai mudar {row.email} para {roles[pending.role]}. O acesso atual será encerrado.{' '}
                {promoting &&
                  'Administradores podem consultar o painel, suspender usuários e ajustar suas cotas.'}
              </>
            )}
          </p>
          <div className="admin-controls">
            <button autoFocus className="secondary" disabled={saving} onClick={cancel}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} onClick={apply}>
              {saving ? 'Salvando…' : 'Confirmar alteração'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

export default function AdminCenter({ user, close }: { user: User; close: () => void }) {
  const [view, setView] = useState<View>('summary');
  const [search, setSearch] = useState({ query: '', filter: 'all', page: 0 });
  const [data, setData] = useState<Summary | People | Page<Event> | null>(null);
  const [selected, setSelected] = useState<Row | null>(null);
  const [loading, busy] = useState(true);
  const [error, fail] = useState('');
  const [note, notify] = useState('');
  const [retry, refresh] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const users = view === 'users' && data && 'canGrant' in data ? data : null;
  const summary = view === 'summary' && data && 'counts' in data ? data : null;
  const audit = view === 'audit' && data && 'items' in data && !('canGrant' in data) ? data : null;
  const [query, editQuery] = useState('');
  const [filter, editFilter] = useState('all');

  useEffect(() => {
    let ignore = false;
    fail('');
    busy(true);
    setData(null);
    const body = view === 'summary' ? undefined : view === 'audit' ? { page: search.page } : search;
    api<Summary | People | Page<Event>>('admin/' + view, body)
      .then((value) => {
        if (!ignore) setData(value);
      })
      .catch((e) => {
        if (!ignore) fail(e instanceof RequestError ? e.message : 'Não foi possível abrir o painel.');
      })
      .finally(() => {
        if (!ignore) busy(false);
      });
    return () => {
      ignore = true;
    };
  }, [view, search, retry]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [selected, view, search]);
  function next(page: number) {
    notify('');
    setSearch((s) => ({ ...s, page }));
  }
  function change(v: View) {
    setView(v);
    setSelected(null);
    next(0);
    editQuery(search.query);
    editFilter(search.filter);
  }
  function reload() {
    notify('');
    setSelected(null);
    refresh((i) => i + 1);
  }
  function back() {
    reload();
    requestAnimationFrame(() => scroll.current?.focus({ preventScroll: true }));
  }
  return (
    <Modal title="Orbit Admin Center" close={close} workspace>
      <div className="tool-layout orbit-admin">
        <nav className="tool-nav" aria-label="Administração">
          {views.map(([id, title, Symbol]) => (
            <button
              key={id}
              aria-pressed={view === id}
              className={view === id ? 'selected' : ''}
              onClick={() => change(id)}
            >
              <Symbol aria-hidden />
              {title}
            </button>
          ))}
          <div className="tool-nav-foot">
            <ShieldCheck aria-hidden /> {roles[user.role ?? 'user']}
          </div>
        </nav>
        <div
          ref={scroll}
          className="tool-content"
          role="region"
          aria-label="Dados administrativos"
          tabIndex={-1}
        >
          {selected && users ? (
            <AccountEditor
              row={selected}
              data={users}
              back={back}
              saved={() => {
                back();
                notify('Alteração salva e registrada na auditoria.');
              }}
            />
          ) : (
            <>
              <header className="tool-title">
                <h2>
                  {view === 'summary' ? 'Visão geral' : view === 'users' ? 'Usuários' : 'Auditoria'}
                </h2>
                <button disabled={loading} className="secondary" onClick={reload}>
                  <RefreshCw aria-hidden /> Atualizar
                </button>
              </header>
              {view === 'users' && (
                <form
                  className="admin-search"
                  role="search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    notify('');
                    setSearch({ query: query.trim(), filter, page: 0 });
                  }}
                >
                  <label>
                    Buscar usuários
                    <input
                      type="search"
                      className="field"
                      value={query}
                      maxLength={254}
                      placeholder="Nome ou e-mail"
                      onChange={(e) => editQuery(e.target.value)}
                    />
                  </label>
                  <label>
                    Estado ou papel
                    <select
                      className="field"
                      value={filter}
                      onChange={(e) => editFilter(e.target.value)}
                    >
                      <option value="all">Todos</option>
                      <option value="active">Sessão ativa</option>
                      <option value="verified">Confirmadas</option>
                      <option value="pending">Pendentes</option>
                      <option value="suspended">Suspensas</option>
                      <option value="admins">Administradores</option>
                    </select>
                  </label>
                  <button disabled={loading} className="primary">
                    <Search aria-hidden /> Buscar
                  </button>
                </form>
              )}
              {error && <p role="alert">{error}</p>}
              {note && <p role="status">{note}</p>}
              {loading && <p role="status">Carregando dados…</p>}
              {summary && <Overview data={summary} />}
              {audit && <Audit data={audit} />}
              {users && (
                <>
                  <p role="status">
                    {number(users.total)} {users.total === 1 ? 'conta encontrada' : 'contas encontradas'}{' '}
                    · Uso diário em UTC e arquivos armazenados.
                  </p>
                  {users.total === 0 && (
                    <p className="admin-empty">Tente outro nome ou remova o filtro.</p>
                  )}
                  {users.items.length > 0 && (
                    <ul className="admin-box">
                      {users.items.map((row) => (
                        <li key={row.id} className="admin-member">
                          <div>
                            <strong>{row.name}</strong> {row.id === user.id && <small>(você)</small>}
                            <small>{row.email}</small>
                          </div>
                          <div>
                            <Status state={row.state} />
                            <small>{roles[row.role]}</small>
                          </div>
                          <div>
                            {number(row.attempts)} / {number(row.daily ?? users.defaults.dailyLimit)}{' '}
                            pedidos
                            <small>
                              {bytes(row.bytes)} / {bytes(row.storage ?? users.defaults.storageLimit)}
                            </small>
                          </div>
                          {row.manageable ? (
                            <button
                              className="secondary"
                              aria-label={'Gerenciar ' + row.email}
                              onClick={() => setSelected(row)}
                            >
                              Gerenciar <ChevronRight aria-hidden />
                            </button>
                          ) : (
                            <small>Somente leitura</small>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {(users || audit) && <Pagination data={(users ?? audit)!} go={next} />}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
