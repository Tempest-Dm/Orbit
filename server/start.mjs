import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { openService } from './runtime.mjs';

const dist = resolve('dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('Execute npm run build antes de iniciar.');
const local = process.argv.includes('--local');
const localURL = 'http://127.0.0.1:5500/';
const { api, close } = openService(process.env, local);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};
const server = createServer(async (req, res) => {
  if (local && req.headers.host !== '127.0.0.1:5500') return res.writeHead(403).end('Abra ' + localURL);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (!local) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' https://js.puter.com; connect-src 'self' https://*.puter.com https://puter.com wss://*.puter.com; frame-src https://*.puter.com https://puter.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.puter.com",
  );
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (await api(req, res)) return;
    const path = req.url.split('?')[0];
    const file = path === '/' ? 'index.html' : path.slice(1);
    const type = types[extname(file)];
    if (!['GET', 'HEAD'].includes(req.method) || !type || !/^(assets\/)?[\w-]+\.[\w-]+$/.test(file))
      return res.writeHead(404).end();
    const target = join(dist, file);
    const stat = statSync(target, { throwIfNoEntry: false });
    if (!stat?.isFile()) return res.writeHead(404).end();
    if (file.startsWith('assets/')) res.setHeader('Cache-Control', 'public,max-age=31536000,immutable');
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(target)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(500).end();
  }
});
server.requestTimeout = 30000;
server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? 'Porta ocupada. Encerre a outra instância do Orbit e tente novamente.'
      : error.message,
  );
  close();
  process.exitCode = 1;
});
server.listen(
  local ? 5500 : Number(process.env.PORT || 3000),
  local ? '127.0.0.1' : process.env.HOST || '0.0.0.0',
  async () => {
    console.log('Orbit disponível em', local ? localURL : process.env.ORBIT_PUBLIC_URL);
    if (local && process.platform === 'win32' && process.argv.includes('--open')) {
      const { execFile } = await import('node:child_process');
      execFile('explorer.exe', [localURL], () => {});
    }
  },
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () =>
    server.close(() => {
      close();
      process.exit(0);
    }),
  );
