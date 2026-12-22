import { parseState } from '../src/core/storage.ts';
import { readJson, reply, HttpError } from './http.mjs';

const MAX_BYTES = 12 * 1024 * 1024;
export function createWorkspace(db, current) {
  const read = db.prepare('SELECT state, revision FROM workspaces WHERE user_id=?');
  const version = db.prepare('SELECT revision FROM workspaces WHERE user_id=?');
  const insert = db.prepare(
    'INSERT INTO workspaces(user_id,state,revision) VALUES(?,?,1) ON CONFLICT(user_id) DO NOTHING',
  );
  const update = db.prepare(
    'UPDATE workspaces SET state=?, revision=revision+1 WHERE user_id=? AND revision=?',
  );
  const uploading = new Map();
  let active = 0;
  return async (req, res, id, path) => {
    if (path === '/api/workspace/revision')
      return reply(res, 200, { revision: version.get(id)?.revision ?? 0 });
    if (req.method === 'GET') {
      const row = read.get(id);
      return reply(
        res,
        200,
        row ? { revision: row.revision, state: JSON.parse(row.state) } : { revision: 0, state: null },
      );
    }
    const count = uploading.get(id) ?? 0;
    if (count >= 2 || active >= 8)
      throw new HttpError(429, 'Muitos envios simultâneos. Tente novamente em instantes.');
    active++;
    uploading.set(id, count + 1);
    try {
      // The limit covers the canonical state. Reserve space for its JSON envelope.
      const input = await readJson(req, MAX_BYTES + 1024);
      if (current(req)?.id !== id) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.');
      const { revision } = input;
      let state;
      try {
        if (!Number.isSafeInteger(revision) || revision < 0) throw new Error();
        state = JSON.stringify(parseState(input.state));
      } catch {
        throw new HttpError(400, 'Confira o formato e a versão do histórico.');
      }
      if (Buffer.byteLength(state) > MAX_BYTES)
        throw new HttpError(
          413,
          'O histórico excede 12 MiB. Exporte um backup e remova conversas antigas.',
        );
      const result = revision === 0 ? insert.run(id, state) : update.run(state, id, revision);
      if (!result.changes) {
        // An interrupted connection may hide a successful write. Acknowledge an
        // identical replay only at the exact next revision, never advance twice.
        const saved = read.get(id);
        if (saved?.revision !== revision + 1 || saved.state !== state)
          throw new HttpError(
            409,
            'Outra aba ou dispositivo salvou mudanças. Baixe a cópia local antes de carregar a versão do servidor.',
            'WORKSPACE_CONFLICT',
          );
      }
      reply(res, 200, { revision: revision + 1 });
    } finally {
      active--;
      const n = uploading.get(id) - 1;
      if (n) uploading.set(id, n);
      else uploading.delete(id);
    }
  };
}
