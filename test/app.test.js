// -----------------------------------------------------------------------------
// The whole integration on the SDK's fake Gladys, a fake mirror and a virtual
// clock: readings, commands, messages, refusals, restarts.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_BUDGET,
  COMMAND_PRECHECK,
  COMMAND_QUEUE,
  FAILED_INTERVAL_MAX,
  HEARTBEAT,
  MESSAGE_LIMITS,
  PAGE_COMMANDS,
  SLOW_PAGE,
  STORE_RETRY,
} from '../src/constants.js';
import { refusalMark, refusalSubject } from '../src/refusal.js';
import { createMemoryStore } from '../src/store.js';
import { settle, testClock } from './kit/index.mjs';
import { ADDRESS, drive, makeApp, within } from './helpers/app.js';
import { FOREIGN, KEY, OTHER_KEY, answer, failure, fakeMirror, mod } from './helpers/mirror.js';

const MODULES = 'GET /api/module';
const URL_OF = `http://${ADDRESS}:8080`;
const withKey = (key) => ({ address: ADDRESS, api_key: key });

function make(t, options) {
  const ctx = makeApp(options);
  t.after(() => ctx.app.stop());
  return ctx;
}
async function ready(t, options) {
  const ctx = make(t, options);
  await ctx.ready();
  return ctx;
}
/** Runs the clock in steps that let the requests of the fakes answer. */
async function run(ctx, ms, step = 500) {
  for (let left = ms; left > 0; left -= step) await ctx.clock.advance(Math.min(step, left));
  await settle(5);
}

// --- Reading -----------------------------------------------------------------

test('first reading: the device, its features and their values', async (t) => {
  const ctx = await ready(t);
  const device = ctx.discovered();
  assert.equal(device.name, 'MagicMirror');
  assert.deepEqual(
    device.features.map((f) => f.external_id.split(':').at(-1)),
    [
      'state',
      'screen',
      'brightness',
      'presence',
      'visible-clock',
      'visible-compliments',
      'visible-clock.2',
    ],
  );
  assert.deepEqual(
    ['state', 'screen', 'brightness', 'presence', 'visible-clock', 'visible-clock.2'].map(
      ctx.state,
    ),
    ['Connecté', 1, 100, undefined, 1, 1],
    'the presence nobody told is not published',
  );
  assert.equal(ctx.status().connected, true);
  assert.match(ctx.status().message.en, /3 module\(s\)/);
  assert.equal(ctx.fake.transports.at(-1).transport, 'local');
  assert.ok(!ctx.fake.transports.at(-1).degraded);
});

test('nothing is published for a device not created', async (t) => {
  const ctx = make(t);
  await within(ctx.gladys.connect());
  await settle(20);
  assert.equal(ctx.fake.states.length, 0);
  assert.equal(ctx.fake.transports.length, 0);
  assert.equal(ctx.fake.discoveredDevices.length, 1);
});

test('one reading per interval, one request at a time', async (t) => {
  const ctx = await ready(t);
  const before = ctx.mirror.count(MODULES);
  await run(ctx, 300_000);
  assert.equal(ctx.mirror.count(MODULES) - before, 5);
});

test('unchanged values are published again only by the heartbeat', async (t) => {
  const ctx = await ready(t);
  await run(ctx, 600_000);
  assert.equal(ctx.published('brightness').length, 1);
  await run(ctx, HEARTBEAT, 2000);
  assert.equal(ctx.published('brightness').length, 2);
});

test('a module hidden on the mirror is seen at the next reading', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.modules[1].hidden = true;
  await run(ctx, 61_000);
  assert.equal(ctx.state('visible-clock'), 0);
  assert.equal(ctx.state('visible-clock.2'), 1);
});

test('the configuration of the other modules never comes out', async (t) => {
  const ctx = await ready(t);
  await ctx.set('visible-clock', 0);
  const all = JSON.stringify([
    ctx.fake.requests,
    ctx.fake.wsMessages,
    ctx.lines,
    ctx.store.data,
    ctx.app.modules,
  ]);
  assert.ok(!all.includes(FOREIGN));
});

test('unreachable: shown on the device, old values not published as current', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.on = () => failure('unreachable', false);
  await run(ctx, 61_000);
  assert.equal(ctx.state('state'), 'Injoignable');
  assert.equal(ctx.fake.transports.at(-1).transport, 'unreachable');
  assert.equal(ctx.status().connected, false);
  assert.equal(ctx.app.values.size, 0);
  const published = ctx.fake.states.length;
  await run(ctx, HEARTBEAT * 2, 5000);
  const later = ctx.fake.states.slice(published);
  assert.ok(later.length > 0);
  assert.ok(
    later.every((s) => s.device_feature_external_id === ctx.id('state')),
    'only the state of the mirror goes on',
  );
  ctx.mirror.on = undefined;
  await run(ctx, 61_000);
  assert.equal(ctx.state('state'), 'Connecté');
  assert.equal(ctx.fake.transports.at(-1).transport, 'local');
});

test('a failing mirror is read every 5 min at least, whatever the interval', async (t) => {
  const ctx = await ready(t, { config: { address: ADDRESS, refresh_interval: '3600' } });
  ctx.mirror.on = () => failure('unreachable', false);
  await run(ctx, 3_600_000, 5000);
  const before = ctx.mirror.count(MODULES);
  await run(ctx, FAILED_INTERVAL_MAX * 2 + 10_000, 5000);
  assert.equal(ctx.mirror.count(MODULES) - before, 2);
});

for (const page of ['closed', 'gone']) {
  test(`page ${page}: said so, the screen still read, the modules unknown`, async (t) => {
    const ctx = await ready(t);
    ctx.mirror.page = page;
    ctx.mirror.monitor = 'off';
    await run(ctx, 70_000);
    assert.equal(ctx.state('state'), 'Page sans réponse');
    assert.equal(ctx.state('screen'), 0);
    assert.deepEqual([...ctx.app.values.keys()], ['screen']);
    const transport = ctx.fake.transports.at(-1);
    assert.equal(transport.transport, 'local');
    assert.equal(transport.degraded, true);
    assert.ok(transport.message.fr.length <= 200);
  });
}

