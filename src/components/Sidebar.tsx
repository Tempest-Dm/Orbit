import { memo, useState } from 'react';
import {
  PanelLeftClose,
  Search,
  SquarePen,
  Settings2,
  Ellipsis,
  PenLine,
  Trash2,
  PanelsTopLeft,
  ChevronDown,
  Palette,
  Activity,
  Network,
  Orbit,
  Columns2,
  FolderOpen,
  ShieldCheck,
  Layers,
  Command,
} from 'lucide-react';
import { Brand } from './Auth';
import { Portrait } from './Profile';
import type { User } from '../core/session';
import type { State } from '../core/types';
import type { Dialog } from '../App';
import { Modal } from './Common';

const recent = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const older = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' });
const HistoryDetails = memo(function HistoryDetails({
  updated,
  count,
}: {
  updated: number;
  count: number;
}) {
  const date = new Date(updated);
  const valid = updated > 0 && Number.isFinite(date.getTime());
  return (
    <small>
      {valid && (
        <time dateTime={date.toISOString()} title={date.toLocaleString('pt-BR')}>
          {(date.getFullYear() === new Date().getFullYear() ? recent : older).format(date)}
        </time>
      )}
      <span>
        {count} {count === 1 ? 'mensagem' : 'mensagens'}
      </span>
    </small>
  );
});
export function Sidebar({
  state,
  user,
  opened,
  select,
  remove,
  rename,
  open,
  collapse,
  busy,
}: {
  state: State;
  user: User;
  opened: boolean;
  select: (id: string | null) => void;
  remove: (id: string) => void;
  rename: (id: string, title: string) => void;
  open: (d: Dialog) => void;
  collapse: () => void;
  busy: boolean;
}) {
  const [query, search] = useState(''),
    [expanded, toggle] = useState(false),
    [editing, edit] = useState<string | null>(null);
  const chats = state.chats
    .filter((c) => c.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => b.updated - a.updated);
  const current = chats.find((c) => c.id === editing);
  return (
    <>
      <aside className={'sidebar' + (opened ? ' open' : '')} aria-label="Menu principal">
        <div className="side-heading">
          <Brand />
          <button
            className="icon-btn"
            title="Recolher menu"
            aria-label="Recolher menu"
            onClick={collapse}
          >
            <PanelLeftClose />
          </button>
        </div>
        <button
          className="new-chat"
          onClick={() => {
            select(null);
            search('');
          }}
        >
          <SquarePen />
          Nova conversa<kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        <div className="side-links">
          <button onClick={() => open('models')}>
            <Layers />
            Modelos
          </button>
          <button onClick={() => open('compare')} disabled={busy}>
            <Columns2 />
            Comparar modelos
          </button>
          <button onClick={() => open('files')}>
            <FolderOpen />
            Meus arquivos
          </button>
          {(user.role === 'admin' || user.role === 'owner') && (
            <button className="admin-link" onClick={() => open('admin')}>
              <ShieldCheck />
              Admin Center
            </button>
          )}
          <button aria-expanded={expanded} onClick={() => toggle(!expanded)}>
            <PanelsTopLeft />
            Ferramentas
            <ChevronDown className="end" />
          </button>
          {expanded && (
            <section>
              <button onClick={() => open('gateway')}>
                <Activity />
                Gateway
              </button>
              <button onClick={() => open('network')}>
                <Network />
                Rede 3D
              </button>
              <button onClick={() => open('universe')}>
                <Orbit />
                Universo de modelos
              </button>
              <button onClick={() => open('commands')}>
                <Command />
                Comandos
              </button>
            </section>
          )}
        </div>
        <div className="side-history">
          <h2>Histórico</h2>
          <label className="search">
            <Search />
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Buscar conversas"
              aria-label="Buscar conversas"
            />
          </label>
          <nav className="history" aria-label="Histórico de conversas">
            {chats.length ? (
              chats.map((c) => (
                <div key={c.id} className={'history-row' + (state.active === c.id ? ' active' : '')}>
                  <button
                    className="history-open"
                    title={c.title}
                    onClick={() => select(c.id)}
                    aria-current={state.active === c.id ? 'page' : undefined}
                  >
                    <span className="history-title">{c.title}</span>
                    <HistoryDetails updated={c.updated} count={c.messages.length} />
                  </button>
                  <button
                    className="row-edit"
                    onClick={() => edit(c.id)}
                    aria-label={'Opções de ' + c.title}
                  >
                    <Ellipsis />
                  </button>
                </div>
              ))
            ) : (
              <div className="history-empty">
                {query ? 'Nenhuma conversa encontrada.' : 'Suas conversas aparecerão aqui.'}
              </div>
            )}
          </nav>
        </div>
        <div className="side-links side-bottom">
          <button onClick={() => open('appearance')}>
            <Palette />
            Aparência
          </button>
          <button onClick={() => open('settings')}>
            <Settings2 />
            Preferências
          </button>
        </div>
        <button className="my-account" onClick={() => open('profile')} aria-label="Meu perfil">
          <Portrait user={user} />
          <span>
            <strong>{user.name}</strong>
            <small>Meu perfil</small>
          </span>
          <Ellipsis />
        </button>
      </aside>
      {current && (
        <Modal title="Editar conversa" close={() => edit(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get('title')).trim();
              if (name) {
                rename(current.id, name);
                edit(null);
              }
            }}
          >
            <input
              className="field"
              autoFocus
              name="title"
              aria-label="Nome da conversa"
              defaultValue={current.title}
              maxLength={120}
              required
            />
            <div className="profile-foot">
              <button
                className="secondary sign-out"
                type="button"
                onClick={() => {
                  remove(current.id);
                  edit(null);
                }}
              >
                <Trash2 />
                Excluir
              </button>
              <button className="primary">
                <PenLine />
                Salvar nome
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
