// -----------------------------------------------------------------------------
// The pure parts: configuration, device, texts, marks, budget, and the file
// of /data (real files, in a directory of its own).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { Budget } from '../src/budget.js';
import { blockerOf, normalizeConfig, parseAddress, parseKey, sameMirror } from '../src/config.js';
import { STATE_TEXTS, T, reasonText } from '../src/i18n.js';
import { Identity } from '../src/identity.js';
import { buildDevice, featureKey } from '../src/model.js';
import { matchesMark, readMark, refusalMark } from '../src/refusal.js';
import { createFileStore } from '../src/store.js';
import { cleanMessage, cleanText, cut } from '../src/text.js';
import { mod } from './helpers/mirror.js';

test('addresses: what people type', () => {
  for (const [typed, url] of [
    ['192.168.1.50', 'http://192.168.1.50:8080'],
    [' 192.168.1.50:8081 ', 'http://192.168.1.50:8081'],
    ['http://mirror.lan', 'http://mirror.lan:8080'],
    ['http://mirror.lan:80/', 'http://mirror.lan:80'],
    ['https://mirror.lan:443/mm/', 'https://mirror.lan:443/mm'],
    ['HTTP://Mirror.LAN', 'http://mirror.lan:8080'],
    ['[fe80::1]:8080', 'http://[fe80::1]:8080'],
  ]) {
    assert.equal(parseAddress(typed)?.url, url, typed);
  }
  assert.equal(parseAddress('[fe80::1]').host, 'fe80::1');
  for (const bad of [
    '',
    'a b',
    'ftp://x',
    'user:pw@host',
    'http://h/?a=1',
    'h#x',
    'h:0',
    'h:70000',
    'x'.repeat(400),
    12,
    null,
  ]) {
    assert.equal(parseAddress(bad), undefined, String(bad));
  }
});

test('configuration: defaults, blockers, what counts as another mirror', () => {
  const none = normalizeConfig(null);
  assert.deepEqual([none.interval, none.language, blockerOf(none)], [60_000, 'fr', 'no_address']);
  assert.equal(normalizeConfig({ refresh_interval: '1' }).interval, 60_000);
  assert.equal(normalizeConfig({ refresh_interval: 300 }).interval, 300_000);
  assert.equal(blockerOf(normalizeConfig({ address: 'a b' })), 'bad_address');
  assert.equal(blockerOf(normalizeConfig({ address: 'h', api_key: 'a b' })), 'bad_key');
  assert.equal(blockerOf(normalizeConfig({ address: 'h' })), undefined);
  assert.deepEqual(parseKey(' k1 '), { value: 'k1' });
  assert.equal(parseKey('clé').error, 'bad_key');
  assert.equal(parseKey('a\nb').value, '');
  const a = normalizeConfig({ address: 'h' });
  assert.ok(sameMirror(a, normalizeConfig({ address: 'http://h:8080/', language: 'en' })));
  assert.ok(!sameMirror(a, normalizeConfig({ address: 'h', api_key: 'k' })));
  assert.ok(!sameMirror(a, normalizeConfig({ address: 'h2' })));
});

test('device: stable keys, features never lost, created ones kept as they are', () => {
  const gladys = createFakeGladys({ selector: 'magicmirror' });
  const m = (name, i, extra) => ({
    ...mod(i, name),
    header: '',
    displayed: true,
    ...extra,
  });
  const identity = new Identity();
  const { modules: list, changed } = identity.assign(
    [
      m('clock', 0),
      m('MMM Weird/Näme', 1),
      m('__proto__', 2),
      m('clock', 3, { position: 'top_bar' }),
    ].map((x) => ({ ...x, marks: identity.describe(x) })),
  );
  assert.equal(changed, true);
  assert.deepEqual(
    list.map((x) => x.key),
    ['visible-clock', 'visible-MMM-Weird-N-me', 'visible-__proto__', 'visible-clock.2'],
  );
  const created = {
    features: [
      { external_id: 'ext:magicmirror:mirror:main:visible-old', name: 'Old', category: 'switch' },
      { external_id: 'ext:magicmirror:mirror:main:screen', name: 'Renamed' },
      null,
    ],
  };
  const device = buildDevice(gladys, list, { language: 'en', created });
  const ids = device.features.map((f) => f.external_id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('ext:magicmirror:mirror:main:visible-old'));
  assert.equal(
    device.features.find((f) => f.external_id.endsWith('clock.2')).name,
    'Module clock 2',
  );
  assert.equal(featureKey(gladys, ids[1]), 'screen');
  for (const bad of [undefined, 'ext:magicmirror:mirror:main:', 'ext:magicmirror:mirror:other:x']) {
    assert.equal(featureKey(gladys, bad), undefined);
  }
});

