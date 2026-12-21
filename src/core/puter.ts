import type { ContextMessage, StreamPart, Chat } from './types';
interface SDK {
  ai: {
    chat(
      context: ContextMessage[],
      options: { stream: true; signal: AbortSignal; model?: string },
    ): Promise<AsyncIterable<StreamPart>>;
    listModels(): Promise<unknown>;
  };
  auth: {
    isSignedIn(): boolean;
    signIn(): Promise<unknown>;
    getMonthlyUsage?(): Promise<{
      allowanceInfo?: { monthUsageAllowance?: number; remaining?: number };
    }>;
    signOut(): void | Promise<unknown>;
  };
}
declare global {
  interface Window {
    puter?: SDK;
  }
}
export function sdk(): SDK {
  if (!window.puter?.ai) throw new Error('Conecte o Puter em Meu perfil ou selecione outro modelo.');
  return window.puter;
}
export function errorText(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    const x = e as { message?: unknown; msg?: unknown; error?: { message?: unknown }; code?: unknown };
    for (const v of [x.message, x.msg, x.error?.message, x.code]) if (typeof v === 'string') return v;
  }
  return 'Verifique a conexão e sua conta Puter.';
}
export function contextFor(c: Chat, system: string): ContextMessage[] {
  const context: ContextMessage[] = c.messages
    .filter(
      (m) =>
        m.content &&
        (m.role === 'user' || !m.status || m.status === 'complete' || m.status === 'stopped'),
    )
    .map(({ role, content }) => ({ role, content }));
  if (system.trim()) context.unshift({ role: 'system', content: system.trim() });
  return context;
}
export async function streamChat(
  context: ContextMessage[],
  model: string,
  signal: AbortSignal,
  onText: (text: string) => void,
) {
  await loadPuter();
  const options: { stream: true; signal: AbortSignal; model?: string } = { stream: true, signal };
  if (model) options.model = model;
  const stream = await sdk().ai.chat(context, options);
  for await (const part of stream) {
    if (signal.aborted) break;
    if (part.type === 'error') throw new Error(part.message || 'Provider error');
    if (part.type === 'text' && typeof part.text === 'string') onText(part.text);
  }
}

// Load the optional third-party SDK only after sign-in and explicit selection.
let loading: Promise<void> | undefined;
export function loadPuter() {
  if (window.puter?.ai) return Promise.resolve();
  return (loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error('Não foi possível carregar o Puter. Verifique sua conexão.'));
    };
    document.head.append(script);
  }));
}
