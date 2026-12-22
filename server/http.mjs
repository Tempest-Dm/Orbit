// Only explicitly public messages cross the HTTP boundary.
export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function reply(res, status, payload) {
  if (res.destroyed || res.headersSent) return;
  const data = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(data);
}

const errorCodes = {
  400: 'INVALID_REQUEST',
  401: 'SESSION_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'TOO_LARGE',
  415: 'INVALID_MEDIA_TYPE',
  429: 'RATE_LIMIT',
  500: 'INTERNAL_ERROR',
  503: 'UNAVAILABLE',
};
export function fail(res, err) {
  if (res.headersSent) return res.destroy();
  const known = err instanceof HttpError;
  const busy = err?.errcode === 5 || err?.errcode === 6;
  const status = known ? err.status : busy ? 503 : 500;
  const error = known ? err.message : 'Não foi possível concluir a solicitação. Tente novamente.';
  reply(res, status, { error, code: (known && err.code) || errorCodes[status] || 'REQUEST_FAILED' });
}

export async function readJson(req, limitBytes = 65536) {
  function tooLarge() {
    req.resume();
    throw new HttpError(413, 'O tamanho da solicitação excede o limite permitido.');
  }
  if (Number(req.headers['content-length']) > limitBytes) tooLarge();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limitBytes) tooLarge();
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new HttpError(400, 'Envie um objeto JSON válido.');
}
