import { useVisibleViewport } from './hooks/useVisibleViewport';
import { createRoot } from 'react-dom/client';
import { useEffect, useState, lazy, Suspense } from 'react';
import { signInTheme } from './core/signInTheme';
import { LoaderCircle, RefreshCw, CloudOff } from 'lucide-react';
import { Auth, Brand } from './components/Auth';
import { accountChannel, api, bindUser, type User, type Workspace } from './core/session';
import './styles.css';
import './orbit.css';
import './auth.css';
import './history.css';
import './compare.css';
import './gateway.css';
import './tools.css';
import './polish.css';

const App = lazy(() => import('./App'));
const link = new URLSearchParams(location.hash.slice(1));
if (location.hash) history.replaceState(null, '', location.pathname);
window.addEventListener('hashchange', () => {
  const next = new URLSearchParams(location.hash.slice(1));
  if (next.has('reset') || next.has('verify')) location.reload();
});
function Loading({ failed = false }: { failed?: boolean }) {
  return (
    <div className="load-page" data-access={signInTheme()}>
      <Brand />
      {failed ? (
        <>
          <div role="alert" className="boot-failure">
            <CloudOff aria-hidden="true" />
            <p>Não foi possível carregar o Orbit.</p>
          </div>
          <button className="secondary" onClick={() => location.reload()}>
            <RefreshCw aria-hidden="true" /> Tentar novamente
          </button>
        </>
      ) : (
        <div className="opening" role="status">
          <LoaderCircle className="spin" aria-hidden="true" />
          Abrindo Orbit…
        </div>
      )}
    </div>
  );
}
function Root() {
  useVisibleViewport();
  const [user, set] = useState<User | null>(null),
    [data, loaded] = useState<Workspace | null>(null);
  const [screen, show] = useState<'loading' | 'auth' | 'app' | 'failed'>('loading');
  useEffect(() => {
    if (link.has('reset') || link.has('verify')) {
      show('auth');
      return;
    }
    let id = '';
    const channel = accountChannel();
    function logout() {
      if (document.documentElement.hasAttribute('data-expired')) return;
      id = '';
      document.documentElement.dataset.expired = 'true';
      show('loading');
      set(null);
      loaded(null);
      history.replaceState(null, '', '/#login');
      location.reload();
    }
    // A different tab changed the shared cookie. Drop the old UI even when offline.
    function accountChanged() {
      if (id) logout();
    }
    function onPageHide(event: PageTransitionEvent) {
      if (id && event.persisted) document.documentElement.dataset.expired = 'true';
    }
    function onPageShow(event: PageTransitionEvent) {
      if (id && event.persisted) location.reload();
      else void check();
    }
    async function check() {
      if (!id || document.hidden) return;
      try {
        const current = await api<{ user: User | null }>('auth/me');
        if (current.user?.id !== id) logout();
      } catch {}
    }
    async function init() {
      const { user } = await api<{ user: User | null }>('auth/me');
      if (!user) return show('auth');
      id = user.id;
      bindUser(id);
      const workspace = await api<Workspace>('workspace');
      if (!id) return;
      loaded(workspace);
      set(user);
      show('app');
    }
    const interval = setInterval(check, 60000);
    channel?.addEventListener('message', accountChanged);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('orbit-expired', logout);
    void init().catch(() => show('failed'));
    return () => {
      clearInterval(interval);
      channel?.close();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('orbit-expired', logout);
    };
  }, []);
  if (screen === 'auth') return <Auth link={link} />;
  if (screen === 'app' && user && data)
    return (
      <Suspense fallback={<Loading />}>
        <App user={user} initial={data} onUser={set} />
      </Suspense>
    );
  return <Loading failed={screen === 'failed'} />;
}
createRoot(document.getElementById('root')!).render(<Root />);
