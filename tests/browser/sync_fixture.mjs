// Servidor descartável de sincronização. Não abre o banco nem usa chaves da instalação.
import { accessSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApi } from '../../server/api.mjs';

const dist = resolve(process.env.ORBIT_TEST_DIST || resolve(import.meta.dirname, '../../dist'));
accessSync(resolve(dist, 'index.html'));
const types = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
const db = new DatabaseSync(':memory:');
const server = createServer(async (req, res) => {
  if (await api(req, res)) return;
  const path = new URL(req.url, origin).pathname;
  const file = path === '/' ? 'index.html' : path.slice(1);
  const type = types[extname(file)];
  if (req.method !== 'GET' || !type || !/^(assets\/)?[\w-]+\.[\w-]+$/.test(file))
    return res.writeHead(404).end();
  try {
    const body = readFileSync(resolve(dist, file));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});

const port = Number(process.env.ORBIT_SYNC_TEST_PORT ?? 5717);
await new Promise((done) => server.listen(port, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const api = createApi({
  db,
  dev: true,
  env: { ORBIT_PUBLIC_URL: origin, ORBIT_GROQ_KEY: 'simulacao' },
  sendMail: async (mail) => console.log(JSON.stringify(mail)),
  fetcher: async (url, options) => {
    if (url !== 'https://api.groq.com/openai/v1/chat/completions') throw Error('Destino inesperado');
    const prompt = JSON.parse(options.body).messages.at(-1).content;
    const part = JSON.stringify({ choices: [{ delta: { content: 'Resposta sobre ' + prompt } }] });
    return new Response('data: ' + part + '\n\ndata: [DONE]\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  },
});
console.log(JSON.stringify({ origin }));
