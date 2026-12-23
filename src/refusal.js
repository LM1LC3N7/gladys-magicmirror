// -----------------------------------------------------------------------------
// A refused API key, kept in /data so that a restart does not send it again
// by itself: never the key, only two 8-bit marks of it (HMAC-SHA256 with a
// random salt and two labels). A key typed later is always tried: while the
// process runs, the refused value itself is compared (memory only); after a
// restart, a new key matches both marks once in 65 536 (then the test
// button, which always sends, lifts the refusal).
// -----------------------------------------------------------------------------

import { createHmac, randomBytes } from 'node:crypto';

const markOf = (salt, label, secret) =>
  createHmac('sha256', Buffer.from(salt, 'hex')).update(`${label}:${secret}`, 'utf8').digest()[0];

/**
 * What a refusal is about: this key on this mirror (another address: tried again).
 */
export const refusalSubject = (address, key) => `${address}\n${key}`;

/** The marks of a refused key: { salt, a, b }. */
export function refusalMark(secret, salt = randomBytes(16).toString('hex')) {
  return { salt, a: markOf(salt, 'a', secret), b: markOf(salt, 'b', secret) };
}

/** A mark read from /data, or undefined when it is not one of ours. */
export function readMark(value) {
  if (!value || typeof value !== 'object') return undefined;
  const { salt, a, b } = value;
  if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/.test(salt)) return undefined;
  if (![a, b].every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return undefined;
  return { salt, a, b };
}

export function matchesMark(mark, secret) {
  return (
    Boolean(mark) &&
    markOf(mark.salt, 'a', secret) === mark.a &&
    markOf(mark.salt, 'b', secret) === mark.b
  );
}
