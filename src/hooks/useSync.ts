import { useState, useRef, useCallback, useEffect } from 'react';
import { api, RequestError } from '../core/session';
import type { State } from '../core/types';

// Keep only the latest snapshot while a write is in flight. Never overwrite a newer tab.
export function useSync(initialRevision: number) {
  const revision = useRef(initialRevision);
  const queue = useRef<State | null>(null);
  const writing = useRef(false);
  const conflict = useRef(false);
  const [syncError, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const flush = useCallback(async function flush() {
    if (writing.current || !queue.current || conflict.current) return;
    writing.current = true;
    setSaving(true);
    setError('');
    try {
      while (queue.current) {
        const state: State = queue.current;
        const result = await api<{ revision: number }>('workspace', {
          state,
          revision: revision.current,
        });
        revision.current = result.revision;
        if (state === queue.current) queue.current = null;
      }
    } catch (error) {
      conflict.current = error instanceof RequestError && error.status === 409;
      setError((error as Error).message);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }, []);
  const persist = useCallback(
    (state: State) => {
      queue.current = state;
      void flush();
    },
    [flush],
  );
  useEffect(() => {
    function pending(e: BeforeUnloadEvent) {
      if (queue.current && !document.documentElement.hasAttribute('data-expired')) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener('beforeunload', pending);
    window.addEventListener('online', flush);
    return () => {
      window.removeEventListener('beforeunload', pending);
      window.removeEventListener('online', flush);
    };
  }, [flush]);
  return { saving, syncError, persist, flush, conflict: conflict.current };
}
