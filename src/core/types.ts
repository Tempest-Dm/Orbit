export type Role = 'user' | 'assistant';
export type Status = 'pending' | 'complete' | 'error' | 'stopped';
export interface Message {
  role: Role;
  content: string;
  model?: string;
  status?: Status;
  error?: string;
}
export interface Chat {
  id: string;
  title: string;
  messages: Message[];
  updated: number;
}
export interface State {
  chats: Chat[];
  active: string | null;
  model: string;
  theme: 'dark' | 'light';
  system: string;
}
export type ModelSource = 'orbit' | 'puter' | 'openrouter' | 'groq' | 'gemini' | 'cloudflare';
export interface Model {
  id: string;
  name: string;
  provider: string;
  source?: ModelSource;
  upstreamId?: string;
  selectable?: boolean;
  contextLength?: number;
  pricing?: 'free-listed' | 'account-dependent';
}
export interface ContextMessage {
  role: Role | 'system';
  content: string;
}
export interface StreamPart {
  type?: string;
  text?: string;
  message?: string;
}