test('a secondary route failing (even 401) blocks nothing and refuses nothing', async (t) => {
  const ctx = make(t, { config: withKey(KEY) });
  ctx.mirror.key = KEY;
  ctx.mirror.on = ({ line }) =>
    /brightness|presence|monitor/.test(line) ? answer(401, { success: false }) : undefined;
  await ctx.ready();
  await run(ctx, 61_000);
  assert.equal(ctx.state('state'), 'Connecté');
  assert.equal(ctx.state('visible-clock'), 1);
  assert.equal(ctx.state('brightness'), undefined);
  assert.equal(ctx.app.refused, false);
  assert.equal(ctx.mirror.count(MODULES), 2);
  assert.match(ctx.status().message.fr, /état de l'écran ne peut pas être lu/);
});

test('the screen route failing is asked less and less often', async (t) => {
  const ctx = make(t);
  ctx.mirror.monitor = 'unknown';
  await ctx.ready();
  await run(ctx, 3_600_000, 2000);
  const asked = ctx.mirror.count('GET /api/monitor');
  assert.ok(asked >= 5 && asked <= 7, `${asked} in one hour`);
  assert.equal(ctx.state('screen'), undefined);
});

test('more modules than a minute allows: the rest follows, nothing lost', async (t) => {
  const ctx = make(t);
  ctx.mirror.modules = Array.from({ length: 60 }, (_, i) => mod(i, `m${i}`));
  await ctx.ready();
  assert.equal(ctx.discovered().features.length, 54, '4 + 50 modules');
  for (let i = 0; i < 6; i += 1) {
    for (const m of ctx.mirror.modules) m.hidden = !m.hidden;
    ctx.app.followUp([0]);
    await run(ctx, 2000);
  }
  assert.ok(ctx.fake.states.length <= 240, `${ctx.fake.states.length} in a minute`);
  await run(ctx, 120_000);
  assert.equal(ctx.state('visible-m49'), 1);
});

// --- Configuration -----------------------------------------------------------

test('no address: nothing asked, the status names MMM-Remote-Control', async (t) => {
  const ctx = make(t, { config: {} });
  await within(ctx.gladys.connect());
  await run(ctx, 120_000);
  assert.equal(ctx.mirror.calls.length, 0);
  assert.equal(ctx.status().connected, false);
  assert.match(ctx.status().message.fr, /module tiers MMM-Remote-Control/);
});

test('getConfig failing is retried until it answers', async (t) => {
  const ctx = make(t);
  const real = ctx.gladys.getConfig.bind(ctx.gladys);
  let failures = 4;
  let connecting = true; // the SDK reads it first, for itself
  ctx.gladys.getConfig = async () => {
    if (connecting) {
      connecting = false;
      return real();
    }
    if (failures > 0) {
      failures -= 1;
      throw Object.assign(new Error('x'), { status: 500 });
    }
    return real();
  };
  await within(ctx.gladys.connect());
  await settle(10);
  assert.match(ctx.status().message.en, /configuration is not read yet/);
  assert.equal(ctx.mirror.calls.length, 0);
  await run(ctx, 80_000);
  assert.equal(failures, 0);
  assert.equal(ctx.status().connected, true);
});

test('the same configuration saved again, a reconnection: no reading added', async (t) => {
  const ctx = await ready(t);
  const calls = ctx.mirror.calls.length;
  const statuses = ctx.fake.connectionStatuses.length;
  const states = ctx.fake.states.length;
  await ctx.fake.configUpdated({ address: ADDRESS });
  await ctx.app.onConnected();
  await settle(10);
  assert.equal(ctx.mirror.calls.length, calls);
  assert.equal(ctx.fake.connectionStatuses.length, statuses + 1);
  assert.ok(ctx.fake.states.length > states, 'the known values are sent again');
});

test('another address: nothing of the previous mirror is kept', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 1000;
  ctx.app.read();
  await ctx.fake.configUpdated({ address: '192.168.1.51' });
  assert.equal(ctx.app.values.size, 0);
  await run(ctx, 5000);
  assert.equal(ctx.mirror.calls.at(-1).target.host, '192.168.1.51');
  assert.equal(ctx.state('state'), 'Connecté');
});

test('the language changes the names and the state', async (t) => {
  const ctx = await ready(t);
  await ctx.fake.configUpdated({ address: ADDRESS, language: 'en' });
  await settle(10);
  assert.equal(ctx.state('state'), 'Connected');
  assert.equal(ctx.discovered().features[1].name, 'Screen');
});

test('a module removed keeps its feature in the device published again', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.modules = ctx.mirror.modules.filter((m) => m.name !== 'compliments');
  await run(ctx, 61_000);
  assert.ok(ctx.discovered().features.some((f) => f.external_id === ctx.id('visible-compliments')));
  assert.ok(!ctx.app.values.has('visible-compliments'));
  const ack = await ctx.set('visible-compliments', 0);
  assert.equal(ack.kind, 'module_gone');
  assert.match(ack.message, /^Nothing sent/);
});

test('a scan reads the mirror again and publishes the new module', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.modules.push(mod(5, 'newsfeed'));
  await within(ctx.fake.scanRequest());
  await settle(5);
  assert.ok(ctx.discovered().features.some((f) => f.external_id === ctx.id('visible-newsfeed')));
});

// --- Key ---------------------------------------------------------------------

