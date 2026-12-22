import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NexusLogo } from './Nexus';
import { Icon } from './Common';
import { Markdown } from './Markdown';
import type { Chat, Message, Model } from '../core/types';
import { modelName } from '../core/models';
import { Portrait } from './Profile';
import type { User } from '../core/session';

type Edit = { index: number; draft: string };
type ConversationProps = {
  chat: Chat;
  user: User;
  busy: boolean;
  catalog: Model[];
  branch: (c: Chat, i: number, edit?: string) => void;
  copy: (s: string) => void;
  retry: (c: Chat) => void;
};

export function Conversation({ chat, user, busy, catalog, copy, retry, branch }: ConversationProps) {
  const [editing, setEditing] = useState<Edit | null>(null);
  // useOrbit replaces the chat on each chunk and returns new action handlers.
  // Keep row callbacks stable, but always target the latest committed chat.
  const actions = useRef({ chat, branch, retry });
  useLayoutEffect(() => {
    actions.current = { chat, branch, retry };
  }, [chat, branch, retry]);
  const onBranch = useCallback((index: number, edit?: string) => {
    const current = actions.current;
    current.branch(current.chat, index, edit);
  }, []);
  const onRetry = useCallback(() => {
    const current = actions.current;
    current.retry(current.chat);
  }, []);

  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    setEditing(null);
    follow.current = true;
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [chat.id]);
  useEffect(() => {
    if (follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [chat.messages]);
  return (
    <div
      ref={ref}
      className="content"
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      }}
    >
      <section className="messages" aria-label="Mensagens">
        {chat.messages.map((m, i) => (
          <MessageRow
            key={i}
            m={m}
            i={i}
            user={user}
            busy={busy}
            catalog={catalog}
            copy={copy}
            branch={onBranch}
            retry={onRetry}
            last={i === chat.messages.length - 1}
            draft={editing?.index === i ? editing.draft : null}
            setEditing={setEditing}
          />
        ))}
      </section>
    </div>
  );
}

type RowProps = Pick<ConversationProps, 'user' | 'busy' | 'catalog' | 'copy'> & {
  m: Message;
  i: number;
  last: boolean;
  branch: (index: number, edit?: string) => void;
  retry: () => void;
  draft: string | null;
  setEditing: (edit: Edit | null) => void;
};

const MessageRow = memo(function MessageRow({
  m,
  i,
  last,
  user,
  busy,
  catalog,
  copy,
  branch,
  retry,
  draft,
  setEditing,
}: RowProps) {
  return (
    <article className={'message ' + m.role}>
      <div className="avatar">
        {m.role === 'assistant' ? <NexusLogo busy={m.status === 'pending'} /> : <Portrait user={user} />}
      </div>
      <div className="message-main">
        <div className="message-label">
          {m.role === 'assistant' ? 'Orbit' : 'Você'}
          {m.role === 'assistant' && (
            <small title="Modelo da resposta">{modelName(m.model || '', catalog)}</small>
          )}
        </div>
        <div className="bubble">
          {m.role === 'user' ? (
            draft !== null ? (
              <div className="edit-message">
                <textarea
                  className="field"
                  aria-label="Editar mensagem"
                  value={draft}
                  onChange={(e) => setEditing({ index: i, draft: e.target.value })}
                />
                <button
                  className="primary"
                  disabled={busy || !draft.trim()}
                  onClick={() => {
                    branch(i, draft);
                    setEditing(null);
                  }}
                >
                  Enviar em nova conversa
                </button>
                <button className="secondary" onClick={() => setEditing(null)}>
                  Cancelar
                </button>
              </div>
            ) : (
              <p>{m.content}</p>
            )
          ) : (
            <Markdown text={m.content} copy={copy} />
          )}
          {m.status === 'pending' && !m.content && (
            <span className="loading" aria-label="Gerando resposta" />
          )}
        </div>
        {m.status === 'pending' && <div className="state-note">Gerando…</div>}
        {m.status === 'stopped' && <div className="state-note">Resposta interrompida.</div>}
        {m.status === 'error' && <div className="state-note error">Falha na resposta. {m.error}</div>}
        {m.role === 'user' && draft === null && !busy && (
          <div className="actions">
            <button onClick={() => setEditing({ index: i, draft: m.content })}>
              <Icon name="pen" /> Editar em cópia
            </button>
            <button onClick={() => branch(i)}>
              <Icon name="network" /> Criar cópia
            </button>
          </div>
        )}
        {m.role === 'assistant' && m.status !== 'pending' && (
          <div className="actions">
            {!busy && (
              <button onClick={() => branch(i)}>
                <Icon name="network" /> Criar cópia
              </button>
            )}
            {m.content && (
              <button onClick={() => copy(m.content)}>
                <Icon name="copy" /> Copiar
              </button>
            )}
            {!busy && last && (
              <button onClick={retry}>
                <Icon name="refresh" /> Tentar novamente
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
});
