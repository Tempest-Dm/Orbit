import type { Plugin } from 'vite';
export function gatewayPlugin(
  keys: {
    openrouter?: string;
    groq?: string;
    gemini?: string;
    cloudflare?: string;
    cloudflareAccount?: string;
    cloudflareFree?: string;
  },
  fetcher?: typeof fetch,
  limits?: Record<string, number>,
): Plugin;
