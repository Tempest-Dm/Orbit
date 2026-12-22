import type { State } from './types';
import type { Workspace } from './session';

export type SyncStatus = {
  phase: 'saved' | 'saving' | 'checking' | 'deferred' | 'offline' | 'error' | 'conflict' | 'resolving';
  message: string;
};
export const saved: SyncStatus = { phase: 'saved', message: 'Histórico sincronizado' };
type Ports = {
  version: () => Promise<number>;
  fetchState: () => Promise<Workspace>;
  write: (snapshot: State, revision: number) => Promise<number>;
  status: (state: SyncStatus) => void;
  accept: (state: State | null) => void;
  canApply: () => boolean;
  notify: (revision: number) => void;
  retryIn: (delay: number) => void;
};
const conflict: SyncStatus = {
  phase: 'conflict',
  message: 'Há mudanças em outra aba ou dispositivo. Sua cópia local está preservada nesta aba.',
};

// One in-flight snapshot plus the newest pending one. Neither is persisted in
// browser storage. Version checks never overtake a local mutation.
export function createSync(initial: number, ports: Ports) {
  let revision = initial,
    epoch = 0,
    attempts = 0;
  let writing = false,
    reading = false,
    stopped = false,
    diverged = false;
  let queued: State | null = null,
    retry: State | null = null;
  function report(phase: SyncStatus['phase'], message: string) {
    ports.status({ phase, message });
  }
  function failure(error: unknown, duringWrite: boolean) {
    const status = (error as { status?: number })?.status ?? 0;
    if (status === 409) {
      diverged = true;
      ports.status(conflict);
      return;
    }
    if (!status || status >= 500 || status === 429) {
      report(
        'offline',
        duringWrite
          ? 'Alterações pendentes. O Orbit tentará salvar novamente.'
          : 'Não foi possível verificar o histórico. Nova tentativa automática.',
      );
      ports.retryIn(status === 429 ? 60000 : Math.min(30000, 1500 * 2 ** Math.min(5, attempts++)));
    } else {
      if (duringWrite) retry = null;
      report('error', error instanceof Error ? error.message : 'Falha ao sincronizar.');
    }
  }
  async function flush() {
    if (stopped || writing || diverged || !queued) return;
    writing = true;
    report('saving', 'Salvando…');
    try {
      while (queued && !stopped) {
        // Replay a possibly acknowledged write first with its original revision.
        const snapshot: State = retry ?? queued;
        retry = snapshot;
        const next = await ports.write(snapshot, revision);
        if (stopped) return;
        if (next !== revision + 1) throw new Error('Revisão inesperada.');
        revision = next;
        attempts = 0;
        retry = null;
        if (queued === snapshot) queued = null;
        ports.notify(revision);
      }
      if (!stopped) ports.status(saved);
    } catch (error) {
      if (!stopped) failure(error, true);
    } finally {
      writing = false;
    }
  }
  function persist(state: State) {
    if (stopped) return;
    epoch++;
    queued = state;
    if (!diverged && !writing) {
      report('saving', 'Salvando…');
      // Combine synchronous mutations (question + pending answer) in one write.
      queueMicrotask(flush);
    }
  }
  async function check(manual = false) {
    if (stopped || reading || writing || diverged) return;
    if (queued) {
      if (manual) await flush();
      return;
    }
    const start = epoch;
    const changed = () => stopped || epoch !== start;
    reading = true;
    if (manual) report('checking', 'Verificando histórico…');
    try {
      const latest = await ports.version();
      if (changed()) return;
      if (!Number.isSafeInteger(latest) || latest < 0) throw new Error('Revisão inválida.');
      if (latest < revision) {
        diverged = true;
        ports.status(conflict);
        return;
      }
      if (latest > revision) {
        const defer = () =>
          report('deferred', 'Atualização disponível. Conclua a edição para sincronizar.');
        if (!ports.canApply()) return defer();
        const next = await ports.fetchState();
        if (changed()) return;
        if (!ports.canApply()) return defer();
        if (!next.state || !Number.isSafeInteger(next.revision) || next.revision < latest)
          throw new Error('Histórico indisponível.');
        ports.accept(next.state);
        revision = next.revision;
      }
      attempts = 0;
      ports.status(saved);
    } catch (error) {
      if (!changed()) failure(error, false);
    } finally {
      reading = false;
    }
  }
  // Keep the local snapshot until a complete replacement has arrived. Never
  // reload the document on a flaky connection or discard an intervening edit.
  let resolving = false;
  async function resolveConflict() {
    if (stopped || !diverged || resolving) return;
    resolving = true;
    const start = epoch;
    report('resolving', 'Carregando a versão do servidor…');
    try {
      const remote = await ports.fetchState();
      if (stopped) return;
      if (epoch !== start || !ports.canApply()) {
        report('conflict', 'Há uma edição em andamento. Conclua a edição e tente novamente.');
        return;
      }
      if (
        !Number.isSafeInteger(remote.revision) ||
        remote.revision < 0 ||
        (remote.revision === 0 ? remote.state !== null : !remote.state)
      )
        throw new Error('Histórico indisponível.');
      ports.accept(remote.state);
      revision = remote.revision;
      queued = retry = null;
      attempts = 0;
      diverged = false;
      epoch++;
      ports.status(saved);
    } catch {
      if (!stopped)
        report(
          'conflict',
          'Não foi possível carregar o histórico. Sua cópia local foi mantida. Tente novamente.',
        );
    } finally {
      resolving = false;
    }
  }
  return {
    resolveConflict,
    persist,
    check,
    flush,
    dirty: () => !!queued,
    stop: () => {
      stopped = true;
      epoch++;
    },
    start: () => {
      stopped = false;
    },
  };
}