test('texts: hidden characters, length in characters, line breaks', () => {
  assert.equal(cleanText('a​‮\tb \n c', 50), 'a b c');
  assert.equal(cleanText(12, 50), '');
  assert.equal([...cut('😀'.repeat(20), 10)].length, 10);
  assert.doesNotMatch(cut('😀'.repeat(20), 10), /[\ud800-\udbff](?![\udc00-\udfff])/);
  assert.equal(cleanMessage('a\r\n\r\n\r\n\r\nb\u0007 ', 50), 'a\n\nb');
  assert.equal(cleanMessage(21.5, 50), '21.5');
  assert.equal(cleanMessage({}, 50), '');
});

test('every text exists in both languages, and transport messages fit', () => {
  for (const kind of [
    'key_refused',
    'key_needed',
    'not_allowed',
    'no_remote',
    'page_closed',
    'redirect',
    'http',
    'rejected',
    'bad_answer',
    'too_large',
    'unreachable',
    'timeout',
    'certificate',
    'route',
    'aborted',
    'busy',
    'config_changed',
    'module_gone',
    'module_changed',
    'state_unread',
    'superseded',
    'no_alert',
    'empty',
    'bad_value',
    'unknown_feature',
    'no_address',
    'bad_address',
    'bad_key',
    'config_unread',
  ]) {
    for (const lang of ['en', 'fr']) {
      const text = reasonText(kind, 500)[lang];
      assert.ok(text.length > 3 && text.length <= 200, `${kind}.${lang}`);
      assert.ok(T.failure(kind)[lang]);
      for (const outcome of ['not_sent', 'unconfirmed', 'refused', 'unchanged']) {
        assert.ok(T.command(outcome, kind)[lang].endsWith('.'), `${outcome} ${kind}`);
      }
    }
  }
  for (const text of Object.values(STATE_TEXTS)) assert.ok(text.en && text.fr);
});

test('marks: a fixed salt, a code that collides on one mark is not a match', () => {
  const salt = '00'.repeat(16);
  const mark = refusalMark('refused', salt);
  assert.deepEqual(Object.keys(mark).sort(), ['a', 'b', 'salt']);
  assert.ok(matchesMark(mark, 'refused'));
  let one;
  for (let i = 0; !one && i < 100_000; i += 1) {
    const other = refusalMark(`key-${i}`, salt);
    if (other.a === mark.a && other.b !== mark.b) one = `key-${i}`;
  }
  assert.ok(one, 'a key with the same first mark');
  assert.equal(matchesMark(mark, one), false);
  assert.equal(matchesMark(undefined, 'x'), false);
  assert.deepEqual(readMark({ ...mark, extra: 1 }), mark);
  for (const bad of [
    null,
    'x',
    {},
    { ...mark, a: 256 },
    { ...mark, b: '1' },
    { ...mark, salt: 'z' },
  ]) {
    assert.equal(readMark(bad), undefined);
  }
});

test('identity: what is kept says nothing of the modules, and is read back', () => {
  const salt = '00'.repeat(16);
  const identity = new Identity({ salt, names: [] });
  const m = (header, config, position = 'top_left') => {
    const module = { name: 'clock', header, config, position };
    return { ...module, marks: identity.describe(module) };
  };
  const list = [m('Kitchen of Ann', { password: 'swordfish' }), m('', {})];
  assert.deepEqual(
    identity.assign(list).modules.map((x) => x.key),
    ['visible-clock', 'visible-clock.2'],
  );
  const saved = JSON.parse(JSON.stringify(identity.data()));
  assert.doesNotMatch(JSON.stringify(saved), /Ann|swordfish|password|top_left/);
  assert.deepEqual(Object.keys(saved.names[0].list[0]).sort(), [
    'config',
    'header',
    'n',
    'position',
  ]);
  assert.equal(saved.names[0].list[0].config.length, 4, '16 bits');
  const again = new Identity(saved);
  assert.deepEqual(again.data(), saved);
  const { modules, changed } = again.assign([list[1], list[0]]);
  assert.deepEqual(
    modules.map((x) => x.key),
    ['visible-clock.2', 'visible-clock'],
  );
  assert.equal(changed, false);
  for (const bad of [null, 'x', {}, { ...saved, salt: 'z' }, { salt, names: [{ name: 'a/b' }] }]) {
    assert.deepEqual(new Identity(bad).data().names, []);
  }
});

