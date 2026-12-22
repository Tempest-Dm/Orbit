import { randomUUID } from 'node:crypto';
import { transaction } from './database.mjs';
import { HttpError, readJson, reply } from './http.mjs';
import { limitsFor } from './policy.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const ENCODED_BYTES = 4 * Math.ceil(MAX_BYTES / 3);
const MAX_FILES = 500;
const types = new Map([
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['pdf', 'application/pdf'],
]);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const missing = () => new HttpError(404, 'Arquivo não encontrado.');
const busy = () => new HttpError(429, 'Há transferências em andamento. Tente novamente em instantes.');
const expired = () => new HttpError(401, 'Sua sessão mudou ou expirou. Entre novamente.');

// Basic content checks only. We never render or execute a file on the server or in the client.
function matches(mime, bytes) {
  if (mime === 'image/jpeg') {
    return (
      bytes.length >= 12 &&
      bytes.readUIntBE(0, 3) === 0xffd8ff &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9
    );
  }
  if (mime === 'image/png') {
    return (
      bytes.length >= 45 &&
      bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452' &&
      bytes.readUInt32BE(16) > 0 &&
      bytes.readUInt32BE(20) > 0 &&
      bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082'
    );
  }
  if (mime === 'application/pdf') {
    return (
      /^%PDF-(1\.[0-7]|2\.0)\s/.test(bytes.toString('latin1', 0, 10)) &&
      bytes.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')
    );
  }
  try {
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) && !value.startsWith('%PDF-');
  } catch {
    return false;
  }
}

