// Banco descartável e sessões fictícias exclusivas do teste de administração.
import { randomBytes, createHash, randomUUID } from 'node:crypto';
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
  if (req.headers.host !== new URL(origin).host) return res.writeHead(403).end();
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

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;

const unexpected = async () => {
  throw new Error('O teste administrativo não permite chamadas externas.');
};
const api = createApi({
  db,
  dev: true,
  env: { ORBIT_PUBLIC_URL: origin, ORBIT_ADMIN_EMAIL: 'paula@example.org' },
  sendMail: unexpected,
  fetcher: unexpected,
});

// As três contas abertas pelo navegador usam o mesmo formato de sessão do serviço real.
const now = Date.now(),
  day = Math.floor(now / 86400000);
const cookies = {},
  ids = {};
let count = 0;
function add(name, email, role = 'user', active = true, verified = 1, suspended = 0) {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO users(id,name,email,password_hash,created,role,verified,suspended) VALUES(?,?,?,?,?,?,?,?)',
  ).run(id, name, email + '@example.org', 'invalid', now - count++ * 1000, role, verified, suspended);
  ids[email] = id;
  if (active) {
    const token = randomBytes(32).toString('base64url');
    if (['paula', 'luisa', 'bruno'].includes(email)) cookies[email] = token;
    db.prepare(
      'INSERT INTO auth_sessions(id,user_id,hash,created,last_seen,expires) VALUES(?,?,?,?,?,?)',
    ).run(randomUUID(), id, createHash('sha256').update(token).digest('hex'), now, now, now + 3600000);
  }
}
add('Paula Torres', 'paula');
add('Luísa Moura', 'luisa');
add('Bruno Costa', 'bruno', 'admin');
add('João Barros', 'joao', 'user', false);
add('Lívia Brito', 'livia', 'user', false, 0);
add('Carla Brito', 'carla', 'user', false, 1, 1);
add('Álvaro José', 'alvaro');
add('Tiago Lima', 'tiago');
for (let i = 0; i < 16; i++) add('Participante ' + (i + 1), 'pessoa' + (i + 1), 'user', i % 3 === 1);
for (const [email, provider, attempts, successes, failures, cancelled, ms] of [
  ['luisa', 'groq', 7, 6, 1, 0, 2016],
  ['bruno', 'gemini', 4, 3, 0, 1, 3076],
  ['tiago', 'openrouter', 3, 3, 0, 0, 1536],
]) {
  db.prepare('INSERT INTO gateway_stats VALUES(?,?,?,?,?,?,?,?)').run(
    ids[email],
    day,
    provider,
    attempts,
    successes,
    failures,
    cancelled,
    ms,
  );
  db.prepare('INSERT INTO gateway_usage VALUES(?,?,?)').run(ids[email], day, attempts);
  db.prepare('INSERT INTO files VALUES(?,?,?,?,?,?)').run(
    randomUUID(),
    ids[email],
    'interno.txt',
    'text/plain',
    attempts * 32 * 1024,
    now,
  );
}

// O processo Playwright recebe as sessões apenas pelo pipe do processo local.
console.log(JSON.stringify({ origin, cookies, ids }));