test('a refused key is asked once, then nothing, even after a restart', async (t) => {
  const store = createMemoryStore();
  const ctx = make(t, { config: withKey(KEY), store });
  ctx.mirror.key = OTHER_KEY;
  await within(ctx.gladys.connect());
  await run(ctx, 3_600_000, 5000);
  assert.equal(ctx.mirror.calls.length, 1);
  assert.equal(ctx.status().connected, false);
  assert.match(ctx.status().message.fr, /refusé la clé/);
  await within(ctx.fake.scanRequest());
  await ctx.app.setValue(ctx.id('screen'), 1).catch((err) => assert.equal(err.kind, 'key_refused'));
  await ctx.fake.sceneAction('show_message', { message: 'x' });
  assert.equal(ctx.mirror.calls.length, 1);
  ctx.app.stop();

  const next = make(t, { config: withKey(KEY), store });
  next.mirror.key = OTHER_KEY;
  await within(next.gladys.connect());
  await run(next, 600_000, 5000);
  assert.equal(next.mirror.calls.length, 0);
  assert.match(next.status().message.fr, /refusé la clé/);

  // The button always asks; a failure of another kind does not lift the refusal.
  next.mirror.on = () => failure('unreachable', false);
  const down = await within(next.fake.action('test_connection'));
  assert.match(down.data.message.en, /does not answer at this address/);
  await run(next, 600_000, 5000);
  assert.equal(next.mirror.calls.length, 1);
  assert.match(next.status().message.fr, /refusé la clé/);
  next.mirror.on = undefined;
  next.mirror.key = KEY;
  const fine = await within(next.fake.action('test_connection'));
  assert.match(fine.data.message.en, /Connected/);
  await settle(5);
  assert.equal(store.data.refused, null);
  await run(next, 61_000);
  assert.ok(next.mirror.count(MODULES) >= 3, 'readings go on');
});

test('a key or an address typed after a refusal is always tried', async (t) => {
  const store = createMemoryStore();
  const ctx = make(t, { config: withKey(KEY), store });
  ctx.mirror.key = OTHER_KEY;
  await within(ctx.gladys.connect());
  await settle(10);
  // The marks are forced to those of the new key: in memory the value decides.
  ctx.app.refusalMark = refusalMark(refusalSubject(URL_OF, OTHER_KEY));
  await ctx.fake.configUpdated(withKey(OTHER_KEY));
  await settle(20);
  assert.equal(ctx.mirror.calls.at(-1).key, OTHER_KEY);
  assert.equal(ctx.status().connected, true);
  assert.equal(store.data.refused, null);
  await ctx.fake.configUpdated(withKey(KEY));
  await settle(20);
  assert.equal(ctx.status().connected, false);
  const calls = ctx.mirror.calls.length;
  await ctx.fake.configUpdated({ address: '192.168.1.60', api_key: KEY });
  await settle(10);
  assert.equal(ctx.mirror.calls.length, calls + 1);
});

test('after a restart, a key sharing only one of the two marks is tried', async (t) => {
  const mark = refusalMark(refusalSubject(URL_OF, KEY), '00'.repeat(16));
  const store = createMemoryStore({ refused: { ...mark, b: (mark.b + 1) % 256 } });
  const ctx = make(t, { config: withKey(KEY), store });
  ctx.mirror.key = KEY;
  await within(ctx.gladys.connect());
  await settle(20);
  assert.equal(ctx.status().connected, true);
  assert.equal(store.data.refused, null);
});

test('the key goes nowhere: logs, status, /data, errors', async (t) => {
  const ctx = make(t, { config: withKey(KEY) });
  ctx.mirror.key = OTHER_KEY;
  await within(ctx.gladys.connect());
  await settle(10);
  const all = JSON.stringify([ctx.fake.requests, ctx.fake.wsMessages, ctx.lines, ctx.store.data]);
  assert.ok(!all.includes(KEY));
  assert.deepEqual(Object.keys(ctx.store.data.refused).sort(), ['a', 'b', 'salt']);
});

