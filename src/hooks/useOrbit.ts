import { useState, useRef, useEffect, useCallback } from 'react';
import type { State, Chat, Message } from '../core/types';
import { branchChat } from '../core/conversation';
import { fresh, parseState } from '../core/storage';
import { contextFor, errorText, sdk, loadPuter } from '../core/puter';
import { streamGateway, resetPuterHealth } from '../core/gateway';
import { readPrefs, optimizeContext } from '../core/advanced';
type Run = { chatId: string; index: number; controller: AbortController };
import { useSync } from './useSync';
import type { Workspace } from '../core/session';
import { signInTheme } from '../core/signInTheme';
import { SMART } from '../core/advanced';
export function useOrbit(initial: Workspace, editing = false) {
  const [state, setState] = useState<State>(() =>
    initial.state ? parseState(initial.state) : { ...fresh(), model: SMART, theme: signInTheme() },
  );
  const ref = useRef(state);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  // Track the attempted destination independently from the selected chat.
  const [delivery, setDelivery] = useState<{
    requested: string;
    target?: string;
    status: 'Aguardando rota' | 'Em andamento' | 'Concluído' | 'Falha' | 'Interrompido';
  }>();
  const running = useRef<Run | null>(null);
  const sync = useSync(
    initial.revision,
    () => !running.current && !editing && !document.querySelector('dialog[open], .edit-message'),
    (newState) => {
      const next = newState ? parseState(newState) : { ...fresh(), model: SMART, theme: signInTheme() };
      // Keep the current conversation open when someone else navigates on another device.
      const active = ref.current.active;
      if (active && next.chats.some((c) => c.id === active)) next.active = active;
      ref.current = next;
      setState(next);
    },
  );
  const [signedIn, setSignedIn] = useState(false);
  const authLock = useRef(false);
  const toast = useCallback((s: string) => {
    setNotice(s);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 5000);
  }, []);
  const commit = useCallback(
    (fn: (s: State) => State, persist = true) => {
      const next = fn(ref.current);
      ref.current = next;
      setState(next);
      if (persist) sync.persist(next);
    },
    [sync.persist],
  );
  const refreshAuth = useCallback(() => {
    try {
      setSignedIn(sdk().auth.isSignedIn());
    } catch {
      setSignedIn(false);
    }
  }, []);
  useEffect(() => {
    refreshAuth();
    window.addEventListener('load', refreshAuth);
    return () => {
      running.current?.controller.abort();
      window.removeEventListener('load', refreshAuth);
      clearTimeout(timer.current);
    };
  }, [refreshAuth]);
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);
  const auth = async () => {
    if (authLock.current || running.current) return;
    authLock.current = true;
    try {
      await loadPuter();
      const p = sdk();
      if (p.auth.isSignedIn()) {
        if (confirm('Desconectar do Puter neste navegador?')) {
          await p.auth.signOut();
          resetPuterHealth();
        }
      } else {
        await p.auth.signIn();
        resetPuterHealth();
      }
      refreshAuth();
    } catch (e) {
      toast(errorText(e));
    } finally {
      authLock.current = false;
    }
  };
  const patchMessage = (run: Run, fn: (m: Message) => Message, persist = false) =>
    commit(
      (s) => ({
        ...s,
        chats: s.chats.map((c) =>
          c.id === run.chatId
            ? {
                ...c,
                updated: Date.now(),
                messages: c.messages.map((m, i) => (i === run.index ? fn(m) : m)),
              }
            : c,
        ),
      }),
      persist,
    );
  async function generate(chat: Chat) {
    if (running.current) return;
    const model = ref.current.model;
    const prefs = readPrefs();
    const optimized = optimizeContext(contextFor(chat, ref.current.system), prefs.contextBudget);
    const context = optimized.messages;
    if (optimized.omitted)
      toast(
        `${optimized.omitted} mensagens antigas foram omitidas para economizar tokens. Seu histórico foi mantido.`,
      );
    const run = { chatId: chat.id, index: chat.messages.length, controller: new AbortController() };
    running.current = run;
    setDelivery({ requested: model, status: 'Aguardando rota' });
    setGeneratingId(chat.id);
    commit((s) => ({
      ...s,
      chats: s.chats.map((c) =>
        c.id === chat.id
          ? {
              ...c,
              messages: [...c.messages, { role: 'assistant', content: '', model, status: 'pending' }],
            }
          : c,
      ),
    }));
    let text = '';
    let pending: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      clearTimeout(pending);
      pending = undefined;
      patchMessage(run, (m) => ({ ...m, content: text }));
    };
    try {
      await streamGateway(
        context,
        model,
        run.controller.signal,
        (chunk) => {
          text += chunk;
          if (pending === undefined) pending = setTimeout(flush, 80);
        },
        (actual) => {
          setDelivery({ requested: model, target: actual, status: 'Em andamento' });
          patchMessage(run, (m) => ({ ...m, model: actual }));
        },
        prefs,
      );
      flush();
      if (run.controller.signal.aborted) patchMessage(run, (m) => ({ ...m, status: 'stopped' }), true);
      else if (!text.trim()) throw new Error('Resposta vazia. Tente outro modelo.');
      else patchMessage(run, (m) => ({ ...m, status: 'complete' }), true);
      setDelivery(
        (d) => d && { ...d, status: run.controller.signal.aborted ? 'Interrompido' : 'Concluído' },
      );
    } catch (e) {
      setDelivery(
        (d) => d && { ...d, status: run.controller.signal.aborted ? 'Interrompido' : 'Falha' },
      );
      flush();
      patchMessage(
        run,
        (m) => ({
          ...m,
          status: run.controller.signal.aborted ? 'stopped' : 'error',
          error: run.controller.signal.aborted ? undefined : errorText(e),
        }),
        true,
      );
    } finally {
      running.current = null;
      setGeneratingId(null);
      refreshAuth();
    }
  }
  function send(text: string) {
    if (running.current || !text.trim()) return;
    const s = ref.current;
    const existing = s.chats.find((c) => c.id === s.active);
    const chat: Chat = existing
      ? {
          ...existing,
          messages: [...existing.messages, { role: 'user', content: text }],
          updated: Date.now(),
        }
      : {
          id:
            globalThis.crypto?.randomUUID?.() ||
            Date.now().toString(36) + Math.random().toString(36).slice(2),
          title: text.replace(/\s+/g, ' ').slice(0, 58),
          messages: [{ role: 'user', content: text }],
          updated: Date.now(),
        };
    commit((old) => ({
      ...old,
      active: chat.id,
      chats: [chat, ...old.chats.filter((c) => c.id !== chat.id)],
    }));
    void generate(chat);
  }
  function retry(chat: Chat) {
    if (running.current || chat.messages.at(-1)?.role !== 'assistant') return;
    const next = { ...chat, messages: chat.messages.slice(0, -1) };
    commit((s) => ({ ...s, chats: s.chats.map((c) => (c.id === chat.id ? next : c)) }));
    void generate(next);
  }
  function branch(chat: Chat, index: number, edit?: string) {
    if (running.current) return;
    const id =
      globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
    const next = branchChat(chat, index, id, Date.now(), edit);
    if (!next) return;
    commit((s) => ({ ...s, active: next.id, chats: [next, ...s.chats] }));
    if (edit !== undefined) void generate(next);
    else toast('Cópia criada. A conversa original foi mantida.');
  }
  function remove(id: string) {
    if (!confirm('Excluir esta conversa?')) return;
    if (running.current?.chatId === id) running.current.controller.abort();
    commit((s) => ({
      ...s,
      active: s.active === id ? null : s.active,
      chats: s.chats.filter((c) => c.id !== id),
    }));
  }
  function clear() {
    if (running.current || !confirm('Excluir todas as conversas da sua conta? Esta ação é permanente.'))
      return;
    setDelivery(undefined);
    commit((s) => ({ ...s, chats: [], active: null }));
  }
  return {
    ...sync,
    state,
    rename: (id: string, title: string) =>
      commit((s) => ({ ...s, chats: s.chats.map((c) => (c.id === id ? { ...c, title } : c)) })),
    active: state.chats.find((c) => c.id === state.active),
    busy: generatingId !== null,
    generatingId,
    delivery,
    notice,
    toast,
    signedIn,
    auth,
    send,
    retry,
    branch,
    remove,
    clear,
    stop: () => running.current?.controller.abort(),
    select: (id: string | null) => commit((s) => ({ ...s, active: id })),
    choose: (model: string) => commit((s) => ({ ...s, model })),
    theme: () => commit((s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' })),
    system: (system: string) => commit((s) => ({ ...s, system })),
    restore: (s: State) => {
      if (!running.current) {
        setDelivery(undefined);
        commit(() => s);
      }
    },
  };
}