test('identity: twins alike, a config seen elsewhere: never a guess', () => {
  const identity = new Identity();
  const m = (header, config, position) => {
    const module = { name: 'clock', header, config, position };
    return { ...module, marks: identity.describe(module) };
  };
  const keys = (list, options) => identity.assign(list, options).modules.map((x) => x.key);
  const twin = () => m('', 1, 'left');
  assert.deepEqual(keys([twin(), twin()]), ['visible-clock', 'visible-clock.2']);
  assert.deepEqual(keys([twin()]), [undefined], 'which of the two is left?');
  assert.deepEqual(keys([twin(), twin()]), ['visible-clock', 'visible-clock.2']);
  assert.deepEqual(keys([twin()], { scan: true }), ['visible-clock.3']);
  assert.deepEqual(keys([twin(), m('', 2, 'right')]), ['visible-clock.3', 'visible-clock.4']);
  // The first removed and the second given its configuration, or the first moved?
  assert.deepEqual(keys([m('', 1, 'right')]), [undefined]);
});

test('identity: a number is never given twice, even once its module is gone', () => {
  const identity = new Identity();
  const m = (config, position) => {
    const module = { name: 'clock', header: '', config, position };
    return { ...module, marks: identity.describe(module) };
  };
  const keys = (list, options) => identity.assign(list, options).modules.map((x) => x.key);
  keys([m(1, 'left'), m(2, 'right')]);
  // A scan with one module in doubt drops the entries that match nothing.
  assert.deepEqual(keys([m(1, 'left'), m(3, 'top')], { scan: true }), [
    'visible-clock',
    'visible-clock.3',
  ]);
  assert.deepEqual(keys([m(1, 'left'), m(4, 'bar')], { scan: true }), [
    'visible-clock',
    'visible-clock.4',
  ]);
  // One left, but its name was shared: another module is not taken for it.
  const one = new Identity();
  const n = (config, position) => {
    const module = { name: 'clock', header: '', config, position };
    return { ...module, marks: one.describe(module) };
  };
  one.assign([n(1, 'left'), n(2, 'right')]);
  one.assign([n(5, 'top')], { scan: true });
  assert.deepEqual(
    one.assign([n(6, 'bar')]).modules.map((x) => x.key),
    [undefined],
  );
  one.assign([n(6, 'bar')], { scan: true });
  assert.deepEqual(one.data().names[0].next, 5);
});

test('budget: a sliding minute', () => {
  let now = 0;
  const budget = new Budget({ perMinute: 10, now: () => now });
  budget.record(7);
  now = 30_000;
  budget.record(3);
  assert.deepEqual([budget.remaining(), budget.waitMs()], [0, 30_000]);
  now = 60_000;
  assert.deepEqual([budget.remaining(), budget.waitMs()], [7, 0]);
});

test('the file of /data: absent is empty, unreadable is not', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'magicmirror-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  const store = createFileStore(file);
  assert.deepEqual(store.load(), { ok: true, data: {} });
  await Promise.all([store.save({ a: 1 }), store.save({ a: 2 })]);
  assert.deepEqual(store.load(), { ok: true, data: { a: 2 } });
  assert.equal(await readFile(file, 'utf8'), '{"a":2}');
  for (const content of ['{"a":', '', '[]', 'null']) {
    await writeFile(file, content);
    assert.equal(store.load().ok, false, content);
  }
  await writeFile(file, ' '.repeat(1024 * 1024 + 1));
  assert.deepEqual(store.load(), { ok: false, code: 'too_large' });
  await mkdir(join(dir, 'd'));
  assert.equal(createFileStore(join(dir, 'd')).load().code, 'EISDIR');
  await assert.rejects(createFileStore(join(dir, 'none', 'x')).save({}));
});

test('the file of /data: a read error of the disk is not an empty state', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'magicmirror-'));
  const real = fs.readFileSync;
  t.after(async () => {
    fs.readFileSync = real;
    syncBuiltinESMExports();
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(dir, 'state.json');
  await writeFile(file, '{}');
  for (const code of ['EACCES', 'EIO']) {
    fs.readFileSync = () => {
      throw Object.assign(new Error(code), { code });
    };
    syncBuiltinESMExports();
    assert.deepEqual(createFileStore(file).load(), { ok: false, code });
  }
});