test('no key where one is needed: said so, and asked again (nothing was refused)', async (t) => {
  const ctx = make(t);
  ctx.mirror.key = KEY;
  await within(ctx.gladys.connect());
  await run(ctx, 130_000);
  assert.match(ctx.status().message.fr, /demande une clé d'API/);
  assert.equal(ctx.mirror.count(MODULES), 3);
  assert.equal(ctx.store.saves, 0);
});

test('a key refused right before a command is not sent again', async (t) => {
  const ctx = make(t, { config: withKey(KEY) });
  ctx.mirror.key = KEY;
  await ctx.ready();
  ctx.mirror.key = OTHER_KEY;
  const calls = ctx.mirror.calls.length;
  const ack = await ctx.set('visible-clock', 0);
  assert.match(ack.message, /^Nothing sent: .*refused the API key/);
  await run(ctx, 600_000, 5000);
  assert.equal(ctx.mirror.calls.length, calls + 1);
  assert.equal(ctx.state('state'), 'Accès refusé');
});

// --- /data -------------------------------------------------------------------

test('an unreadable /data is never written over, and read again', async (t) => {
  const mark = refusalMark(refusalSubject(URL_OF, OTHER_KEY));
  const store = createMemoryStore({ refused: mark });
  store.broken = true;
  const ctx = make(t, { config: withKey(KEY), store });
  ctx.mirror.key = OTHER_KEY;
  await within(ctx.gladys.connect());
  await run(ctx, STORE_RETRY * 3);
  assert.equal(store.saves, 0);
  store.broken = false;
  await run(ctx, STORE_RETRY + 1000);
  assert.ok(store.saves >= 1);
  assert.notDeepEqual(store.data.refused, mark);
  assert.ok(store.data.refused.salt);
});

test('a /data that cannot be written changes nothing else', async (t) => {
  const store = createMemoryStore();
  store.failSave = true;
  const ctx = make(t, { config: withKey(KEY), store });
  ctx.mirror.key = OTHER_KEY;
  await within(ctx.gladys.connect());
  await settle(10);
  assert.match(ctx.status().message.fr, /refusé la clé/);
  assert.ok(ctx.lines.some((l) => /not written \(ENOSPC\)/.test(l)));
});

// --- Commands ----------------------------------------------------------------

test('commands: sent once, confirmed by reading again', async (t) => {
  const ctx = await ready(t);
  const cases = [
    ['visible-clock.2', 0, 'GET /api/module/module_3_clock/hide'],
    ['visible-clock.2', 1, 'GET /api/module/module_3_clock/show'],
    ['brightness', 35, 'GET /api/brightness/35'],
    ['presence', 1, 'GET /api/userpresence/true'],
    ['presence', 0, 'GET /api/userpresence/false'],
    ['screen', 0, 'GET /api/monitor/off'],
    ['screen', 1, 'GET /api/monitor/on'],
  ];
  for (const [key, value, line] of cases) {
    const from = ctx.mirror.count(line);
    assert.deepEqual(await ctx.set(key, value), { success: true }, line);
    assert.equal(ctx.mirror.count(line), from + 1, line);
    await settle(5);
    assert.equal(ctx.state(key), value, line);
  }
  assert.equal(ctx.mirror.modules[1].hidden, false, 'the other clock did not move');
});

test('through the SDK: the ack of a command', async (t) => {
  const ctx = await ready(t);
  const device = ctx.gladys.devices[0];
  const feature = device.features.find((f) => f.external_id === ctx.id('brightness'));
  const ack = await drive(ctx.clock, ctx.fake.setValue(device, feature, 50));
  assert.equal(ack.success, true);
  assert.equal(ctx.mirror.brightness, 50);
});

test('a module already as asked: nothing sent, a success', async (t) => {
  const ctx = await ready(t);
  assert.equal((await ctx.set('visible-clock', 1)).success, true);
  assert.equal(ctx.mirror.count(/show|hide/), 0);
});

test('a module moved in the configuration of the mirror is still the right one', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.modules = [
    mod(0, 'alert', { position: undefined }),
    mod(1, 'newsfeed'),
    mod(2, 'clock'),
  ];
  await ctx.set('visible-clock', 0);
  assert.equal(ctx.mirror.modules[2].hidden, true);
  assert.equal(ctx.mirror.modules[1].hidden, false);
});

test('a page that does not answer: no command leaves', async (t) => {
  const ctx = await ready(t);
  for (const page of ['closed', 'gone']) {
    ctx.mirror.page = page;
    for (const [key, value] of [
      ['visible-clock', 0],
      ['brightness', 10],
      ['presence', 1],
    ]) {
      const ack = await ctx.set(key, value);
      assert.equal(ack.outcome, 'not_sent', `${page} ${key}`);
    }
  }
  assert.equal(ctx.mirror.count(/show|hide|brightness\/|presence\//), 0);
});

test('a mirror that changes nothing: the command fails, sent once, the value read shown', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.frozen = true;
  const started = ctx.clock.elapsed;
  const ack = await ctx.set('brightness', 10);
  assert.ok(ctx.clock.elapsed - started <= COMMAND_BUDGET + 100);
  assert.equal(ack.outcome, 'unchanged');
  await run(ctx, 120_000);
  assert.equal(ctx.mirror.count('GET /api/brightness/10'), 1);
  assert.equal(ctx.state('brightness'), 100);
  assert.ok(ctx.published('brightness').length >= 2, 'the switch of Gladys goes back');
});

test('no answer to a command: "without confirmation", never sent again, read soon', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.on = ({ line }) => {
    if (line === 'GET /api/brightness/10') {
      ctx.mirror.brightness = 10;
      return failure('unreachable', true);
    }
    return undefined;
  };
  const ack = await ctx.set('brightness', 10);
  assert.equal(ack.outcome, 'unconfirmed');
  assert.match(ack.message, /^Sent, without confirmation/);
  assert.ok(!ctx.app.values.has('brightness'), 'nothing known until read');
  await run(ctx, 6000);
  assert.equal(ctx.state('brightness'), 10);
  await run(ctx, 120_000);
  assert.equal(ctx.mirror.count('GET /api/brightness/10'), 1);
});

test('a command the mirror refuses, one that never left', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.on = ({ line }) =>
    line === 'GET /api/monitor/off'
      ? answer(400, { success: false, monitor: 'unknown' })
      : undefined;
  assert.equal((await ctx.set('screen', 0)).outcome, 'refused');
  ctx.mirror.on = ({ line }) =>
    line === 'GET /api/monitor/off' ? failure('unreachable', false) : undefined;
  assert.equal((await ctx.set('screen', 0)).outcome, 'not_sent');
});

test('every command is answered within the budget, even queued behind slow ones', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 1200;
  const started = ctx.clock.elapsed;
  const acks = [];
  for (const [key, value] of [
    ['brightness', 10],
    ['screen', 0],
    ['visible-clock', 0],
    ['presence', 1],
  ]) {
    acks.push(
      ctx.app.setValue(ctx.id(key), value).then(
        () => ({ at: ctx.clock.elapsed }),
        (err) => ({ at: ctx.clock.elapsed, outcome: err.outcome }),
      ),
    );
  }
  const done = await drive(ctx.clock, Promise.all(acks));
  for (const ack of done) assert.ok(ack.at - started <= COMMAND_BUDGET + 200, JSON.stringify(done));
  assert.ok(done.some((a) => a.outcome));
});

test('a value read during a command does not overwrite it', async (t) => {
  const ctx = await ready(t);
  const old = answer(200, { success: true, result: 100 });
  let first = true;
  ctx.mirror.on = ({ line }) => {
    if (line !== 'GET /api/brightness' || !first) return undefined;
    first = false;
    return old;
  };
  // The regular reading asks for the brightness, the answer (100) comes late.
  ctx.mirror.delay = ({ line }) => (line === 'GET /api/brightness' && first ? 2500 : 0);
  ctx.app.read();
  await settle(10);
  assert.equal((await ctx.set('brightness', 20)).success, true);
  await run(ctx, 3000);
  assert.ok(
    ctx
      .published('brightness')
      .slice(1)
      .every((s) => s.state === 20),
  );
  assert.equal(ctx.state('brightness'), 20);
});