function validateUpload(input) {
  const name =
    typeof input.name === 'string' && input.name.length <= 160
      ? input.name.normalize('NFKC').trim()
      : '';
  if (
    !/^[\p{L}\p{N}_()\-][\p{L}\p{N}\p{M}_ .()\-]*\.[A-Za-z]+$/u.test(name) ||
    name.includes('..') ||
    Buffer.byteLength(name) > 180 ||
    /^(con|prn|aux|nul|com\d|lpt\d)\s*\./i.test(name)
  ) {
    throw new HttpError(
      400,
      'Use um nome curto com letras, números, espaços, pontos, hífens ou parênteses.',
    );
  }
  const mime = types.get(name.split('.').at(-1).toLowerCase());
  if (
    !mime ||
    (input.mime !== '' &&
      input.mime !== mime &&
      !(mime === 'text/markdown' && input.mime === 'text/plain'))
  ) {
    throw new HttpError(415, 'Envie TXT, MD, PNG, JPG ou PDF com a extensão correta.');
  }

  const { data } = input;
  if (typeof data !== 'string' || !data.length || data.length % 4) {
    throw new HttpError(400, 'O arquivo está vazio ou incompleto.');
  }
  if (data.length > ENCODED_BYTES) throw new HttpError(413, 'O arquivo excede 5 MiB.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_BYTES) throw new HttpError(413, 'O arquivo excede 5 MiB.');
  if (bytes.toString('base64') !== data)
    throw new HttpError(400, 'A codificação do arquivo é inválida.');
  if (!matches(mime, bytes)) throw new HttpError(415, 'O conteúdo não corresponde ao tipo de arquivo.');
  return { name, mime, bytes };
}

// Local implementation. Only opaque IDs reach the object adapter. It shares the metadata transaction.
export function sqliteObjects(db) {
  const insert = db.prepare('INSERT INTO file_contents (file_id,content) VALUES (?,?)');
  const read = db.prepare('SELECT content FROM file_contents WHERE file_id=?');
  const remove = db.prepare('DELETE FROM file_contents WHERE file_id=?');
  return {
    put: (id, bytes) => insert.run(id, bytes),
    get: (id) => read.get(id)?.content,
    remove: (id) => remove.run(id),
  };
}

// Track downloads until the response is flushed or the peer disconnects. Slow clients must
// not cause an unbounded number of whole-file buffers to accumulate in the HTTP server.
function transferSlots() {
  const counts = new Map();
  let active = 0;
  return function reserve(id) {
    const count = counts.get(id) ?? 0;
    if (active >= 6 || count >= 2) throw busy();
    active++;
    counts.set(id, count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      active--;
      const remaining = counts.get(id) - 1;
      if (remaining) counts.set(id, remaining);
      else counts.delete(id);
    };
  };
}

export function createStorage({ db, env, current, objects = sqliteObjects(db) }) {
  const reserve = transferSlots();
  const account = db.prepare(
    'SELECT id, storage_limit, daily_limit FROM users WHERE id=? AND verified=1 AND suspended=0',
  );
  const listing = db.prepare(
    'SELECT id,name,mime,size,created FROM files WHERE user_id=? ORDER BY created DESC,id DESC',
  );
  const totals = db.prepare(
    'SELECT COALESCE(SUM(size), 0) AS used, COUNT(*) AS count FROM files WHERE user_id=?',
  );
  const owned = db.prepare('SELECT id,name FROM files WHERE user_id=? AND id=?');
  const insert = db.prepare('INSERT INTO files(id,user_id,name,mime,size,created) VALUES(?,?,?,?,?,?)');
  const remove = db.prepare('DELETE FROM files WHERE id=? AND user_id=?');
  function quota(userId) {
    const row = account.get(userId);
    if (!row) throw expired();
    return { ...totals.get(userId), limit: limitsFor(row, env).storageLimit };
  }
  function list(userId) {
    return { ...quota(userId), files: listing.all(userId), maxBytes: MAX_BYTES, maxFiles: MAX_FILES };
  }
  function metadata(userId, id) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw missing();
    const file = owned.get(userId, id);
    if (!file) throw missing();
    return file;
  }
  function check(req, id) {
    if (current(req)?.id !== id) throw expired();
  }

  return async function files(req, res, user, path) {
    const userId = user.id;
    if (req.method === 'GET' && path === '/api/files') return reply(res, 200, list(userId));
    if (req.method === 'POST' && path === '/api/files/upload') {
      const release = reserve(userId);
      try {
        const input = await readJson(req, ENCODED_BYTES + 2048);
        check(req, userId);
        const { name, mime, bytes } = validateUpload(input);
        const id = randomUUID();
        transaction(db, () => {
          const { count, used, limit } = quota(userId);
          if (count >= MAX_FILES)
            throw new HttpError(
              409,
              'Limite de arquivos atingido. Exclua um arquivo antes de adicionar outro.',
            );
          if (used + bytes.length > limit)
            throw new HttpError(
              413,
              'Espaço insuficiente na sua conta. Libere espaço ou peça uma cota maior.',
              'STORAGE_QUOTA',
            );
          insert.run(id, userId, name, mime, bytes.length, Date.now());
          objects.put(id, bytes);
        });
        return reply(res, 201, { ...list(userId), added: id });
      } finally {
        release();
      }
    }
    if (req.method === 'POST' && path === '/api/files/delete') {
      const { id } = await readJson(req, 1024);
      check(req, userId);
      transaction(db, () => {
        metadata(userId, id);
        objects.remove(id);
        remove.run(id, userId);
      });
      return reply(res, 200, list(userId));
    }
    if (req.method === 'GET' && path.startsWith('/api/files/')) {
      const file = metadata(userId, path.slice('/api/files/'.length));
      const release = reserve(userId);
      try {
        const bytes = objects.get(file.id);
        if (!bytes) throw missing();
        res.once('close', release);
        res.once('finish', release);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition':
            "attachment; filename*=UTF-8''" +
            encodeURIComponent(file.name).replaceAll('(', '%28').replaceAll(')', '%29'),
          'Content-Length': bytes.byteLength,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        });
        res.end(bytes);
      } catch (error) {
        release();
        throw error;
      }
      return;
    }
    throw new HttpError(405, 'Método não permitido para arquivos.');
  };
}
