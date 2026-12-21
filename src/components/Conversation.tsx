import { useEffect, useRef, useState } from 'react';
import { NexusLogo } from './Nexus';

import { Icon } from './Common';
import { Markdown } from './Markdown';
import type { Chat, Model } from '../core/types';
import { modelName } from '../core/models';
import { Portrait } from './Profile';
import type { User } from '../core/session';
export function Conversation({
  chat,
  user,
  busy,
  catalog,
  copy,
  retry,
  branch,
}: {
  chat: Chat;
  user: User;
  busy: boolean;
  catalog: Model[];
  branch: (c: Chat, i: number, edit?: string) => void;
  copy: (s: string) => void;
  retry: (c: Chat) => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    setEditing(null);
    follow.current = true;
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [chat?.id]);
  useEffect(() => {
    if (follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [chat?.messages]);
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
          <article key={i} className={'message ' + m.role}>
            <div className="avatar">
              {m.role === 'assistant' ? (
                <NexusLogo busy={m.status === 'pending'} />
              ) : (
                <Portrait user={user} />
              )}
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
                  editing === i ? (
                    <div className="edit-message">
                      <textarea
                        className="field"
                        aria-label="Editar mensagem"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                      <button
                        className="primary"
                        disabled={busy || !draft.trim()}
                        onClick={() => {
                          branch(chat, i, draft);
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
              {m.status === 'error' && (
                <div className="state-note error">Falha na resposta. {m.error}</div>
              )}
              {m.role === 'user' && editing !== i && !busy && (
                <div className="actions">
                  <button
                    onClick={() => {
                      setEditing(i);
                      setDraft(m.content);
                    }}
                  >
                    <Icon name="pen" /> Editar em cópia
                  </button>
                  <button onClick={() => branch(chat, i)}>
                    <Icon name="network" /> Criar cópia
                  </button>
                </div>
              )}
              {m.role === 'assistant' && m.status !== 'pending' && (
                <div className="actions">
                  {!busy && (
                    <button onClick={() => branch(chat, i)}>
                      <Icon name="network" /> Criar cópia
                    </button>
                  )}
                  {m.content && (
                    <button onClick={() => copy(m.content)}>
                      <Icon name="copy" /> Copiar
                    </button>
                  )}
                  {!busy && i === chat.messages.length - 1 && (
                    <button onClick={() => retry(chat)}>
                      <Icon name="refresh" /> Tentar novamente
                    </button>
                  )}
                </div>
              )}
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