test('values out of range or unknown features: nothing sent', async (t) => {
  const ctx = await ready(t);
  const calls = ctx.mirror.calls.length;
  for (const [key, value] of [
    ['brightness', 101],
    ['brightness', -1],
    ['brightness', NaN],
    ['screen', 2],
    ['screen', '1'],
    ['state', 1],
    ['nope', 1],
  ]) {
    assert.equal((await ctx.set(key, value)).outcome, 'not_sent', `${key} ${value}`);
  }
  await assert.rejects(ctx.app.setValue('ext:other:thing', 1), /Nothing sent/);
  assert.equal(ctx.mirror.calls.length, calls);
});

test('a configuration changed while a command waits: not sent to the new mirror', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 800;
  const first = ctx.set('brightness', 10);
  const second = ctx.set('screen', 0);
  const third = ctx.set('screen', 1);
  await ctx.fake.configUpdated({ address: '192.168.1.51' });
  const acks = await Promise.all([first, second, third]);
  assert.deepEqual(
    acks.map((a) => [a.outcome, a.kind]),
    [
      ['not_sent', 'config_changed'],
      ['unconfirmed', 'config_changed'],
      ['not_sent', 'config_changed'],
    ],
  );
  // The new mirror is commanded at once, the old check is not awaited.
  ctx.mirror.delay = undefined;
  assert.equal((await ctx.set('brightness', 20)).success, true);
  await run(ctx, 5000);
  assert.deepEqual(
    ctx.mirror.calls
      .filter((c) => /brightness\/|monitor\//.test(c.line))
      .map((c) => [c.line, c.target.host]),
    [
      ['GET /api/monitor/off', ADDRESS],
      ['GET /api/brightness/20', '192.168.1.51'],
    ],
  );
});

test('the page back during a command: everything is read again soon', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.page = 'closed';
  await run(ctx, 70_000);
  ctx.mirror.page = 'open';
  assert.equal((await ctx.set('visible-clock', 0)).success, true);
  await run(ctx, 2000);
  assert.equal(ctx.state('state'), 'Connecté');
});

// --- Messages ----------------------------------------------------------------

test('a message: text only, bounded, once', async (t) => {
  const ctx = await ready(t);
  const ack = await within(
    ctx.fake.sceneAction('show_message', {
      title: 'Hi‮ there',
      message: `<b>${'x'.repeat(1000)}`,
      duration: 5000,
    }),
  );
  assert.equal(ack.success, true);
  const [alert] = ctx.mirror.alerts;
  assert.equal(ctx.mirror.alerts.length, 1);
  assert.equal(alert.title, 'Hi there');
  assert.equal([...alert.message].length, MESSAGE_LIMITS.message);
  assert.equal(alert.timer, 300_000);
  assert.deepEqual([alert.titleType, alert.messageType], ['text', 'text']);
  await within(ctx.fake.sceneAction('show_message', { message: 'a' }));
  await within(ctx.fake.sceneAction('show_message', { message: 'a', duration: 0.2 }));
  assert.deepEqual(
    ctx.mirror.alerts.slice(1).map((a) => a.timer),
    [10_000, 1000],
  );
});

test('a message that cannot be shown is a failure of the scene action', async (t) => {
  const ctx = await ready(t);
  const show = (fields) => drive(ctx.clock, ctx.fake.sceneAction('show_message', fields));
  assert.match((await show({ message: ' ​ ' })).error, /message is empty/);
  ctx.mirror.modules.shift();
  assert.match((await show({ message: 'a' })).error, /module "alert"/);
  ctx.mirror.modules.unshift(mod(0, 'alert', { position: undefined }));
  ctx.mirror.page = 'gone';
  assert.match((await show({ message: 'a' })).error, /^Nothing sent: the page/);
  ctx.mirror.page = 'open';
  ctx.mirror.delay = ({ line }) => (line.startsWith('POST') ? 60_000 : 0);
  assert.match((await show({ message: 'a' })).error, /^Sent, without confirmation/);
  assert.equal(ctx.mirror.count(/^POST/), 1);
});

// --- Button, stop ------------------------------------------------------------

test('the button says what the mirror answered', async (t) => {
  const ctx = await ready(t);
  const press = async () =>
    (await drive(ctx.clock, ctx.fake.action('test_connection'))).data.message.en;
  assert.match(await press(), /^Connected through MMM-Remote-Control/);
  ctx.mirror.on = () => answer(404, '<html>');
  assert.match(await press(), /MMM-Remote-Control does not answer/);
  ctx.mirror.on = () => answer(200, '<html>');
  assert.match(await press(), /not the one of MMM-Remote-Control/);
  ctx.mirror.on = undefined;
  ctx.mirror.page = 'closed';
  assert.match(await press(), /closed, or too slow/);
  await ctx.fake.configUpdated({ address: 'ftp://x' });
  assert.match(await press(), /address of the mirror is not valid/);
});

test('stop: nothing armed, nothing asked, waiting commands answered', async (t) => {
  const clock = testClock();
  const ctx = await ready(t, { clock, mirror: fakeMirror({ clock }) });
  ctx.mirror.delay = () => 1000;
  ctx.app.read();
  const acks = [ctx.app.setValue(ctx.id('screen'), 0), ctx.app.setValue(ctx.id('brightness'), 5)];
  const settled = Promise.allSettled(acks);
  await settle(5);
  ctx.app.stop();
  const results = await within(settled);
  assert.ok(results.every((r) => r.status === 'rejected'));
  await settle(20);
  assert.equal(clock.pending, 0);
  const calls = ctx.mirror.calls.length;
  await run(ctx, 600_000, 5000);
  await ctx.app.onConnected();
  await ctx.app.start({ address: ADDRESS });
  assert.equal(ctx.mirror.calls.length, calls);
  assert.equal(clock.pending, 0);
});

