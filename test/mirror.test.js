// -----------------------------------------------------------------------------
// The API of MMM-Remote-Control: only the routes of the list, the answers read.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MirrorClient, ROUTES, checkRoute, interpret, readModuleList } from '../src/mirror.js';
import { parseAddress } from '../src/config.js';
import { FOREIGN, NO_KEY, WRONG_KEY, answer, mod } from './helpers/mirror.js';

const kindOf = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.kind;
  }
  return 'ok';
};

/** Every call of the client, with values from anywhere. */
async function requested(ids = ['module_1_clock']) {
  const lines = [];
  const client = new MirrorClient({
    address: parseAddress('mirror.lan'),
    key: '',
    monotonic: () => 0,
    request: async (_target, { method, path }) => {
      lines.push(`${method} ${path}`);
      return answer(200, { success: true, data: [] });
    },
  });
  const o = { timeout: 1 };
  const calls = [
    () => client.modules(o),
    () => client.brightness(o),
    () => client.presence(o),
    () => client.screen(o),
    ...[0, 55, 100].map((v) => () => client.setBrightness(v, o)),
    ...[true, false].flatMap((on) => [
      () => client.setPresence(on, o),
      () => client.setScreen(on, o),
      ...ids.map((id) => () => client.setVisible(id, on, o)),
    ]),
    () => client.showAlert({ title: 't', message: 'm', seconds: 1 }, o),
  ];
  const refused = [];
  for (const call of calls) await call().catch((err) => refused.push(err));
  return { lines, refused, client };
}

test('whitelist: these routes, and no other', async () => {
  const { lines, refused, client } = await requested();
  assert.equal(refused.length, 0);
  assert.deepEqual([...new Set(lines)].sort(), [
    'GET /api/brightness',
    'GET /api/brightness/0',
    'GET /api/brightness/100',
    'GET /api/brightness/55',
    'GET /api/module',
    'GET /api/module/module_1_clock/hide',
    'GET /api/module/module_1_clock/show',
    'GET /api/monitor',
    'GET /api/monitor/off',
    'GET /api/monitor/on',
    'GET /api/userpresence',
    'GET /api/userpresence/false',
    'GET /api/userpresence/true',
    'POST /api/module/alert/showalert',
  ]);
  assert.equal(Object.keys(ROUTES).length, 9, 'a new route is added to this test');
  const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(client));
  assert.equal(methods.length, 12, 'a new method is added to this test');
});

test('restart, stop, update, install, commands, configuration: refused before the network', () => {
  for (const line of [
    'GET /api/restart',
    'GET /api/reboot',
    'GET /api/shutdown',
    'GET /api/refresh',
    'GET /api/save',
    'GET /api/update',
    'GET /api/update/MMM-Remote-Control',
    'POST /api/install',
    'POST /api/config/edit',
    'GET /api/command/x',
    'POST /api/command',
    'GET /api/classes/x',
    'GET /api/monitor/toggle',
    'GET /api/monitor/on/../../restart',
    'GET /api/module/all/hide',
    'GET /api/module/module_1_clock/force',
    'GET /api/module/module_1_../../restart/show',
    'GET /api/module/module_1_x/show?y=1',
    'GET /api/brightness/101',
    'GET /api/brightness/-1',
    'GET /remote?action=RESTART',
    'DELETE /api/module',
    'POST /api/module',
  ]) {
    const [method, path] = line.split(' ');
    assert.equal(
      kindOf(() => checkRoute(method, path)),
      'route',
      line,
    );
  }
});

test('a hostile module identifier cannot reach another route', async () => {
  const { lines } = await requested(['module_1_/../../restart?', 'module_2_a b', '../restart']);
  for (const line of lines) assert.doesNotMatch(line, /\/\.\.\/|\?|\/restart/, line);
});

test('a "." or ".." segment is refused, encoded or not; a module in a folder is not', () => {
  for (const id of [
    'module_1_/../../restart',
    'module_1_a/..',
    'module_1_a/./b',
    'module_1_a\\..\\b',
    'module_1_%2e%2e/x',
    'module_1_a%2F%2e%2E',
    'module_1_a%252f%252e%252e%252fb',
  ]) {
    // `%2F` splits only once decoded: a proxy may do it.
    const hostile = id.replace(/^module_1_%2e/, 'module_1_a/%2e');
    const path = `/api/module/${encodeURIComponent(hostile)}/hide`;
    assert.equal(
      kindOf(() => checkRoute('GET', path)),
      'route',
      path,
    );
    assert.deepEqual(readModuleList({ data: [mod(1, 'a', { identifier: hostile })] }), [], id);
  }
  for (const id of [
    'module_12_folder/MyModule',
    'module_1_a..b',
    'module_1_v1.2',
    'module_1_100%',
  ]) {
    checkRoute('GET', `/api/module/${encodeURIComponent(id)}/show`);
    assert.equal(readModuleList({ data: [mod(1, 'a', { identifier: id })] }).length, 1, id);
  }
});

test('401 and 403 are a refused key only when a key was sent and said wrong', () => {
  assert.equal(
    kindOf(() => interpret(answer(401, WRONG_KEY), true)),
    'key_refused',
  );
  assert.equal(
    kindOf(() => interpret(answer(401, WRONG_KEY), false)),
    'key_needed',
  );
  assert.equal(
    kindOf(() => interpret(answer(403, NO_KEY), true)),
    'key_needed',
  );
  assert.equal(
    kindOf(() => interpret(answer(403, 'proxy'), true)),
    'http',
  );
  assert.equal(
    kindOf(() => interpret(answer(200, { success: false }), true)),
    'rejected',
  );
  assert.equal(
    kindOf(() => interpret(answer(200, { a: 1 }), true)),
    'bad_answer',
  );
  assert.equal(
    kindOf(() => interpret(answer(200, { success: true }), true)),
    'ok',
  );
});

test('the module list: only the fields used, oddities dropped', () => {
  const list = readModuleList({
    data: [
      mod(1, 'clock', { header: '<b>UTC</b>‮', hidden: 'yes' }),
      null,
      { name: 'x' },
      { name: 'x', identifier: '../restart' },
      mod(2, '​'),
      mod(3, 'alert', { position: undefined }),
    ],
  });
  assert.deepEqual(list, [
    {
      identifier: 'module_1_clock',
      name: 'clock',
      header: 'UTC',
      displayed: true,
      hidden: undefined,
      marks: undefined,
    },
    {
      identifier: 'module_3_alert',
      name: 'alert',
      header: '',
      displayed: false,
      hidden: false,
      marks: undefined,
    },
  ]);
  assert.ok(!JSON.stringify(list).includes(FOREIGN));
  assert.equal(
    kindOf(() => readModuleList({ data: {} })),
    'bad_answer',
  );
  assert.equal(
    readModuleList({ data: Array.from({ length: 900 }, (_, i) => mod(i, 'a')) }).length,
    200,
  );
});
