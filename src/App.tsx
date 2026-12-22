import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useCallback,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useOrbit } from './hooks/useOrbit';
import { compactModel, describeDestination } from './core/destination';
import { defaults, modelName } from './core/models';
import { download, exportChat } from './core/storage';
import { Sidebar } from './components/Sidebar';
import { Conversation } from './components/Conversation';
import { ModelsDialog, SettingsDialog } from './components/Dialogs';
import { Icon, Modal } from './components/Common';
import type { Model } from './core/types';
import { ComparePanel } from './components/ComparePanel';
import { GatewayPanel } from './components/GatewayPanel';
import {
  readAppearance,
  writeAppearance,
  applyAppearance,
  type Appearance,
  themes,
} from './core/appearance';
import { AppearanceStudio } from './components/AppearanceStudio';
import { Boot } from './components/Nexus';
import { NetworkDialog } from './components/NetworkDialog';
import { SystemPanel } from './components/SystemPanel';
import { Planet } from './components/Planet';
import { Profile } from './components/Profile';
import { NexusScene } from './components/Nexus';
import { localKey, type User, type Workspace } from './core/session';
import {
  PanelLeftOpen,
  ArrowUp,
  Square,
  ChevronDown,
  Lightbulb,
  PenLine,
  CodeXml,
  BookOpen,
  Sun,
  Moon,
  Command,
  Activity,
  Download,
  Layers,
  Columns2,
  SquarePen,
  CloudCheck,
  FolderOpen,
  ShieldCheck,
  RefreshCw,
  TriangleAlert,
  UserRound,
  Palette,
  Network,
  Orbit,
  Settings2,
  Search,
  type LucideIcon,
} from 'lucide-react';

const FilesPanel = lazy(() => import('./components/FilesPanel'));
const AdminCenter = lazy(() => import('./components/AdminCenter'));
const ideas = [
  {
    title: 'Criar ideias',
    icon: Lightbulb,
    text: 'Me ajude a pensar em cinco ideias criativas para um projeto. Comece perguntando qual é meu objetivo.',
  },
  {
    title: 'Escrever',
    icon: PenLine,
    text: 'Me ajude a escrever um texto claro e envolvente. Pergunte sobre o tema, o público e o tom desejado.',
  },
  {
    title: 'Programar',
    icon: CodeXml,
    text: 'Quero criar um projeto de programação. Me pergunte sobre a ideia e a linguagem antes de sugerir o código.',
  },
  {
    title: 'Estudar',
    icon: BookOpen,
    text: 'Quero aprender um assunto novo. Pergunte qual é o tema, explique com exemplos e teste meu conhecimento.',
  },
];
export type Dialog =
  | 'models'
  | 'settings'
  | 'gateway'
  | 'compare'
  | 'appearance'
  | 'network'
  | 'universe'
  | 'commands'
  | 'files'
  | 'admin'
  | 'profile';