test('a publication refused by Gladys is made again at the next reading', async (t) => {
  const ctx = await ready(t);
  const real = ctx.gladys.publishStates.bind(ctx.gladys);
  ctx.gladys.publishStates = async () => {
    throw Object.assign(new Error('x'), { status: 503 });
  };
  ctx.mirror.brightness = 42;
  await run(ctx, 61_000);
  assert.equal(ctx.state('brightness'), 100);
  ctx.gladys.publishStates = real;
  await run(ctx, 61_000);
  assert.equal(ctx.state('brightness'), 42);
});

test('a module list asked before a command does not undo it', async (t) => {
  const ctx = await ready(t);
  const old = answer(200, { success: true, data: structuredClone(ctx.mirror.modules) });
  let first = true;
  ctx.mirror.delay = ({ line }) => (line === MODULES && first ? 2500 : 0);
  ctx.mirror.on = ({ line }) => {
    if (line !== MODULES || !first) return undefined;
    // `delay` is asked right after: the next call is an ordinary one.
    setImmediate(() => (first = false));
    return old;
  };
  ctx.app.read();
  await settle(10);
  assert.equal((await ctx.set('visible-clock', 0)).success, true);
  await run(ctx, 6000, 100);
  const values = ctx.published('visible-clock').map((s) => s.state);
  assert.deepEqual([values[0], [...new Set(values.slice(1))]], [1, [0]]);
});

test('a command left without time to hear about it is not sent', async (t) => {
  const ctx = await ready(t);
  // The second command of a switch waits for the first, then for the check.
  ctx.mirror.delay = ({ line }) => (line === MODULES ? 700 : 0);
  const first = ctx.set('visible-clock', 0);
  await ctx.clock.advance(710);
  ctx.mirror.delay = ({ line }) => (line === MODULES ? 1950 : 0);
  const late = ctx.set('visible-clock', 1);
  assert.equal((await first).success, true);
  const ack = await late;
  assert.deepEqual([ack.outcome, ack.kind], ['not_sent', 'timeout']);
  assert.equal(ctx.mirror.count(/show$/), 0);
});

test('the queue is bounded: one more command is refused at once', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 1000;
  const sent = Array.from({ length: COMMAND_QUEUE + 1 }, () =>
    ctx.app.setValue(ctx.id('screen'), 0).catch(() => {}),
  );
  // Without any time going by.
  await assert.rejects(within(ctx.app.setValue(ctx.id('screen'), 0), 1000), {
    outcome: 'not_sent',
    kind: 'busy',
  });
  await drive(ctx.clock, Promise.all(sent));
});

test('stop() between two readings leaves no timer', async (t) => {
  const ctx = await ready(t);
  await run(ctx, 5000);
  assert.ok(ctx.clock.pending > 0);
  ctx.app.stop();
  assert.equal(ctx.clock.pending, 0);
});

// --- Several commands at once --------------------------------------------------

const many = (count) => [
  mod(0, 'alert', { position: undefined }),
  ...Array.from({ length: count }, (_, i) => mod(i + 1, `m${i}`)),
];

for (const count of [12, 30, 50]) {
  for (const delay of [0, 300, 700]) {
    test(`a scene on ${count} modules at ${delay} ms: all done, one check, one reading`, async (t) => {
      const ctx = make(t);
      ctx.mirror.modules = many(count);
      await ctx.ready();
      ctx.mirror.delay = () => delay;
      const read = ctx.mirror.count(MODULES);
      const started = ctx.clock.elapsed;
      const keys = Array.from({ length: count }, (_, i) => `visible-m${i}`);
      const acks = await Promise.all(keys.map((key) => ctx.set(key, 0)));
      assert.ok(ctx.clock.elapsed - started <= COMMAND_BUDGET);
      assert.deepEqual(
        acks.filter((a) => !a.success),
        [],
      );
      assert.equal(ctx.mirror.count(MODULES) - read, 2);
      assert.equal(ctx.mirror.count(/hide$/), count);
      assert.ok(ctx.mirror.modules.slice(1).every((m) => m.hidden));
      const requests = ctx.fake.requests.length;
      await settle(10);
      assert.deepEqual([...new Set(keys.map(ctx.state))], [0]);
      assert.ok(ctx.fake.requests.length - requests <= 2, 'published together');
    });
  }
}

test('commands together: each its own result', async (t) => {
  const ctx = make(t);
  ctx.mirror.modules = many(6);
  await ctx.ready();
  ctx.mirror.modules.pop();
  ctx.mirror.on = ({ line }) => {
    if (/module_1_m0/.test(line)) return answer(400, { success: false });
    if (/module_2_m1/.test(line)) return failure('unreachable', true);
    // Accepted, without effect.
    return /module_3_m2/.test(line) ? answer(200, { success: true }) : undefined;
  };
  const keys = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'].map((name) => `visible-${name}`);
  const acks = await Promise.all([
    ...keys.map((key) => ctx.set(key, 0)),
    ctx.set('brightness', 30),
    ctx.set('presence', 1),
    ctx.set('screen', 0),
  ]);
  assert.deepEqual(
    acks.map((a) => a.outcome ?? a.success),
    ['refused', 'unconfirmed', 'unchanged', true, true, 'not_sent', true, true, true],
  );
  assert.equal(ctx.mirror.count(/m2\/hide$/), 1, 'never sent again');
  await settle(5);
  assert.deepEqual(keys.slice(2, 5).map(ctx.state), [1, 0, 0]);
  assert.deepEqual(['brightness', 'presence', 'screen'].map(ctx.state), [30, 1, 0]);
});

