// A MagicMirrorApp on the SDK's fake Gladys, a memory /data, a virtual clock
// and the fake mirror.

import { createLogger } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { MagicMirrorApp } from '../../src/app.js';
import { registerHandlers } from '../../src/handlers.js';
import { createMemoryStore } from '../../src/store.js';
import { settle, testClock } from '../kit/index.mjs';
import { fakeMirror } from './mirror.js';

export const ADDRESS = '192.168.1.50';
export const PREFIX = 'ext:magicmirror:mirror:main';

export function makeApp({
  config = { address: ADDRESS },
  store = createMemoryStore(),
  clock = testClock(),
  mirror = fakeMirror({ clock }),
  devices = [],
} = {}) {
  const gladys = createFakeGladys({ selector: 'magicmirror', config, devices });
  const lines = [];
  const logger = createLogger({ level: 'silent' });
  for (const level of ['debug', 'info', 'warn', 'error']) {
    logger[level] = (...args) => lines.push(`${level} ${args.map(String).join(' ')}`);
  }
  const app = new MagicMirrorApp({
    gladys,
    logger,
    store,
    monotonic: clock.monotonic,
    timers: clock.timers,
    request: mirror.request,
  });
  registerHandlers(gladys, app, logger);
  const ctx = { app, gladys, fake: gladys.fake, store, clock, mirror, lines };
  ctx.id = (key) => gladys.externalIds('mirror', 'main').feature(key);
  /** Connects, reads, and creates the device discovered. */
  ctx.ready = async () => {
    await within(gladys.connect());
    await settle(20);
    await clock.advance(10);
    await ctx.create();
  };
  ctx.create = async () => {
    const device = ctx.discovered();
    await gladys.fake.deviceCreated(device);
    await settle(10);
  };
  ctx.discovered = () => gladys.fake.discoveredDevices.at(-1);
  /** The last value published for a feature. */
  ctx.state = (key) => {
    const last = gladys.fake.states.findLast((s) => s.device_feature_external_id === ctx.id(key));
    return last && (last.text ?? last.state);
  };
  ctx.published = (key) =>
    gladys.fake.states.filter((s) => s.device_feature_external_id === ctx.id(key));
  ctx.status = () => gladys.fake.connectionStatuses.at(-1);
  /** A command from Gladys: resolves { success, message } like its ack. */
  ctx.set = (key, value) =>
    drive(clock, app.setValue(ctx.id(key), value)).then(
      () => ({ success: true }),
      (err) => ({ success: false, message: err.message, outcome: err.outcome, kind: err.kind }),
    );
  return ctx;
}

/** Rejects past `ms` of real time: a test fails, never hangs. */
export function within(promise, ms = 5000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`not settled within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Advances the virtual clock until `promise` settles (bounded: fails, never hangs). */
export async function drive(clock, promise, { step = 50, max = 2000 } = {}) {
  let done = false;
  const tracked = promise.finally(() => (done = true));
  tracked.catch(() => {});
  await settle(3);
  for (let i = 0; i < max && !done; i += 1) await clock.advance(step);
  return within(tracked, 1000);
}
