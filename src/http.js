// -----------------------------------------------------------------------------
// The only network access of the integration: one HTTP(S) request to the
// mirror. A deadline for the whole exchange, a size cap on the answer (checked
// chunk by chunk), no redirect followed (the key would leave with it), no
// connection reused (`agent: false`), the certificate of an https address
// checked by Node.
//
// `notSent`: true when the request cannot have reached the mirror (no
// connection yet: DNS, refused connection, certificate). Once connected the
// request may have left, and a failure is "sent, without confirmation".
//
// Resolves { status, body } for any status; rejects an HttpError whose message
// never holds a header, the key nor a body.
// -----------------------------------------------------------------------------

import http from 'node:http';
import https from 'node:https';
import { USER_AGENT } from './constants.js';

export const CODES = {
  CERTIFICATE: 'certificate',
  BAD_ANSWER: 'bad_answer',
  UNREACHABLE: 'unreachable',
  TIMEOUT: 'timeout',
  TOO_LARGE: 'too_large',
  ABORTED: 'aborted',
};

export class HttpError extends Error {
  constructor(code, message, { notSent = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.notSent = notSent;
  }
}

const CERT_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function transportError(err, sent) {
  const code = String(err?.code ?? '');
  const options = { notSent: !sent };
  if (CERT_CODES.has(code)) {
    return new HttpError(CODES.CERTIFICATE, `Certificate refused (${code})`, options);
  }
  if (code.startsWith('HPE_') || code === 'EPROTO' || code.startsWith('ERR_SSL')) {
    return new HttpError(CODES.BAD_ANSWER, `Not the expected protocol (${code})`, options);
  }
  return new HttpError(
    CODES.UNREACHABLE,
    /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'Connection failed',
    options,
  );
}

/**
 * @param {{ secure: boolean, host: string, port: number, ca?: string }} target
 *   the mirror (`ca`: tests only, the certificate of the local server)
 * @param {object} options
 * @param {'GET'|'POST'} options.method
 * @param {string} options.path
 * @param {string} [options.key] the API key (header only)
 * @param {Buffer} [options.body] JSON
 * @param {number} options.timeout ms for the whole exchange
 * @param {number} options.maxBytes answer size cap
 * @param {AbortSignal} [options.signal]
 */
export function httpRequest(
  { secure, host, port, ca },
  { method, path, key, body, timeout, maxBytes, signal },
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let sent = false;
    let req = null;

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) {
        req?.destroy();
        reject(error);
      } else {
        resolve(value);
      }
    };
    const onAbort = () => finish(new HttpError(CODES.ABORTED, 'Stopped', { notSent: !sent }));
    const timer = setTimeout(
      () => finish(new HttpError(CODES.TIMEOUT, 'No answer in time', { notSent: !sent })),
      Math.max(1, timeout),
    );
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const headers = { accept: 'application/json', 'user-agent': USER_AGENT };
      if (key) headers.authorization = `apiKey ${key}`;
      if (body) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(body.length);
      }
      req = (secure ? https : http).request(
        { method, host, port, path, agent: false, headers, ...(ca ? { ca } : {}) },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
              finish(new HttpError(CODES.TOO_LARGE, `Answer above ${maxBytes} bytes`));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            finish(null, { status: res.statusCode, body: Buffer.concat(chunks) }),
          );
          res.on('error', (err) => finish(transportError(err, true)));
        },
      );
      req.on('socket', (socket) =>
        socket.once(secure ? 'secureConnect' : 'connect', () => (sent = true)),
      );
      req.on('error', (err) => finish(transportError(err, sent)));
      req.end(body);
    } catch (err) {
      // request() throws synchronously on a value it refuses: a failure, never a crash.
      finish(transportError(err, false));
    }
  });
}