test('a slow sending does not hold the result of the others', async (t) => {
  const ctx = make(t);
  ctx.mirror.modules = many(2);
  await ctx.ready();
  ctx.mirror.delay = ({ line }) => (/module_1_m0/.test(line) ? 60_000 : 0);
  const slow = ctx.set('visible-m0', 0);
  assert.equal((await ctx.set('visible-m1', 0)).success, true);
  assert.ok(ctx.app.inFlight.has('visible-m0'));
  assert.equal((await slow).outcome, 'unconfirmed');
});

test('a slow screen does not hold the modules', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = ({ line }) => (/monitor/.test(line) ? 60_000 : 0);
  const screen = ctx.set('screen', 0);
  assert.equal((await ctx.set('visible-clock', 0)).success, true);
  assert.equal((await screen).outcome, 'unconfirmed');
});

test('the screen: accepted by the mirror without effect is not a success', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.on = ({ line }) =>
    line === 'GET /api/monitor/off' ? answer(200, { success: true }) : undefined;
  assert.equal((await ctx.set('screen', 0)).outcome, 'unchanged');
  assert.equal(ctx.mirror.count('GET /api/monitor/off'), 1);
  await settle(5);
  assert.equal(ctx.state('screen'), 1);
});

test('a check never answers for a switch whose command is still on its way', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = ({ line }) => (/hide$/.test(line) ? 1000 : 200);
  const hide = ctx.set('visible-clock', 0);
  await ctx.clock.advance(250);
  // This check still reads the clock as shown: "show" would seem already done.
  const show = ctx.set('visible-clock', 1);
  const other = ctx.set('brightness', 40);
  const acks = await Promise.all([hide, show, other]);
  assert.deepEqual(
    acks.map((a) => a.success),
    [true, true, true],
  );
  assert.equal(ctx.mirror.count(/show$/), 1);
  assert.equal(ctx.mirror.modules[1].hidden, false);
});

test('two commands of one switch together: the last one is sent, the first says why', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 100;
  const acks = await Promise.all([10, 20, 20].map((value) => ctx.set('brightness', value)));
  assert.deepEqual(
    acks.map((a) => a.kind ?? a.success),
    ['superseded', true, true],
  );
  assert.match(acks[0].message, /^Nothing sent: a more recent command/);
  assert.equal(ctx.mirror.count('GET /api/brightness/10'), 0);
  assert.equal(ctx.mirror.count('GET /api/brightness/20'), 1);
});

test('a command of a switch already being commanded waits, then is checked anew', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 200;
  const hide = ctx.set('visible-clock', 0);
  await ctx.clock.advance(250);
  assert.equal(ctx.mirror.count(/hide$/), 1);
  // Another one starts a check while the first is in flight: its list is older.
  const show = ctx.set('visible-clock', 1);
  const other = ctx.set('visible-compliments', 0);
  const acks = await Promise.all([hide, show, other]);
  assert.deepEqual(
    acks.map((a) => a.success),
    [true, true, true],
  );
  assert.equal(ctx.mirror.modules[1].hidden, false);
  assert.equal(ctx.mirror.count(/show$/), 1);
});

test('the commands of the page are bounded: one more is refused at once', async (t) => {
  const ctx = await ready(t);
  ctx.mirror.delay = () => 100;
  const sent = [];
  for (let i = 0; i < PAGE_COMMANDS; i += 1) {
    sent.push(ctx.app.setValue(ctx.id(`visible-x${i}`), 0).catch((err) => err.kind));
  }
  await assert.rejects(within(ctx.app.setValue(ctx.id('brightness'), 1), 1000), { kind: 'busy' });
  const kinds = await drive(ctx.clock, Promise.all(sent));
  assert.deepEqual([...new Set(kinds)], ['module_gone']);
  assert.equal((await ctx.set('brightness', 1)).success, true, 'room again');
});

// --- Modules of the same name ----------------------------------------------------

const paris = (i, extra) =>
  mod(i, 'clock', { config: { timezone: 'Paris', id: FOREIGN }, ...extra });
const tokyo = (i, extra) =>
  mod(i, 'clock', { config: { timezone: 'Tokyo', id: FOREIGN }, ...extra });
const osaka = (i, extra) =>
  mod(i, 'clock', { config: { timezone: 'Osaka', id: FOREIGN }, ...extra });
/** What each switch did: the zones hidden after commanding `key`. */
async function hides(ctx, key) {
  const ack = await ctx.set(key, 0);
  const zones = ctx.mirror.modules.filter((m) => m.hidden).map((m) => m.config.timezone);
  for (const m of ctx.mirror.modules) m.hidden = false;
  await run(ctx, 61_000);
  return ack.success ? zones : ack.kind;
}
async function clocks(t, ...modules) {
  const ctx = make(t);
  ctx.mirror.modules = modules;
  await ctx.ready();
  return ctx;
}

test('two clocks: the first removed, the switch of the second still commands the second', async (t) => {
  const ctx = await clocks(t, paris(1), tokyo(2));
  ctx.mirror.modules = [tokyo(1)];
  assert.equal(await hides(ctx, 'visible-clock'), 'module_gone');
  assert.deepEqual(await hides(ctx, 'visible-clock.2'), ['Tokyo']);
});

test('a second clock added first: the switch stays with the first one', async (t) => {
  const ctx = await clocks(t, paris(1));
  ctx.mirror.modules = [tokyo(1), paris(2)];
  assert.deepEqual(await hides(ctx, 'visible-clock'), ['Paris']);
  assert.deepEqual(await hides(ctx, 'visible-clock.2'), ['Tokyo']);
});

