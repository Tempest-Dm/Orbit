import { useEffect, useLayoutEffect, useState, useRef, type ReactNode } from 'react';
import { gatewayHeaders } from '../core/session';
import type { Destination } from '../core/destination';
import {
  X,
  RefreshCw,
  Activity,
  Network,
  CheckCircle2,
  Clock3,
  CircleAlert,
  CircleOff,
  LoaderCircle,
  StopCircle,
} from 'lucide-react';
type Stats = {
  attempts: number;
  successes: number;
  failures: number;
  averageMs: number | null;
  blockedUntil: number;
  configured?: boolean;
};
type Health = { now: number; providers: Record<string, Stats> };
export function useHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState('');
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const r = await fetch('/api/orbit/health', {
          method: 'POST',
          headers: gatewayHeaders(),
          signal: controller.signal,
        });
        if (!r.ok) throw Error('HTTP ' + r.status);
        const data = await r.json();
        if (!controller.signal.aborted) {
          setHealth(data);
          setError('');
        }
      } catch {
        if (!controller.signal.aborted) setError('Métricas indisponíveis');
      }
    }
    void load();
    const timer = setInterval(load, 15000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [seq]);
  return { health, error, refresh: () => setSeq((n) => n + 1) };
}
function PanelContainer({
  close,
  children,
  floating,
}: {
  close: () => void;
  children: ReactNode;
  floating: boolean;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = drawer.current;
    if (!floating || !d) return;
    d.showModal();
    return () => d.close();
  }, [floating]);
  if (!floating)
    return (
      <aside className="system-panel" aria-label="Painel do sistema">
        {children}
      </aside>
    );
  return (
    <dialog
      ref={drawer}
      className="system-drawer"
      aria-label="Painel do sistema"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
        const first = buttons[0],
          last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
    >
      <div className="system-panel">{children}</div>
    </dialog>
  );
}
const providerTitle: Record<string, string> = {
  openrouter: 'OpenRouter',
  groq: 'Groq',
  gemini: 'Gemini',
  cloudflare: 'Cloudflare',
  puter: 'Puter',
};
function providerState(s: Stats, now: number, running: boolean) {
  if (running) return { icon: LoaderCircle, text: 'Em andamento' };
  if (s.blockedUntil > now)
    return {
      icon: Clock3,
      text: 'Bloqueio até ' + new Date(s.blockedUntil).toLocaleTimeString('pt-BR'),
    };
  if (!s.configured) return { icon: CircleOff, text: 'Sem configuração' };
  if (s.failures && !s.successes) return { icon: CircleAlert, text: 'Falha nas tentativas' };
  if (s.failures) return { icon: CircleAlert, text: 'Resultados mistos' };
  if (s.successes) return { icon: CheckCircle2, text: 'Com sucesso' };
  return { icon: Clock3, text: s.attempts ? 'Sem resposta concluída' : 'Sem testes' };
}
export function SystemPanel({
  floating,
  model,
  destination,
  busy,
  close,
  network,
  gateway,
}: {
  model: string;
  destination?: Destination;
  busy: boolean;
  floating: boolean;
  close: () => void;
  network: () => void;
  gateway: () => void;
}) {
  const { health, error, refresh } = useHealth();
  const StateIcon = busy
    ? LoaderCircle
    : destination?.status === 'Concluído'
      ? CheckCircle2
      : destination?.status === 'Interrompido'
        ? StopCircle
        : destination?.status === 'Falha'
          ? CircleAlert
          : Clock3;
  return (
    <PanelContainer close={close} floating={floating}>
      <div className="system-head panel-title">
        <h2>Sistema</h2>
        <button className="icon-btn" onClick={close} aria-label="Ocultar painel do sistema">
          <X />
        </button>
      </div>
      <div className="sys-card panel-route" role="status">
        <small>{busy ? 'Rota ativa' : destination ? 'Último envio' : 'Próximo envio'}</small>
        <strong>{destination?.name || model}</strong>
        {destination && (
          <span>
            {destination.provider} · {destination.route}
          </span>
        )}
        <span className="sys-status">
          <StateIcon className={busy ? 'spin' : ''} />
          {destination?.status || 'Em espera'}
        </span>
        {destination &&
          model !== destination.name &&
          model !== destination.provider + ' · ' + destination.name && (
            <span>Seleção atual · {model}</span>
          )}
      </div>
      <div className="system-head">
        <h3>Gateway</h3>
        <button className="secondary" onClick={refresh}>
          <RefreshCw />
          Atualizar
        </button>
      </div>
      {error && (
        <p className="state-note error" role="alert">
          {error}
          {health ? ' · Exibindo a última consulta.' : ''}
        </p>
      )}
      {!error && !health && <p role="status">Consultando provedores…</p>}
      {health &&
        Object.entries(health.providers).map(([name, s]) => {
          const { icon: Glyph, text } = providerState(
            s,
            health.now,
            busy && destination?.provider.toLowerCase() === name.toLowerCase(),
          );
          return (
            <div className="sys-card" key={name}>
              <strong>{providerTitle[name] || name}</strong>
              <span className="sys-status">
                <Glyph />
                {text}
              </span>
              {s.attempts > 0 && (
                <span>
                  {s.successes} com êxito · {s.failures} {s.failures === 1 ? 'falha' : 'falhas'}
                  {s.averageMs !== null ? ' · ' + s.averageMs + ' ms' : ''}
                </span>
              )}
            </div>
          );
        })}
      <p className="state-note">Atualização a cada 15 segundos. O uso do Puter é medido à parte.</p>
      <button className="secondary" onClick={gateway}>
        <Activity />
        Abrir gateway
      </button>
      <button className="secondary" onClick={network}>
        <Network />
        Explorar rede
      </button>
    </PanelContainer>
  );
}
