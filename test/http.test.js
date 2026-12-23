// -----------------------------------------------------------------------------
// The transport on real sockets (127.0.0.1): the key only in its header,
// bounded answers, a deadline, no redirect followed, the certificate checked;
// then the whole client against a local server.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { parseAddress } from '../src/config.js';
import { CODES, httpRequest } from '../src/http.js';
import { MirrorClient } from '../src/mirror.js';
import { blackhole, httpServer, httpsServer, refusePort, reply } from './kit/index.mjs';
import { within } from './helpers/app.js';
import { KEY, NOT_ALLOWED, PAGE_CLOSED, WRONG_KEY, mod } from './helpers/mirror.js';

const target = (port, extra = {}) => ({ secure: false, host: '127.0.0.1', port, ...extra });
const options = (extra = {}) => ({
  method: 'GET',
  path: '/api/module',
  key: KEY,
  timeout: 3000,
  maxBytes: 64 * 1024,
  ...extra,
});
const client = (port, prefix = '', key = KEY) =>
  new MirrorClient({
    address: parseAddress(`127.0.0.1:${port}${prefix}`),
    key,
    monotonic: () => performance.now(),
  });
const opt = { timeout: 3000 };

test('a request: the key in its header, a JSON body, the answer read', async (t) => {
  const srv = await httpServer({ routes: { '/api/module': { a: 1 }, '/x': { b: 2 } } });
  t.after(() => srv.close());
  const got = await within(httpRequest(target(srv.port), options()));
  assert.deepEqual([got.status, JSON.parse(got.body)], [200, { a: 1 }]);
  assert.equal(srv.requests[0].headers.authorization, `apiKey ${KEY}`);
  assert.match(srv.requests[0].headers['user-agent'], /^gladys-magicmirror\/\d+\.\d+\.\d+ /);
  const body = Buffer.from('{"title":"é"}');
  await within(
    httpRequest(target(srv.port), options({ method: 'POST', path: '/x', body, key: '' })),
  );
  assert.deepEqual(srv.requests[1].json, { title: 'é' });
  assert.equal(srv.requests[1].headers.authorization, undefined);
});

test('a redirect is never followed: the key goes nowhere else', async (t) => {
  const other = await httpServer({ routes: { '/api/module': {} } });
  const srv = await httpServer({
    routes: { '/api/module': reply(302, '', { location: `${other.url}/api/module` }) },
  });
  t.after(() => Promise.all([srv.close(), other.close()]));
  await assert.rejects(within(client(srv.port).modules(opt)), { kind: 'redirect' });
  assert.equal(other.requests.length, 0);
});

test('failures: refused port (nothing sent), silence, drop, size, stop', async (t) => {
  const closed = await refusePort();
  await assert.rejects(within(httpRequest(target(closed), options())), {
    code: CODES.UNREACHABLE,
    notSent: true,
  });
  const hole = await blackhole();
  t.after(() => hole.close());
  await assert.rejects(within(httpRequest(target(hole.port), options({ timeout: 100 }))), {
    code: CODES.TIMEOUT,
    notSent: false,
  });
  const srv = await httpServer({ bigBody: 100_000, routes: { '/api/module': {}, '/d': 'drop' } });
  t.after(() => srv.close());
  await assert.rejects(within(httpRequest(target(srv.port), options())), { code: CODES.TOO_LARGE });
  await assert.rejects(within(httpRequest(target(srv.port), options({ path: '/d' }))), {
    code: CODES.UNREACHABLE,
    notSent: false,
  });
  const abort = new AbortController();
  const waiting = httpRequest(target(hole.port), options({ signal: abort.signal }));
  setImmediate(() => abort.abort());
  await assert.rejects(within(waiting), { code: CODES.ABORTED });
  await assert.rejects(within(httpRequest(target(hole.port), options({ signal: abort.signal }))), {
    code: CODES.ABORTED,
    notSent: true,
  });
});

test('an answer cut short is not an answer', async (t) => {
  const srv = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', () => {
      socket.end('HTTP/1.1 401 Unauthorized\r\ncontent-length: 500\r\n\r\n{"success"');
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => srv.close(resolve)));
  await assert.rejects(within(client(srv.address().port).modules(opt)), { kind: 'unreachable' });
});

test('https: the certificate is checked before the key leaves', async (t) => {
  const srv = await httpsServer({ routes: { '/api/module': {} } });
  t.after(() => srv.close());
  await assert.rejects(within(httpRequest(target(srv.port, { secure: true }), options())), {
    code: CODES.CERTIFICATE,
    notSent: true,
  });
  assert.equal(srv.requests.length, 0);
});

test('the client against a server, behind a base path', async (t) => {
  const srv = await httpServer({
    routes: {
      '/mm/api/module': { success: true, data: [mod(1, 'clock')] },
      '/mm/api/brightness/40': { success: true },
      'POST /mm/api/module/alert/showalert': { success: true },
    },
  });
  t.after(() => srv.close());
  const c = client(srv.port, '/mm');
  assert.deepEqual(
    (await within(c.modules(opt))).map((m) => m.name),
    ['clock'],
  );
  await within(c.setBrightness(40, opt));
  await within(c.showAlert({ title: 't', message: 'm', seconds: 3 }, opt));
  assert.deepEqual(srv.requests.at(-1).json, {
    title: 't',
    message: 'm',
    timer: 3000,
    titleType: 'text',
    messageType: 'text',
  });
});

test('the refusals of a real MMM-Remote-Control', async (t) => {
  let next;
  const srv = await httpServer({ routes: { '/api/module': () => next } });
  t.after(() => srv.close());
  for (const [answer, kind] of [
    [reply(401, WRONG_KEY), 'key_refused'],
    [reply(403, NOT_ALLOWED), 'not_allowed'],
    [reply(400, PAGE_CLOSED), 'page_closed'],
    [reply(404, 'Cannot GET /api/module'), 'no_remote'],
    [reply(500, 'oops'), 'http'],
    [reply(200, '<html>'), 'bad_answer'],
  ]) {
    next = answer;
    await assert.rejects(within(client(srv.port).modules(opt)), { kind });
  }
});
