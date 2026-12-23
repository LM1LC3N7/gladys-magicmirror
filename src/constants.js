// -----------------------------------------------------------------------------
// Everything fixed: the keys users store (frozen), the timings, the limits.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

/** package.json is the only place of the version (the Release workflow moves it). */
export const { version: VERSION } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
export const USER_AGENT = `gladys-magicmirror/${VERSION} (+https://github.com/LM1LC3N7/gladys-magicmirror)`;

/** The only writable path of the container; elsewhere for a run outside of it. */
export const DEFAULT_STATE_FILE = process.env.MAGICMIRROR_STATE_FILE || '/data/magicmirror.json';

// --- Frozen keys (external ids, manifest) ------------------------------------

export const DEVICE = Object.freeze({ type: 'mirror', id: 'main' });
export const FEATURES = Object.freeze({
  STATE: 'state',
  SCREEN: 'screen',
  BRIGHTNESS: 'brightness',
  PRESENCE: 'presence',
});
/** `visible-<module name>`, then `.2`, `.3`... (src/identity.js). */
export const MODULE_PREFIX = 'visible-';
export const ACTIONS = Object.freeze({ TEST: 'test_connection' });
export const SCENE_ACTIONS = Object.freeze({ MESSAGE: 'show_message' });

// --- Timings (ms) ------------------------------------------------------------

export const DEFAULT_PORT = 8080;
export const INTERVALS = Object.freeze(['30', '60', '300', '900', '3600']);
/** While the mirror does not answer as expected, it is read at least this often. */
export const FAILED_INTERVAL_MAX = 300_000;

export const READ_TIMEOUT = 8_000;
export const SECONDARY_TIMEOUT = 4_000;
/** The mirror runs a command of its system for the screen, up to 15 s. */
export const SCREEN_TIMEOUT = 16_000;
/**
 * MMM-Remote-Control waits 3 s for the page of the mirror, then answers with
 * the last data it had. A live page answers within milliseconds: an answer
 * this late is not confirmed by the page.
 */
export const STALE_AFTER = 2_900;
/** The screen route failing: asked again less and less often. */
export const SCREEN_RETRY_MIN = 60_000;
export const SCREEN_RETRY_MAX = 3_600_000;

/** Gladys waits about 5 s for the answer to a command. */
export const COMMAND_BUDGET = 3_500;
export const COMMAND_PRECHECK = 2_000;
/** No command leaves with less than this left to hear about it. */
export const COMMAND_MIN_SEND = 1_000;
/** The screen and the messages, one at a time each: not started after this, nothing sent. */
export const COMMAND_WAIT = 2_000;
export const COMMAND_QUEUE = 10;
/** The commands of the page not answered yet: a scene on every module fits twice. */
export const PAGE_COMMANDS = 110;
export const REREAD_GAP = 300;
/** A command asks the page three times: past this for each, it runs out of time. */
export const SLOW_PAGE = Math.floor(COMMAND_BUDGET / 3);
/** Readings after a command whose effect was not seen. */
export const FOLLOW_UPS = Object.freeze([5_000, 20_000]);
export const FOLLOW_UP_SOON = 1_000;

export const MESSAGE_WAIT = 10_000;
export const MESSAGE_PRECHECK = 4_000;
export const MESSAGE_SEND = 5_000;

export const CONFIG_RETRY_MIN = 5_000;
export const CONFIG_RETRY_MAX = 300_000;
export const STORE_RETRY = 10_000;
/** An unchanged value is published again after this. */
export const HEARTBEAT = 1_800_000;

// --- Limits ------------------------------------------------------------------

export const LIMITS = Object.freeze({
  answerBytes: 4 * 1024 * 1024,
  modules: 200,
  moduleFeatures: 50,
  /** Module names remembered in /data. */
  moduleNames: 1000,
  name: 60,
  statesPerMinute: 240,
  statesPerRequest: 100,
});
export const MESSAGE_LIMITS = Object.freeze({
  title: 100,
  message: 500,
  minSeconds: 1,
  maxSeconds: 300,
  defaultSeconds: 10,
});