export default function App({
  user,
  onUser,
  initial,
}: {
  user: User;
  onUser: (user: User) => void;
  initial: Workspace;
}) {
  const [catalog, setCatalog] = useState<Model[]>(defaults);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [mobileSide, setMobileSide] = useState(false);
  const [prompt, setPrompt] = useState('');
  const o = useOrbit(initial, !!prompt || !!dialog);
  const canAdmin = user.role === 'owner' || user.role === 'admin';
  const input = useRef<HTMLTextAreaElement>(null);
  const [a, setA] = useState(() => readAppearance(o.state.theme === 'light'));
  // A docked desktop panel is a preference. A small-screen dialog opens only on demand.
  const [floating, setFloating] = useState(() => matchMedia('(max-width:1180px)').matches);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const panelOpen = floating ? drawerOpen : a.panel;
  function setPanel(visible: boolean) {
    if (floating) setDrawerOpen(visible);
    else change({ ...a, panel: visible });
  }
  useEffect(() => {
    const query = matchMedia('(max-width:1180px)');
    function sync() {
      setFloating(query.matches);
      setDrawerOpen(false);
    }
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  const [boot, setBoot] = useState(() => {
    if (a.boot === 'instant') return false;
    try {
      return !sessionStorage.getItem(localKey('orbit-boot-shown-v2'));
    } catch {
      return true;
    }
  });
  const selection = modelName(o.state.model, catalog);
  const destination = describeDestination(o.delivery, catalog);
  const [command, setCommand] = useState('');
  const change = (next: Appearance) => {
    setA(next);
    try {
      writeAppearance(next);
    } catch {
      o.toast('Não foi possível salvar as preferências.');
    }
  };
  useEffect(() => {
    applyAppearance(a);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', a.customColors ? a.customBg : themes[a.theme][0]);
  }, [a]);
  useEffect(() => {
    const desktop = matchMedia('(min-width:761px)');
    const closeDrawer = () => {
      if (desktop.matches) setMobileSide(false);
    };
    desktop.addEventListener('change', closeDrawer);
    return () => desktop.removeEventListener('change', closeDrawer);
  }, []);
  useEffect(() => {
    if (mobileSide)
      document.querySelector<HTMLButtonElement>('.sidebar.open button')?.focus({ preventScroll: true });
  }, [mobileSide]);
  const finishBoot = () => {
    setBoot(false);
    try {
      sessionStorage.setItem(localKey('orbit-boot-shown-v2'), '1');
    } catch {}
  };
  const open = (d: Dialog) => {
    setMobileSide(false);
    setDrawerOpen(false);
    if (d === 'commands') setCommand('');
    setDialog(d);
  };
  const select = (id: string | null) => {
    o.select(id);
    setMobileSide(false);
    setPrompt('');
    requestAnimationFrame(() => input.current?.focus());
  };
  useEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 180) + 'px';
    }
  }, [prompt]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (boot || dialog || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && mobileSide) {
        setMobileSide(false);
        requestAnimationFrame(() =>
          document.querySelector<HTMLButtonElement>('.topbar .mobile-only')?.focus(),
        );
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        o.select(null);
        setPrompt('');
        setMobileSide(false);
        requestAnimationFrame(() => input.current?.focus());
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setMobileSide(false);
        setDialog('commands');
        setCommand('');
      }
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [dialog, o.select, boot, mobileSide]);
  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        o.toast('Texto copiado.');
      } catch {
        o.toast('Selecione o texto e copie manualmente.');
      }
    },
    [o.toast],
  );
  function send() {
    if (o.busy) {
      o.stop();
      return;
    }
    const text = prompt.trim();
    if (!text) return;
    setPrompt('');
    o.send(text);
  }
  const resize = (e: ReactPointerEvent<HTMLDivElement>, key: 'sideWidth' | 'panelWidth') => {
    if (e.button !== 0) return;
    const start = e.clientX,
      base = a[key],
      target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (event: PointerEvent) => {
      const next = Math.max(
        key === 'sideWidth' ? 200 : 230,
        Math.min(
          key === 'sideWidth' ? 360 : 400,
          base + (event.clientX - start) * (key === 'sideWidth' ? 1 : -1),
        ),
      );
      document.documentElement.style.setProperty(
        key === 'sideWidth' ? '--side-width' : '--panel-width',
        next + 'px',
      );
      target.dataset.value = String(next);
    };
    const finish = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', finish);
      target.removeEventListener('pointercancel', finish);
      target.removeEventListener('lostpointercapture', finish);
      const next = Number(target.dataset.value);
      if (Number.isFinite(next) && next > 0) change({ ...a, [key]: next });
      delete target.dataset.value;
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', finish);
    target.addEventListener('pointercancel', finish);
    target.addEventListener('lostpointercapture', finish);
  };
  const resizeKey = (e: ReactKeyboardEvent<HTMLDivElement>, key: 'sideWidth' | 'panelWidth') => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    change({
      ...a,
      [key]: Math.max(
        key === 'sideWidth' ? 200 : 230,
        Math.min(
          key === 'sideWidth' ? 360 : 400,
          a[key] + (e.key === 'ArrowRight' ? 10 : -10) * (key === 'sideWidth' ? 1 : -1),
        ),
      ),
    });
  };
  const handle = (key: 'sideWidth' | 'panelWidth') => (
    <div
      className={'resize-handle ' + key}
      role="separator"
      tabIndex={0}
      aria-label={key === 'sideWidth' ? 'Redimensionar menu' : 'Redimensionar painel'}
      aria-orientation="vertical"
      aria-valuemin={key === 'sideWidth' ? 200 : 230}
      aria-valuemax={key === 'sideWidth' ? 360 : 400}
      aria-valuenow={a[key]}
      onPointerDown={(e) => resize(e, key)}
      onKeyDown={(e) => resizeKey(e, key)}
    />
  );
  const commands: [string, LucideIcon, () => void][] = [
    ['Nova conversa', SquarePen, () => select(null)],
    ['Meu perfil', UserRound, () => open('profile')],
    ['Meus arquivos', FolderOpen, () => open('files')],
    ['Modelos', Layers, () => open('models')],
    ['Gateway', Activity, () => open('gateway')],
    [
      'Comparar modelos',
      Columns2,
      () => {
        if (!o.busy) open('compare');
      },
    ],
    ['Aparência', Palette, () => open('appearance')],
    ['Preferências', Settings2, () => open('settings')],
    ['Rede 3D', Network, () => open('network')],
    ['Universo de modelos', Orbit, () => open('universe')],
    ['Alternar painel do sistema', Activity, () => setPanel(!panelOpen)],
    [
      'Alternar menu',
      PanelLeftOpen,
      () =>
        matchMedia('(max-width:760px)').matches
          ? setMobileSide(true)
          : change({ ...a, sidebar: !a.sidebar }),
    ],
  ];
  if (canAdmin) commands.push(['Orbit Admin Center', ShieldCheck, () => open('admin')]);
  const query = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  const matchingCommands = commands.filter(([title]) => query(title).includes(query(command)));
  const toggleTheme = () => {
    const t = a.theme === 'light' ? 'nexus' : 'light';
    change({ ...a, theme: t, accent: themes[t][6], customColors: false });
    if ((o.state.theme === 'light') !== (t === 'light')) o.theme();
  };
  const collapse = () => {
    if (matchMedia('(max-width:760px)').matches) {
      setMobileSide(false);
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>('.topbar .mobile-only')?.focus(),
      );
    } else change({ ...a, sidebar: false });
  };
  const name = (a.name.trim() || user.name).split(/\s+/)[0];

  const backgroundChat =
    o.generatingId && o.generatingId !== o.active?.id
      ? o.state.chats.find((chat) => chat.id === o.generatingId)
      : undefined;
  const sendLabel = backgroundChat
    ? 'Parar resposta em ' + backgroundChat.title
    : o.busy
      ? 'Parar resposta'
      : 'Enviar mensagem';
  const composer = (
    <div className="composer-wrap">
      {backgroundChat && (
        <div className="background-reply" role="status">
          <span title={backgroundChat.title}>
            Gerando em <strong>{backgroundChat.title}</strong>
          </span>
          {!prompt && (
            <button type="button" onClick={() => select(backgroundChat.id)}>
              Ver conversa
            </button>
          )}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={input}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          aria-label="Mensagem"
          placeholder="Pergunte qualquer coisa ao Orbit…"
          rows={2}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!o.busy) send();
            }
          }}
        />
        <div className="compose-bottom">
          <div className="composer-tools">
            <button
              type="button"
              title="Escolher modelo"
              aria-label={`Escolher modelo, atual: ${selection}`}
              onClick={() => open('models')}
            >
              <Layers />
              <span className="model-full">{selection}</span>
              <span className="model-short">{compactModel(selection)}</span>
              <ChevronDown />
            </button>
            <button type="button" disabled={o.busy} onClick={() => open('compare')}>
              <Columns2 />
              Comparar
            </button>
          </div>
          <button
            type="submit"
            className="send"
            disabled={!o.busy && !prompt.trim()}
            aria-label={sendLabel}
            title={sendLabel}
          >
            {o.busy ? <Square fill="currentColor" /> : <ArrowUp />}
          </button>
        </div>
      </form>
    </div>
  );
  return (
    <>
      <div
        className={'orbit-shell ' + (!a.sidebar ? 'side-hidden' : '')}
        inert={boot ? true : undefined}
      >
        <Sidebar
          user={user}
          state={o.state}
          opened={mobileSide}
          select={select}
          remove={o.remove}
          busy={o.busy}
          open={open}
          rename={o.rename}
          collapse={collapse}
        />
        {a.sidebar && handle('sideWidth')}
        <div className={'overlay' + (mobileSide ? ' open' : '')} onClick={() => setMobileSide(false)} />
        <main className="main" inert={mobileSide || undefined}>
          <header className="topbar">
            <div className="top-left">
              <button
                className="icon-btn mobile-only"
                aria-label="Abrir menu"
                onClick={() => setMobileSide(true)}
              >
                <Icon name="menu" />
              </button>
              {!a.sidebar && (
                <button
                  className="icon-btn desktop-toggle"
                  aria-label="Abrir menu"
                  onClick={() => change({ ...a, sidebar: true })}
                >
                  <PanelLeftOpen />
                </button>
              )}
              <span className="chat-title" title={o.active?.title}>
                {o.active?.title || 'Nova conversa'}
              </span>
              <button
                type="button"
                className="saved sync-check"
                title={o.status.message}
                aria-label={o.status.message + ' Verificar sincronização'}
                onClick={() => void o.flush()}
                disabled={o.saving || o.conflict || o.status.phase === 'checking'}
              >
                {o.syncError ? (
                  <TriangleAlert />
                ) : o.saving || o.status.phase === 'checking' ? (
                  <RefreshCw className="spin" />
                ) : o.status.phase === 'deferred' ? (
                  <RefreshCw />
                ) : (
                  <CloudCheck />
                )}
              </button>
            </div>
            <div className="top-right">
              {o.active && (
                <>
                  <button
                    className="icon-btn mobile-only"
                    title="Nova conversa"
                    aria-label="Nova conversa"
                    onClick={() => select(null)}
                  >
                    <SquarePen />
                  </button>
                  <button
                    className="icon-btn"
                    title="Exportar conversa"
                    aria-label="Exportar conversa"
                    onClick={() => o.active && exportChat(o.active)}
                  >
                    <Download />
                  </button>
                </>
              )}
              <button
                className="icon-btn command"
                aria-label="Comandos"
                title="Comandos"
                onClick={() => open('commands')}
              >
                <Command />
              </button>
              <button
                className="icon-btn"
                title="Alternar tema"
                aria-label="Alternar tema"
                onClick={toggleTheme}
              >
                {a.theme === 'light' ? <Moon /> : <Sun />}
              </button>
              <button
                className="icon-btn"
                title="Painel do sistema"
                aria-label="Painel do sistema"
                aria-pressed={panelOpen}
                onClick={() => setPanel(!panelOpen)}
              >
                <Activity />
              </button>
            </div>
          </header>
          {o.syncError && (
            <div className="sync-alert" role="alert">
              {o.syncError}
              <button
                className="secondary"
                onClick={() =>
                  download('orbit-copia-local.json', JSON.stringify(o.state), 'application/json')
                }
              >
                Baixar cópia local
              </button>
              {o.conflict && (
                <button
                  className="secondary"
                  disabled={o.busy || o.status.phase === 'resolving'}
                  onClick={() => {
                    if (
                      confirm(
                        'Carregar a versão do servidor? As alterações não salvas nesta aba serão descartadas. Salve uma cópia antes de continuar.',
                      )
                    )
                      void o.resolveConflict();
                  }}
                >
                  Carregar do servidor
                </button>
              )}
              {!o.conflict && (
                <button className="secondary" onClick={() => void o.flush()}>
                  Tentar novamente
                </button>
              )}
            </div>
          )}
          {o.active ? (
            <>
              <Conversation
                user={user}
                chat={o.active}
                busy={o.busy}
                catalog={catalog}
                copy={copy}
                retry={o.retry}
                branch={o.branch}
              />
              {composer}
            </>
          ) : (
            <section className="start-space">
              <div className="start-inner">
                {a.homeScene && !dialog && !boot ? <NexusScene a={a} busy={o.busy} /> : <Planet />}
                <h1>
                  Olá, <em>{name}</em>
                </h1>
                <p>O que vamos explorar hoje?</p>
                {composer}
                <div className="ideas">
                  {ideas.map(({ title, icon: Symbol, text }) => (
                    <button
                      key={title}
                      onClick={() => {
                        setPrompt(text);
                        input.current?.focus();
                      }}
                    >
                      <Symbol />
                      {title}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}
          <footer className="chat-footer">
            A IA pode errar. Confira informações importantes.{' '}
            <button onClick={() => open('settings')}>Dados e privacidade</button>
          </footer>
        </main>
        {panelOpen && (
          <>
            {!floating && handle('panelWidth')}
            <SystemPanel
              floating={floating}
              model={selection}
              destination={destination}
              busy={o.busy}
              close={() => setPanel(false)}
              network={() => open('network')}
              gateway={() => open('gateway')}
            />
          </>
        )}
      </div>
      <Suspense
        fallback={
          <div className="toast" role="status">
            Carregando painel…
          </div>
        }
      >
        {dialog === 'files' && <FilesPanel close={() => setDialog(null)} />}
        {dialog === 'admin' && canAdmin && <AdminCenter user={user} close={() => setDialog(null)} />}
      </Suspense>
      {dialog === 'profile' && (
        <Profile
          user={user}
          onUser={onUser}
          close={() => setDialog(null)}
          unsaved={o.dirty()}
          busy={o.busy || o.saving}
          puter={o.signedIn}
          connect={() => void o.auth()}
        />
      )}
      {dialog === 'models' && (
        <ModelsDialog
          model={o.state.model}
          catalog={catalog}
          setCatalog={setCatalog}
          choose={(id) => {
            o.choose(id);
            setDialog(null);
            o.toast('Modelo escolhido · ' + modelName(id, catalog));
          }}
          close={() => setDialog(null)}
        />
      )}
      {dialog === 'settings' && (
        <SettingsDialog
          state={o.state}
          busy={o.busy}
          close={() => setDialog(null)}
          save={o.system}
          clear={o.clear}
          restore={o.restore}
          toast={o.toast}
        />
      )}
      {dialog === 'gateway' && (
        <GatewayPanel
          close={() => setDialog(null)}
          busy={o.busy}
          requested={selection}
          destination={destination}
        />
      )}{' '}
      {dialog === 'compare' && (
        <ComparePanel catalog={catalog} system={o.state.system} close={() => setDialog(null)} />
      )}{' '}
      {dialog === 'appearance' && (
        <AppearanceStudio
          value={a}
          change={change}
          close={() => setDialog(null)}
          replay={() => {
            setDialog(null);
            setBoot(true);
          }}
        />
      )}
      {(dialog === 'network' || dialog === 'universe') && (
        <NetworkDialog a={a} catalog={catalog} kind={dialog} close={() => setDialog(null)} />
      )}
      {dialog === 'commands' && (
        <Modal title="Comandos" close={() => setDialog(null)}>
          <div className="command-search">
            <Search aria-hidden="true" />
            <input
              autoFocus
              type="search"
              className="field"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Buscar comando…"
              aria-label="Buscar comando"
            />
          </div>
          <div className="model-list command-list">
            {matchingCommands.length === 0 && (
              <div className="command-empty" role="status">
                <strong>Nenhum comando encontrado</strong>
                <p>Experimente outro termo ou veja todos os comandos.</p>
                <button
                  className="secondary"
                  onClick={(event) => {
                    setCommand('');
                    event.currentTarget.closest('dialog')?.querySelector('input')?.focus();
                  }}
                >
                  Limpar busca
                </button>
              </div>
            )}
            {matchingCommands.map(([name, Glyph, fn]) => (
              <button
                key={name}
                disabled={name === 'Comparar modelos' && o.busy}
                className="model-item"
                onClick={() => {
                  setDialog(null);
                  fn();
                }}
              >
                <Glyph aria-hidden="true" />
                {name}
              </button>
            ))}
          </div>
          <p className="command-hints">
            <kbd>Ctrl + Shift + P</kbd> Comandos <kbd>Ctrl + K</kbd> Nova conversa
          </p>
        </Modal>
      )}
      {boot && <Boot a={a} close={finishBoot} />}{' '}
      {o.notice && (
        <div className="toast" role="status">
          {o.notice}
        </div>
      )}
    </>
  );
}
