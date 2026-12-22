import type { State } from './types';
export type User = {
  role?: 'owner' | 'admin' | 'user';
  id: string;
  name: string;
  email: string;
  avatar: string;
};
export type Workspace = { revision: number; state: State | null };
let account = '';
export function bindUser(id: string) {
  account = id;
}
export const localKey = (key: string) => (account ? key + ':' + account : key);
export function gatewayHeaders() {
  return { 'Content-Type': 'application/json', 'X-Orbit-User': account, 'X-Orbit-Local': '1' };
}
export class RequestError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export async function api<T = void>(route: string, payload?: unknown): Promise<T> {
  const body = JSON.stringify(payload);
  let response: Response;
  try {
    response = await fetch('/api/' + route, {
      method: payload === undefined ? 'GET' : route === 'workspace' ? 'PUT' : 'POST',
      headers: gatewayHeaders(),
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new RequestError('Sem conexão com o Orbit. Verifique sua rede e tente novamente.', 0);
  }
  const data = await response.json().catch(() => null);
  // A lost response can follow a committed write. Synchronization must retry
  // with the same revision and payload until the acknowledgement is complete.
  if (response.ok && !data) throw new RequestError('Resposta incompleta. Confira a conexão.', 0);
  if (!response.ok) {
    if (response.status === 401 && route !== 'auth/login')
      window.dispatchEvent(new Event('orbit-expired'));
    throw new RequestError(
      data?.error || 'Não foi possível concluir o pedido.',
      response.status,
      data?.code,
    );
  }
  return data as T;
}
export const accountChannel = () =>
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('orbit-login')
    : null;
export function changedAccount() {
  const channel = accountChannel();
  channel?.postMessage('changed');
  channel?.close();
}
