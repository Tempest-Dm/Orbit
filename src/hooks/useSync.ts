import { useCallback, useEffect, useRef, useState } from 'react';
import { api, localKey, type Workspace } from '../core/session';
import { createSync, saved } from '../core/sync';
import type { State } from '../core/types';

export function useSync(
  initialRevision: number,
  canApply: () => boolean,
  accept: (s: State | null) => void,
) {
  const [status, update] = useState(saved);
  const channel = useRef<BroadcastChannel | null>(null);
  const actions = useRef({ canApply, accept });
  actions.current = { canApply, accept };
  const timer = useRef<number | undefined>(undefined);
  const [sync] = useState(() =>
    createSync(initialRevision, {
      version: async () => (await api<{ revision: number }>('workspace/revision')).revision,
      fetchState: () => api<Workspace>('workspace'),
      write: async (state, revision) =>
        (await api<{ revision: number }>('workspace', { state, revision })).revision,
      status: (s) => {
        if (s.phase === 'saved' || s.phase === 'conflict' || s.phase === 'error')
          clearTimeout(timer.current);
        update(s);
      },
      canApply: () => actions.current.canApply(),
      accept: (s) => actions.current.accept(s),
      notify: (revision) => {
        try {
          channel.current?.postMessage(revision);
        } catch {}
      },
      retryIn: (ms) => {
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void sync.check(true), ms);
      },
    }),
  );
  const refresh = useCallback(() => sync.check(true), [sync]);
  useEffect(() => {
    sync.start();
    function pending(e: BeforeUnloadEvent) {
      if (sync.dirty() && !document.documentElement.hasAttribute('data-expired')) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    const pull = () => {
      if (!document.hidden && navigator.onLine) void sync.check();
    };
    const online = () => void refresh();
    const poll = window.setInterval(pull, 20000);
    if (typeof BroadcastChannel !== 'undefined') {
      const bus = new BroadcastChannel(localKey('orbit-revisions'));
      channel.current = bus;
      bus.onmessage = pull;
    }
    window.addEventListener('online', online);
    window.addEventListener('focus', pull);
    document.addEventListener('visibilitychange', pull);
    window.addEventListener('beforeunload', pending);
    return () => {
      sync.stop();
      clearTimeout(timer.current);
      clearInterval(poll);
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('online', online);
      window.removeEventListener('focus', pull);
      document.removeEventListener('visibilitychange', pull);
      window.removeEventListener('beforeunload', pending);
    };
  }, [sync, refresh]);
  useEffect(() => {
    if (status.phase === 'deferred' && canApply()) void sync.check();
  }, [status, canApply, sync]);
  return {
    status,
    dirty: sync.dirty,
    saving: status.phase === 'saving',
    syncError: ['conflict', 'resolving', 'error', 'offline'].includes(status.phase)
      ? status.message
      : '',
    conflict: status.phase === 'conflict' || status.phase === 'resolving',
    resolveConflict: sync.resolveConflict,
    persist: sync.persist,
    flush: refresh,
  };
}
