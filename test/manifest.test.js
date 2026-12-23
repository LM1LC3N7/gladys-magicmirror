// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code, so a key renamed on one side only fails here.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG, parseKey } from '../src/config.js';
import { reasonText } from '../src/i18n.js';
import {
  ACTIONS,
  INTERVALS,
  MESSAGE_LIMITS,
  MESSAGE_PRECHECK,
  MESSAGE_SEND,
  MESSAGE_WAIT,
  READ_TIMEOUT,
  SCENE_ACTIONS,
  SCREEN_TIMEOUT,
  SECONDARY_TIMEOUT,
  USER_AGENT,
  VERSION,
} from '../src/constants.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const handlers = read('src/handlers.js');
const app = read('src/app.js');
const TRADEMARK = /MagicMirror² (?:and its logo belong to|et son logo appartiennent au)/;

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, entry] of node.entries()) yield* texts(entry, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

const sceneFields = manifest.scene_actions.flatMap((a) => a.fields ?? []);
const allFields = [...manifest.config_schema, ...sceneFields];

test('the store basics: one version everywhere, never pinned', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.equal(manifest.gladys_version, '>=5.1.0');
  assert.equal(manifest.countries, undefined, 'worldwide: no countries');
  assert.equal(manifest.keywords, undefined);
  assert.ok(manifest.name.length <= 30);
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.name, 'gladys-magicmirror');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(VERSION, pkg.version);
  assert.ok(USER_AGENT.startsWith(`gladys-magicmirror/${pkg.version} (+https://github.com/`));
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/gladys-magicmirror:${manifest.version}`);
  assert.equal(pkg.scripts.test, 'node --test --test-timeout=60000');
  assert.deepEqual(Object.keys(pkg.dependencies), ['@gladysassistant/integration-sdk']);
  assert.match(pkg.dependencies['@gladysassistant/integration-sdk'], /^\^0\.16\./);
  assert.equal(
    manifest.cover_image,
    'https://raw.githubusercontent.com/LM1LC3N7/gladys-magicmirror/main/cover.png',
  );
  assert.deepEqual(manifest.transports, ['local']);
  assert.deepEqual(manifest.categories, ['multimedia']);
  for (const lang of ['en', 'fr']) {
    const { length } = manifest.description[lang];
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
  }
});

test('the documents: never tested on a real mirror, the third-party module, the trademark', () => {
  for (const file of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    const text = read(file).replace(/\s+/g, ' ');
    assert.match(text, TRADEMARK, file);
    assert.match(text, /MMM-Remote-Control/, file);
  }
  const top = (file) => read(file).replace(/\s+/g, ' ').slice(0, 1200);
  assert.match(top('docs/en.md'), /never been tested on a real mirror/);
  assert.match(top('docs/fr.md'), /jamais été testée sur un vrai miroir/);
  assert.match(top('docs/en.md'), /third-party module/);
  assert.match(top('docs/fr.md'), /module tiers/);
});

test('the example key of the documents is one the integration accepts', () => {
  for (const file of ['docs/en.md', 'docs/fr.md']) {
    const [, key] = /apiKey: "([^"]*)"/.exec(read(file)) ?? [];
    assert.ok(key, file);
    assert.deepEqual(parseKey(key), { value: key }, file);
  }
});

test('ipWhitelist: both cases, where to read the address refused, never everybody', () => {
  const intro = manifest.config_schema.find((f) => f.key === 'intro').description;
  for (const lang of ['en', 'fr']) {
    const doc = read(`docs/${lang}.md`).replace(/\s+/g, ' ');
    assert.match(doc, /docker network inspect gladys-integrations/);
    assert.match(doc, /pm2 logs/);
    assert.match(doc, lang === 'en' ? /on another machine/ : /sur une autre machine/);
    assert.match(doc, lang === 'en' ? /on the same machine/ : /sur la même machine/);
    assert.match(
      doc,
      lang === 'en' ? /between the check and the sending/ : /entre la vérification et l'envoi/,
    );
    for (const text of [doc, reasonText('not_allowed')[lang]]) {
      assert.match(text, /is not allowed/);
    }
    for (const text of [doc, reasonText('not_allowed')[lang], intro[lang]]) {
      assert.match(text, /172\.30\.0\.0\/24/);
      assert.doesNotMatch(text, /0\.0\.0\.0\/0|::\/0|ipWhitelist: \[\]/);
    }
  }
});

test('every text is in English and French', () => {
  for (const [path, text] of texts(manifest)) {
    for (const lang of ['en', 'fr']) assert.ok(text[lang]?.trim(), `${path} needs ${lang}`);
  }
  for (const field of allFields.filter((f) => f.placeholder !== undefined)) {
    assert.equal(typeof field.placeholder, 'object', `${field.key}: placeholder`);
  }
});

test('nothing else is asked to Gladys', () => {
  for (const key of ['network_discovery', 'network_wake', 'containers', 'widgets', 'webhooks']) {
    assert.equal(manifest[key], undefined, key);
  }
});

test('the configuration matches the code; the key without default; no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  const defaults = manifest.config_schema.filter((f) => f.default !== undefined);
  assert.deepEqual(Object.fromEntries(defaults.map((f) => [f.key, f.default])), DEFAULT_CONFIG);
  for (const field of allFields) assert.doesNotMatch(field.key, /^gladys_/, field.key);
  assert.deepEqual(
    manifest.config_schema.filter((f) => f.type === 'secret').map((f) => f.key),
    ['api_key'],
  );
  assert.equal(fields.api_key.default ?? fields.api_key.placeholder, undefined);
  assert.equal(fields.api_key.required, false);
  assert.match(fields.api_key.description.fr, /Gardée par Gladys dans sa base, jamais réaffichée/);
  assert.match(fields.api_key.description.en, /Kept by Gladys in its database, never shown again/);
  assert.match(fields.intro.description.en, /third-party module MMM-Remote-Control/);
  assert.match(fields.intro.description.fr, /module tiers MMM-Remote-Control/);
  for (const lang of ['en', 'fr']) assert.ok(fields.intro.description[lang].length <= 1000);
  assert.ok(fields.intro.links.every((l) => l.url.startsWith('https://')));
  assert.deepEqual(
    fields.refresh_interval.options.map((o) => o.value),
    [...INTERVALS],
  );
});

test('the button and the scene action are the ones the code handles, with room for their work', () => {
  assert.deepEqual(
    manifest.actions.map((a) => a.key),
    Object.values(ACTIONS),
  );
  assert.ok(handlers.includes('onAction(ACTIONS.TEST'));
  assert.ok(
    manifest.actions[0].timeout_seconds * 1000 >=
      READ_TIMEOUT + 2 * SECONDARY_TIMEOUT + SCREEN_TIMEOUT + 5000,
  );
  assert.deepEqual(
    manifest.scene_actions.map((a) => a.key),
    Object.values(SCENE_ACTIONS),
  );
  assert.ok(handlers.includes('onSceneAction(SCENE_ACTIONS.MESSAGE'));
  const [show] = manifest.scene_actions;
  const work = MESSAGE_WAIT + MESSAGE_PRECHECK + MESSAGE_SEND;
  assert.ok(show.timeout_seconds * 1000 >= work + 5000);
  for (const limit of [MESSAGE_LIMITS.title, MESSAGE_LIMITS.message]) {
    for (const lang of ['en', 'fr']) assert.ok(show.description[lang].includes(String(limit)));
  }
  assert.deepEqual(
    show.fields.map((f) => f.key),
    ['title', 'message', 'duration'],
  );
  for (const { key } of show.fields) assert.ok(app.includes(`fields.${key}`), key);
  const duration = show.fields[2];
  assert.deepEqual(
    [duration.min, duration.max, duration.default],
    [MESSAGE_LIMITS.minSeconds, MESSAGE_LIMITS.maxSeconds, MESSAGE_LIMITS.defaultSeconds],
  );
});

test('select options follow the rules of the core', () => {
  for (const field of allFields.filter((f) => f.options)) {
    const values = field.options.map((o) => o.value);
    assert.equal(new Set(values).size, values.length, `${field.key}: unique values`);
    assert.ok(values.includes(field.default), field.key);
    for (const option of field.options) {
      assert.deepEqual(Object.keys(option).sort(), ['label', 'value']);
      assert.ok(typeof option.value === 'string' && option.value.length > 0);
      for (const lang of ['en', 'fr']) {
        const label = option.label[lang];
        assert.ok(typeof label === 'string' && label.length > 0 && label === label.trim());
      }
    }
  }
});

test('the image ships the license and the notices', () => {
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY [^\n]*LICENSE[^\n]*THIRD_PARTY_NOTICES\.md/);
  assert.match(dockerfile, /npm ci --omit=dev --ignore-scripts/);
  assert.match(read('THIRD_PARTY_NOTICES.md'), /MIT License/);
});
