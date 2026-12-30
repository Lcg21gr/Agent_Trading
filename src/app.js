import {createHash, timingSafeEqual} from 'node:crypto';
import http from 'node:http';
import {ApiError, requireValue} from './errors.js';
import {messageBody, readJson} from './validation.js';

const digest = text => createHash('sha256').update(text).digest();

function sendOnce(service) {
  // Solo se conservan hashes y resultados. El primer envío reserva la clave
  // antes de esperar la respuesta, también frente a peticiones simultáneas.
  const attempts = new Map();
  return (body, key, signal) => {
    if (key === undefined) return service.send(body, signal);
    requireValue(/^[A-Za-z0-9._:-]{8,128}$/.test(key), 'INVALID_IDEMPOTENCY_KEY');
    const now = Date.now();
    for (const [id, entry] of attempts) {
      if (entry.expires <= now) attempts.delete(id);
    }
    const fingerprint = digest(JSON.stringify(body));
    const previous = attempts.get(key);
    if (previous) {
      requireValue(previous.fingerprint.equals(fingerprint), 'IDEMPOTENCY_CONFLICT', 409);
      return previous.result;
    }
    const result = service.send(body, signal).catch(error => {
      if (error.code !== 'SEND_UNCERTAIN') attempts.delete(key);
      throw error;
    });
    attempts.set(key, {fingerprint, result, expires: now + 600000});
    return result;
  };
}

export function createServer({apiKey, keyHashes, service}) {
  let expected;
  let pairing;
  if (keyHashes !== undefined) {
    if (!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(keyHashes)) throw new Error('INVALID_KEY_HASHES');
    [expected, pairing] = keyHashes.split('.').map(value => Buffer.from(value, 'hex'));
    if (timingSafeEqual(expected, pairing)) throw new Error('DUPLICATE_KEYS');
  } else if (typeof apiKey === 'string' && /^[A-Za-z0-9._~-]{32,128}$/.test(apiKey)) {
    expected = digest(apiKey);
  } else {
    throw new Error('INVALID_API_KEY_CONFIG');
  }
  const send = sendOnce(service);
  const requests = [];

  const server = http.createServer(async (req, res) => {
    function reply(status, response) {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(JSON.stringify(response));
    }
    try {
      const isPairing = req.method === 'GET' && req.url === '/v1/qr';
      const requiredKey = isPairing ? pairing : expected;
      requireValue(requiredKey && req.headersDistinct['x-api-key']?.length === 1
        && timingSafeEqual(digest(req.headers['x-api-key']), requiredKey), 'UNAUTHORIZED', 401);

      const now = Date.now();
      while (requests.length && now - requests[0] >= 60000) requests.shift();
      if (requests.length >= 30) {
        res.setHeader('Retry-After', Math.ceil((60000 - now + requests[0]) / 1000));
        throw new ApiError('RATE_LIMITED', 429);
      }
      requests.push(now);

      if (isPairing) {
        const image = await service.pairingImage();
        if (res.destroyed) return;
        res.writeHead(200, {
          'Content-Type': 'image/png', 'Cache-Control': 'private, no-store, max-age=0',
          'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff',
          'X-Robots-Tag': 'noindex, noarchive', 'Vary': 'X-API-Key'
        });
        return res.end(image);
      }
      if (req.method === 'GET' && req.url === '/v1/status') return reply(200, {status: service.status});
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      if (req.method === 'GET' && req.url === '/v1/groups') return reply(200, await service.groups(controller.signal));
      if (req.method === 'POST' && req.url === '/v1/messages') {
        const body = messageBody(await readJson(req));
        if (req.aborted || res.destroyed) return;
        return reply(202, await send(body, req.headers['idempotency-key'], controller.signal));
      }
      throw new ApiError('NOT_FOUND', 404);
    } catch (error) {
      req.resume();
      if (error instanceof ApiError) return reply(error.status, {error: error.code});
      reply(500, {error: 'INTERNAL_ERROR'});
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  // Hasta 15 s de recuperación y 30 s para cada fase (consulta y envío).
  server.timeout = 90000;
  server.keepAliveTimeout = 5000;
  return server;
}