test('the last clock removed, two swapped, one back: each switch keeps its module', async (t) => {
  const ctx = await clocks(t, paris(1), tokyo(2), osaka(3));
  ctx.mirror.modules = [tokyo(1), paris(2)];
  assert.equal(await hides(ctx, 'visible-clock.3'), 'module_gone');
  assert.deepEqual(await hides(ctx, 'visible-clock'), ['Paris']);
  assert.deepEqual(await hides(ctx, 'visible-clock.2'), ['Tokyo']);
  ctx.mirror.modules = [osaka(1), tokyo(2), paris(3)];
  assert.deepEqual(await hides(ctx, 'visible-clock.3'), ['Osaka']);
});

test('a clock moved or renamed alone is still known; a restart changes nothing', async (t) => {
  const store = createMemoryStore();
  const ctx = make(t, { store });
  ctx.mirror.modules = [paris(1, { header: 'A' }), tokyo(2, { header: 'B', position: 'top_bar' })];
  await ctx.ready();
  const devices = ctx.gladys.devices;
  ctx.app.stop();
  const next = make(t, { store, devices });
  // Tokyo first now, elsewhere on the mirror; Paris with another configuration.
  next.mirror.modules = [
    tokyo(1, { position: 'bottom_right', header: 'C' }),
    osaka(2, { header: 'A' }),
  ];
  await within(next.gladys.connect());
  await settle(20);
  assert.deepEqual(await hides(next, 'visible-clock.2'), ['Tokyo']);
  assert.deepEqual(await hides(next, 'visible-clock'), ['Osaka']);
});

test('in doubt: nothing sent, no value, until a scan gives new switches', async (t) => {
  const ctx = await clocks(t, paris(1), tokyo(2));
  ctx.mirror.modules = [osaka(1), tokyo(2)];
  const ack = await ctx.set('visible-clock', 0);
  assert.deepEqual([ack.outcome, ack.kind], ['not_sent', 'module_changed']);
  assert.match(ack.message, /scan in Discovery/);
  assert.equal(ctx.mirror.count(/hide$/), 0);
  await run(ctx, 61_000);
  assert.ok(!ctx.app.values.has('visible-clock'));
  assert.match(ctx.status().message.fr, /même nom ont changé/);
  assert.deepEqual(await hides(ctx, 'visible-clock.2'), ['Tokyo']);
  await within(ctx.fake.scanRequest());
  await ctx.create();
  assert.ok(ctx.discovered().features.some((f) => f.external_id === ctx.id('visible-clock.3')));
  assert.doesNotMatch(ctx.status().message.fr, /même nom ont changé/);
  assert.deepEqual(await hides(ctx, 'visible-clock.3'), ['Osaka']);
  assert.equal(await hides(ctx, 'visible-clock'), 'module_changed', 'never given to another');
  assert.deepEqual(await hides(ctx, 'visible-clock.2'), ['Tokyo']);
});

test('the module changes between the check and the reading back: not a success', async (t) => {
  const ctx = await clocks(t, paris(1), tokyo(2));
  ctx.mirror.on = ({ line }) => {
    if (/hide$/.test(line)) ctx.mirror.modules = [tokyo(1, { hidden: true })];
    return /hide$/.test(line) ? answer(200, { success: true }) : undefined;
  };
  assert.equal((await ctx.set('visible-clock', 0)).outcome, 'unconfirmed');
});

test('a module alone of its name keeps its switch whatever changes', async (t) => {
  const ctx = await clocks(t, paris(4));
  ctx.mirror.modules = [osaka(1, { position: 'bottom_bar', header: 'New' })];
  assert.deepEqual(await hides(ctx, 'visible-clock'), ['Osaka']);
});

test('/data unreadable: the modules are not commanded, the rest is', async (t) => {
  const store = createMemoryStore();
  store.broken = true;
  const ctx = make(t, { store });
  await ctx.ready();
  const ack = await ctx.set('visible-clock', 0);
  assert.deepEqual([ack.outcome, ack.kind], ['not_sent', 'state_unread']);
  assert.equal((await ctx.set('brightness', 10)).success, true);
  assert.equal(store.saves, 0);
  store.broken = false;
  await run(ctx, STORE_RETRY + 2000);
  assert.equal(ctx.app.values.get('visible-clock'), 1, 'read at once');
  assert.equal((await ctx.set('visible-clock', 0)).success, true, 'readable again');
});

test('/data lost: a switch of Gladys is not given to another duplicate', async (t) => {
  const first = await clocks(t, paris(1), tokyo(2));
  const devices = first.gladys.devices;
  first.app.stop();
  const ctx = make(t, { devices });
  ctx.mirror.modules = [tokyo(1), paris(2)];
  await within(ctx.gladys.connect());
  await settle(20);
  assert.equal(await hides(ctx, 'visible-clock'), 'module_changed');
  assert.equal(await hides(ctx, 'visible-clock.2'), 'module_changed');
  assert.deepEqual(await hides(ctx, 'visible-clock.3'), ['Tokyo']);
});

// --- A slow page -------------------------------------------------------------------

test('a page that answers slowly: the status and the button warn about the commands', async (t) => {
  assert.ok(SLOW_PAGE * 3 <= COMMAND_BUDGET && SLOW_PAGE < COMMAND_PRECHECK);
  const ctx = await ready(t);
  const press = async () =>
    (await drive(ctx.clock, ctx.fake.action('test_connection'))).data.message;
  assert.doesNotMatch((await press()).en, /slowly/);
  ctx.mirror.delay = ({ line }) => (line === MODULES ? 2400 : 0);
  const message = await press();
  assert.match(message.en, /^Connected.*answers slowly/);
  assert.match(message.fr, /^Connecté.*répond lentement/);
  assert.deepEqual(ctx.status().message, message);
  assert.equal((await ctx.set('visible-clock', 0)).outcome, 'not_sent');
  ctx.mirror.delay = undefined;
  assert.doesNotMatch((await press()).en, /slowly/);
});
