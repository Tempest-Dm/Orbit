import type { State, Chat, Message, Status } from './types';
export const KEY = 'orbit-chat-v1';
export const fresh = (): State => ({ chats: [], active: null, model: '', theme: 'dark', system: '' });
const statuses = new Set(['pending', 'complete', 'error', 'stopped']);
const obj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export function parseState(input: unknown): State {
  if (!obj(input) || !Array.isArray(input.chats)) throw new Error('Backup do Orbit inválido.');
  const ids = new Set<string>();
  const chats: Chat[] = input.chats.map((c: unknown) => {
    if (
      !obj(c) ||
      typeof c.id !== 'string' ||
      !c.id ||
      ids.has(c.id) ||
      typeof c.title !== 'string' ||
      !Array.isArray(c.messages)
    )
      throw new Error('Conversa inválida no backup.');
    ids.add(c.id);
    const messages: Message[] = c.messages.map((m: unknown) => {
      if (!obj(m) || (m.role !== 'assistant' && m.role !== 'user') || typeof m.content !== 'string')
        throw new Error('Mensagem inválida no backup.');
      const status =
        typeof m.status === 'string' && statuses.has(m.status) ? (m.status as Status) : undefined;
      return {
        role: m.role,
        content: m.content,
        model: typeof m.model === 'string' ? m.model : undefined,
        status: status === 'pending' ? 'stopped' : status,
        error: typeof m.error === 'string' ? m.error : undefined,
      };
    });
    return {
      id: c.id,
      title: c.title,
      messages,
      updated: typeof c.updated === 'number' && Number.isFinite(c.updated) ? c.updated : 0,
    };
  });
  return {
    chats,
    active: typeof input.active === 'string' && ids.has(input.active) ? input.active : null,
    model: typeof input.model === 'string' ? input.model : '',
    theme: input.theme === 'light' ? 'light' : 'dark',
    system: typeof input.system === 'string' ? input.system : '',
  };
}
export function loadState(): State {
  const raw = localStorage.getItem(KEY);
  return raw ? parseState(JSON.parse(raw)) : fresh();
}
export function saveState(state: State) {
  localStorage.setItem(KEY, JSON.stringify(state));
}
export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function exportChat(c: Chat) {
  download(
    `orbit-${c.id}.md`,
    '# ' +
      c.title +
      '\n\n' +
      c.messages
        .map(
          (m) =>
            '## ' +
            (m.role === 'user' ? 'Você' : 'Orbit' + (m.model ? ' (' + m.model + ')' : '')) +
            '\n\n' +
            m.content +
            (m.status && m.status !== 'complete' ? '\n\n[' + m.status + ']' : ''),
        )
        .join('\n\n'),
    'text/markdown;charset=utf-8',
  );
}
