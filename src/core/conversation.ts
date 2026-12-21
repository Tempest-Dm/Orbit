import type { Chat } from './types';
/** Create an independent history prefix; never modify the original chat. */
export function branchChat(
  chat: Chat,
  index: number,
  id: string,
  updated: number,
  edit?: string,
): Chat | null {
  if (!Number.isInteger(index) || index < 0 || index >= chat.messages.length || !id || id === chat.id)
    return null;
  const messages = chat.messages
    .slice(0, index + 1)
    .map((m) => ({ ...m, status: m.status === 'pending' ? ('stopped' as const) : m.status }));
  if (edit !== undefined) {
    if (messages.at(-1)?.role !== 'user' || !edit.trim()) return null;
    messages[messages.length - 1] = { role: 'user', content: edit.trim(), status: undefined };
  }
  return { id, title: (chat.title + ' · cópia').slice(0, 80), messages, updated };
}
