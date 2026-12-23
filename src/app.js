// -----------------------------------------------------------------------------
// The integration itself. index.js only wires the SDK handlers to it.
//
// Reading: the modules first (what tells whether the page of the mirror is
// alive), then the brightness, the presence and the screen, each of them on
// its own: a failing one is unknown and blocks nothing. A value that was not
// read is dropped, never shown as current. One reading at a time, every
// `interval` (at least every 5 min while the mirror fails).
//
// Commands: each answered within COMMAND_BUDGET (Gladys waits about 5 s). The
// page is checked before anything leaves, what is shown afterwards is what the
// mirror gives when read again, and a command without a clear answer is
// reported so and never sent again by the integration. The commands of a
// scene share the check and the readings, and are sent together. The screen
// and the messages go their own way, one at a time each.
//
// `epoch` moves at the start and at the end of each command: a value whose
// reading overlaps a command is dropped (it may be older than the command).
//
// Which module a switch stands for is decided in src/identity.js, on the very
// list the command relies on: in doubt, nothing is sent.
//
// The key: a 401 on the modules is a refused key. Nothing is then asked to the
// mirror until another key or address is typed, or the test button (which
// always asks) succeeds. The refusal survives a restart (src/refusal.js).
//
// Clock: only `monotonic`, read once per decision. Nothing here is dated.
// -----------------------------------------------------------------------------

import { DEVICE_TRANSPORTS, createLogger } from '@gladysassistant/integration-sdk';
import { Budget } from './budget.js';
import { blockerOf, normalizeConfig, sameMirror } from './config.js';
import {
  COMMAND_BUDGET,
  COMMAND_MIN_SEND,
  COMMAND_PRECHECK,
  COMMAND_QUEUE,
  COMMAND_WAIT,
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  FAILED_INTERVAL_MAX,
  FEATURES,
  FOLLOW_UPS,
  FOLLOW_UP_SOON,
  HEARTBEAT,
  LIMITS,
  MESSAGE_LIMITS,
  MESSAGE_PRECHECK,
  MESSAGE_SEND,
  MESSAGE_WAIT,
  MODULE_PREFIX,
  PAGE_COMMANDS,
  READ_TIMEOUT,
  REREAD_GAP,
  SCREEN_RETRY_MAX,
  SCREEN_RETRY_MIN,
  SCREEN_TIMEOUT,
  SECONDARY_TIMEOUT,
  SLOW_PAGE,
  STORE_RETRY,
} from './constants.js';
import { STATE_TEXTS, T, reasonText } from './i18n.js';
import { Identity } from './identity.js';
import { MirrorClient, MirrorError } from './mirror.js';
import { buildDevice, deviceIds, featureKey, switchable } from './model.js';
import { matchesMark, readMark, refusalMark, refusalSubject } from './refusal.js';
import { createFileStore } from './store.js';
import { cleanMessage, cleanText } from './text.js';

/** A command that was not confirmed: `outcome` as in i18n.js. */
export class CommandFailure extends Error {
  constructor(outcome, kind, status) {
    super(T.command(outcome, kind, status).en);
    this.name = 'CommandFailure';
    this.outcome = outcome;
    this.kind = kind;
  }
}

const notSent = (kind, status) => new CommandFailure('not_sent', kind, status);
const kindOf = (err) => (err instanceof MirrorError ? err.kind : 'http');

/** What a failed request means for a command that was leaving. */
function sendFailure(err) {
  const kind = kindOf(err);
  if (err?.notSent) return notSent(kind);
  if (err?.answered) return new CommandFailure('refused', kind, err.status);
  return new CommandFailure('unconfirmed', kind, err?.status);
}

const NO_ANSWER = new Set(['unreachable', 'timeout', 'certificate']);
const REFUSED = new Set(['key_refused', 'key_needed', 'not_allowed']);

export class MagicMirrorApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'magicmirror' }),
    store = createFileStore(),
    monotonic = () => performance.now(),
    timers = { setTimeout, clearTimeout },
    request,
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.store = store;
    this.monotonic = monotonic;
    this.timers = timers;
    this.request = request;

    this.config = normalizeConfig();
    this.configRead = false;
    this.configSeq = 0;
    this.configDelay = CONFIG_RETRY_MIN;
    this.closed = false;
    this.client = undefined;
    this.abort = new AbortController();

    /** The last reading: undefined (none yet), { ok: true } or { ok: false, kind, status }. */
    this.last = undefined;
    this.lastFailure = undefined;
    this.modules = [];
    /** Which module each switch stands for; undefined while /data cannot be read. */
    this.identity = undefined;
    /** The last reading of the modules took long (SLOW_PAGE). */
    this.slow = false;
    /** Feature key -> number: only what was read and still holds. */
    this.values = new Map();
    this.reading = undefined;
    this.nextRead = undefined;
    this.followUps = [];
    this.epoch = 0;
    this.screenFailures = 0;
    this.screenRetryAt = undefined;

    /** The screen and the messages: one at a time each. */
    this.lanes = {
      screen: { queue: [], busy: false },
      message: { queue: [], busy: false },
    };
    /** Feature key -> command of the page waiting for a check. */
    this.waiting = new Map();
    /** Feature keys whose command was sent and is not answered yet. */
    this.inFlight = new Set();
    /** The check of the page under way. */
    this.check = undefined;
    this.pageCommands = 0;
    this.publishing = false;

    this.lastStatus = undefined;
    this.lastTransport = undefined;
    this.lastDiscovery = undefined;
    this.published = new Map();
    this.budget = new Budget({ perMinute: LIMITS.statesPerMinute, now: monotonic });

    this.refused = false;
    this.refusedSubject = undefined;
    this.refusalMark = undefined;

    this.readTimer = undefined;
    this.configTimer = undefined;
    this.storeTimer = undefined;
    this.flushTimer = undefined;
    this.waits = new Set();

    this.loadState();
  }

  // --- /data -------------------------------------------------------------------

  loadState() {
    const loaded = this.store.load();
    const wasOk = this.storeOk;
    this.storeOk = loaded.ok;
    if (!loaded.ok) {
      if (wasOk === undefined) {
        this.logger.warn(`State file unreadable (${loaded.code}): kept as is, read again later`);
      }
      this.storeTimer = this.timers.setTimeout(() => {
        this.storeTimer = undefined;
        this.loadState();
      }, STORE_RETRY);
      return;
    }
    this.identity = new Identity(loaded.data.modules);
    if (!this.configRead) {
      this.refusalMark = readMark(loaded.data.refused);
    } else {
      // Readable at last: the refusal known here is more recent than the file.
      this.saveState();
      this.followUp([0]);
    }
  }

  saveState() {
    if (!this.storeOk) return;
    const data = { refused: this.refusalMark ?? null, modules: this.identity.data() };
    this.store.save(data).catch((err) => {
      this.logger.warn(`State file not written (${String(err?.code ?? 'error').slice(0, 20)})`);
    });
  }

  // --- Lifecycle ---------------------------------------------------------------

  /** The `connected` event: read the configuration, retried while it fails. */
  async onConnected() {
    if (this.closed) return;
    this.clearTimer('configTimer');
    // Gladys may have restarted: everything known is published again (no reading added).
    this.lastStatus = undefined;
    this.lastTransport = undefined;
    this.lastDiscovery = undefined;
    this.published.clear();
    const seq = this.configSeq;
    let raw;
    try {
      raw = await this.gladys.getConfig();
    } catch (err) {
      if (this.closed || seq !== this.configSeq) return;
      this.logger.warn(`getConfig failed (${err?.status ?? err?.code ?? 'error'}): retrying`);
      const delay = this.configDelay;
      this.configDelay = Math.min(this.configDelay * 2, CONFIG_RETRY_MAX);
      this.clearTimer('configTimer');
      this.configTimer = this.timers.setTimeout(() => {
        this.configTimer = undefined;
        this.onConnected().catch(() => {});
      }, delay);
      await this.publishAll();
      return;
    }
    if (this.closed || seq !== this.configSeq) return;
    await this.start(raw);
  }

  /** A configuration read or saved: applied at once. */
  async start(raw) {
    if (this.closed) return;
    this.clearTimer('configTimer');
    this.configDelay = CONFIG_RETRY_MIN;
    this.configSeq += 1;
    const previous = this.config;
    const first = !this.configRead;
    const next = normalizeConfig(raw);
    this.config = next;
    this.configRead = true;
    if (first || !sameMirror(previous, next)) {
      this.changeMirror(next, first);
      await this.publishAll();
      return;
    }
    if (previous.interval !== next.interval && this.client && !this.refused) {
      this.nextRead = Math.min(this.nextRead ?? Infinity, this.monotonic() + next.interval);
      this.arm();
    }
    await this.publishAll();
  }

  /** Another address or key: nothing of the previous one is kept. */
  changeMirror(config, first) {
    this.abort.abort();
    this.abort = new AbortController();
    this.reading = undefined;
    this.client = undefined;
    this.last = undefined;
    this.modules = [];
    this.slow = false;
    this.values.clear();
    this.followUps = [];
    this.nextRead = undefined;
    this.screenFailures = 0;
    this.screenRetryAt = undefined;
    this.clearTimer('readTimer');
    // A command waiting for its turn was meant for the previous mirror.
    this.dropWaiting('config_changed');
    if (blockerOf(config)) return;
    const subject = refusalSubject(config.address.url, config.key.value);
    if (first) {
      // The refusal kept in /data applies only to the same key and address.
      this.refused = Boolean(config.key.value) && matchesMark(this.refusalMark, subject);
      this.refusedSubject = this.refused ? subject : undefined;
      if (this.refusalMark && !this.refused) this.forgetRefusal();
    } else if (this.refused && subject !== this.refusedSubject) {
      this.forgetRefusal();
    }
    this.client = new MirrorClient({
      address: config.address,
      key: config.key.value,
      monotonic: this.monotonic,
      describe: (module) => this.identity?.describe(module),
      ...(this.request ? { request: this.request } : {}),
    });
    if (this.refused) this.last = { ok: false, kind: 'key_refused' };
    else this.read();
  }

  forgetRefusal() {
    this.refused = false;
    this.refusedSubject = undefined;
    if (!this.refusalMark) return;
    this.refusalMark = undefined;
    this.saveState();
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    this.abort.abort();
    for (const name of ['readTimer', 'configTimer', 'storeTimer', 'flushTimer']) {
      this.clearTimer(name);
    }
    for (const wait of [...this.waits]) wait.end();
    this.dropWaiting('aborted');
  }

  /** Every command not sent yet. A check under way is no longer the one awaited. */
  dropWaiting(reason) {
    this.check = undefined;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const command of waiting) command.reject(notSent(reason));
    for (const { queue } of Object.values(this.lanes)) {
      for (const job of queue.splice(0)) {
        this.timers.clearTimeout(job.timer);
        job.reject(notSent(reason));
      }
    }
  }

  clearTimer(name) {
    if (this[name] !== undefined) this.timers.clearTimeout(this[name]);
    this[name] = undefined;
  }

  /** A pause ended early by stop(). */
  pause(ms) {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve) => {
      const wait = {
        end: () => {
          this.timers.clearTimeout(timer);
          this.waits.delete(wait);
          resolve();
        },
      };
      const timer = this.timers.setTimeout(wait.end, ms);
      this.waits.add(wait);
    });
  }

  // --- Reading -----------------------------------------------------------------

  /** The next reading: the regular one, or the one a command asked for. */
  arm() {
    this.clearTimer('readTimer');
    if (this.closed || !this.client || this.refused || this.reading) return;
    const due = Math.min(this.nextRead ?? Infinity, ...this.followUps);
    if (due === Infinity) return;
    this.readTimer = this.timers.setTimeout(
      () => {
        this.readTimer = undefined;
        this.read();
      },
      Math.max(0, due - this.monotonic()),
    );
  }

  followUp(delays) {
    if (this.closed || !this.client) return;
    const mono = this.monotonic();
    // The commands of one scene ask for the same readings: one is enough.
    const added = delays.filter((ms) => !this.followUps.some((at) => Math.abs(at - mono - ms) < 1));
    this.followUps = [...this.followUps, ...added.map((ms) => mono + ms)]
      .sort((a, b) => a - b)
      .slice(0, 8);
    this.arm();
  }

  /**
   * One reading (the one under way when there is one). `reading.main` resolves
   * once the modules were read or failed, `reading.all` once everything was.
   * Neither rejects.
   */
  read() {
    if (this.reading) return this.reading;
    this.clearTimer('readTimer');
    const context = { client: this.client, signal: this.abort.signal };
    const started = this.monotonic();
    this.followUps = this.followUps.filter((at) => at > started);
    const reading = {};
    this.reading = reading;
    reading.main = this.readMain(context);
    reading.all = reading.main
      .then((ok) => this.readRest(context, ok))
      .catch((err) => this.logger.error(`Reading failed (${err?.name ?? 'error'})`))
      .finally(() => {
        if (this.reading !== reading) return;
        this.reading = undefined;
        const interval = this.last?.ok
          ? this.config.interval
          : Math.min(this.config.interval, FAILED_INTERVAL_MAX);
        this.nextRead = started + interval;
        this.arm();
      });
    return reading;
  }

  isCurrent({ client, signal }) {
    return !this.closed && client === this.client && !signal.aborted;
  }

  /** The modules. Resolves whether the page of the mirror answered. */
  async readMain(context) {
    const { client, signal } = context;
    const epoch = this.epoch;
    const started = this.monotonic();
    let modules;
    try {
      modules = await client.modules({ timeout: READ_TIMEOUT, signal });
    } catch (err) {
      if (!this.isCurrent(context)) return false;
      this.mainFailed(kindOf(err), err?.status);
      this.publishLater();
      return false;
    }
    if (!this.isCurrent(context)) return false;
    this.last = { ok: true };
    this.slow = this.monotonic() - started > SLOW_PAGE;
    if (this.refused || this.refusalMark) this.forgetRefusal();
    if (epoch === this.epoch) this.applyModules(this.identify(modules));
    else this.followUp([FOLLOW_UP_SOON]);
    this.publishLater();
    return true;
  }

  mainFailed(kind, status) {
    // The test button tried a refused key and something else failed: the key
    // stays refused, and what the button says is this failure.
    this.lastFailure = { kind, status };
    if (this.refused && kind !== 'key_refused') return;
    const before = this.last;
    this.last = { ok: false, kind, status };
    // Nothing of the page holds any more; the screen is read on its own below
    // when the mirror itself answers.
    for (const key of [...this.values.keys()]) {
      if (key !== FEATURES.SCREEN || kind !== 'page_closed') this.values.delete(key);
    }
    if (before?.kind !== kind || before?.status !== status) {
      this.logger.warn(`Mirror not read: ${reasonText(kind, status).en}`);
    }
    if (kind === 'key_refused') {
      this.refused = true;
      this.refusedSubject = refusalSubject(this.config.address.url, this.config.key.value);
      this.refusalMark = refusalMark(this.refusedSubject);
      this.followUps = [];
      this.saveState();
    }
  }

  /** The modules with their keys: none while /data cannot be read. */
  identify(modules, scan = false) {
    // Without marks: read before /data was, read again soon.
    if (!this.identity || modules.some((m) => !m.marks)) {
      return modules.map((m) => ({ ...m, key: undefined }));
    }
    const usedKeys = (this.created()?.features ?? [])
      .map((f) => featureKey(this.gladys, f?.external_id))
      .filter(Boolean);
    const { modules: known, changed } = this.identity.assign(modules, { scan, usedKeys });
    if (changed) this.saveState();
    return known;
  }

  applyModules(modules) {
    this.modules = modules;
    const seen = new Set();
    for (const m of switchable(this.modules)) {
      if (m.hidden === undefined) continue;
      seen.add(m.key);
      this.values.set(m.key, m.hidden ? 0 : 1);
    }
    for (const key of [...this.values.keys()]) {
      if (key.startsWith(MODULE_PREFIX) && !seen.has(key)) this.values.delete(key);
    }
  }

  async readRest(context, pageOk) {
    if (!this.isCurrent(context)) return;
    const { client, signal } = context;
    if (pageOk) {
      const options = { timeout: SECONDARY_TIMEOUT, signal };
      await this.readValue(context, FEATURES.BRIGHTNESS, () => client.brightness(options));
      if (!this.isCurrent(context)) return;
      await this.readValue(context, FEATURES.PRESENCE, () => client.presence(options));
      if (!this.isCurrent(context)) return;
    } else if (this.last?.kind !== 'page_closed') {
      return;
    }
    if (this.screenRetryAt !== undefined && this.screenRetryAt > this.monotonic()) return;
    const read = await this.readValue(context, FEATURES.SCREEN, () =>
      client.screen({ timeout: SCREEN_TIMEOUT, signal }),
    );
    if (!this.isCurrent(context) || read === 'overlap') return;
    this.screenRead(read === 'ok');
    this.publishLater();
  }

  /** ok, unknown (nothing readable) or overlap (a command left meanwhile). */
  async readValue(context, key, ask) {
    const epoch = this.epoch;
    let value;
    try {
      value = await ask();
    } catch {
      value = undefined;
    }
    if (!this.isCurrent(context)) return 'unknown';
    if (epoch !== this.epoch) {
      this.followUp([FOLLOW_UP_SOON]);
      return 'overlap';
    }
    if (value === undefined) this.values.delete(key);
    else this.values.set(key, Number(value));
    this.publishLater();
    return value === undefined ? 'unknown' : 'ok';
  }

  screenRead(ok) {
    if (ok) {
      this.screenFailures = 0;
      this.screenRetryAt = undefined;
      return;
    }
    this.screenFailures += 1;
    const wait = SCREEN_RETRY_MIN * 2 ** Math.min(this.screenFailures - 1, 10);
    this.screenRetryAt = this.monotonic() + Math.min(wait, SCREEN_RETRY_MAX);
  }

  // --- Commands ----------------------------------------------------------------

  /** `work()` alone in its lane, in turn; not started within `wait`: nothing sent. */
  enqueue(lane, work, wait) {
    if (this.closed) return Promise.reject(notSent('aborted'));
    const { queue } = lane;
    if (queue.length >= COMMAND_QUEUE) return Promise.reject(notSent('busy'));
    return new Promise((resolve, reject) => {
      const job = { work, resolve, reject };
      job.timer = this.timers.setTimeout(() => {
        const index = queue.indexOf(job);
        if (index === -1) return;
        queue.splice(index, 1);
        reject(notSent('busy'));
      }, wait);
      queue.push(job);
      this.pump(lane);
    });
  }

  pump(lane) {
    if (lane.busy || this.closed || lane.queue.length === 0) return;
    const job = lane.queue.shift();
    this.timers.clearTimeout(job.timer);
    lane.busy = true;
    this.epoch += 1;
    job
      .work()
      .then(job.resolve, job.reject)
      .finally(() => {
        lane.busy = false;
        this.epoch += 1;
        this.pump(lane);
      });
  }

  /** What prevents any command, checked before the network. */
  blocked() {
    if (this.closed) return notSent('aborted');
    if (!this.configRead) return notSent('config_unread');
    const blocker = blockerOf(this.config);
    if (blocker) return notSent(blocker);
    return this.refused ? notSent('key_refused') : undefined;
  }

  /** The modules right before a command: also proves the page is alive. */
  async checkPage(context, timeout) {
    let modules;
    try {
      modules = await context.client.modules({ timeout, signal: context.signal });
    } catch (err) {
      // The same request as a reading: a refused key is not sent again to know.
      if (this.isCurrent(context) && kindOf(err) === 'key_refused') {
        this.mainFailed('key_refused', err.status);
      }
      throw notSent(kindOf(err), err?.status);
    }
    if (!this.isCurrent(context)) throw notSent('config_changed');
    return this.identify(modules);
  }

  async setValue(externalId, value) {
    const received = this.monotonic();
    const key = featureKey(this.gladys, externalId);
    try {
      const target = this.target(key, value);
      if (key === FEATURES.SCREEN) {
        const work = () => this.runScreen(target, received);
        await this.enqueue(this.lanes.screen, work, COMMAND_WAIT);
      } else {
        await this.askPage(key, target, received);
      }
    } catch (err) {
      const failure = err instanceof CommandFailure ? err : new CommandFailure('unconfirmed');
      this.commandFailed(key, failure);
      throw failure;
    }
  }

  /** The value to send: 0/1, or 0-100 for the brightness. */
  target(key, value) {
    if (key === FEATURES.BRIGHTNESS) {
      if (typeof value !== 'number' || !(value >= 0 && value <= 100)) throw notSent('bad_value');
      return Math.round(value);
    }
    const known = key === FEATURES.SCREEN || key === FEATURES.PRESENCE;
    if (!known && !key?.startsWith(MODULE_PREFIX)) throw notSent('unknown_feature');
    if (value !== 0 && value !== 1) throw notSent('bad_value');
    return value;
  }

  /** The mirror itself answers for the screen, not its page: nothing to check. */
  async runScreen(target, received) {
    const blocked = this.blocked();
    if (blocked) throw blocked;
    const context = { client: this.client, signal: this.abort.signal };
    const { client, signal } = context;
    const command = {
      key: FEATURES.SCREEN,
      target,
      left: () => received + COMMAND_BUDGET - this.monotonic(),
    };
    await this.send(command, (options) => client.setScreen(target === 1, options), signal);
    await this.verify(command, (timeout) => client.screen({ timeout, signal }), context);
  }

  /**
   * A command of the page. The ones of a scene come together: they share one
   * check of the page and the readings that follow, each keeps its own result.
   * Of two commands of one feature not sent yet, only the last one is.
   */
  askPage(key, target, received) {
    const blocked = this.blocked();
    if (blocked) return Promise.reject(blocked);
    if (key.startsWith(MODULE_PREFIX) && !this.identity) {
      return Promise.reject(notSent('state_unread'));
    }
    if (this.pageCommands >= PAGE_COMMANDS) return Promise.reject(notSent('busy'));
    const before = this.waiting.get(key);
    if (before?.target === target) return before.answer;
    before?.reject(notSent('superseded'));
    this.pageCommands += 1;
    const command = { key, target, left: () => received + COMMAND_BUDGET - this.monotonic() };
    command.answer = new Promise((resolve, reject) => {
      Object.assign(command, { resolve, reject });
    }).finally(() => {
      this.pageCommands -= 1;
    });
    this.waiting.set(key, command);
    this.pumpPage();
    return command.answer;
  }

  /** The waiting commands whose feature has no command in flight. */
  checkable(inFlight = this.inFlight) {
    return [...this.waiting.values()].filter((c) => !inFlight.has(c.key));
  }

  pumpPage() {
    if (this.check || this.closed) return;
    for (const command of this.checkable()) {
      if (command.left() >= COMMAND_PRECHECK) continue;
      // It waited too long for the previous command of the same feature.
      this.waiting.delete(command.key);
      command.reject(notSent('busy'));
    }
    if (this.checkable().length === 0) return;
    const blocked = this.blocked();
    if (blocked) {
      this.dropWaiting(blocked.kind);
      return;
    }
    const check = {};
    this.check = check;
    this.runPage(check).catch((err) =>
      this.logger.error(`Commands failed (${err?.name ?? 'error'})`),
    );
  }

  async runPage(check) {
    const context = { client: this.client, signal: this.abort.signal };
    // What this check reads may be older than the effect of a command in flight.
    const inFlight = new Set(this.inFlight);
    this.epoch += 1;
    let modules;
    let failure;
    try {
      modules = await this.checkPage(context, COMMAND_PRECHECK);
    } catch (err) {
      failure = err;
    }
    // Another mirror, or stopped: these commands were answered.
    if (this.check !== check) return;
    this.check = undefined;
    const batch = { context, sends: [], reread: undefined };
    // The commands that came during the check are served by it too.
    for (const command of this.checkable(inFlight)) {
      this.waiting.delete(command.key);
      this.inFlight.add(command.key);
      const done = failure ? Promise.reject(failure) : this.runCommand(command, modules, batch);
      done.then(command.resolve, command.reject).finally(() => {
        this.inFlight.delete(command.key);
        this.epoch += 1;
        this.pumpPage();
      });
    }
    this.pumpPage();
  }

  async runCommand(command, modules, batch) {
    const { key, target } = command;
    const { context } = batch;
    const { client, signal } = context;
    const on = target === 1;
    let send;
    let read;
    if (key === FEATURES.BRIGHTNESS) {
      send = (options) => client.setBrightness(target, options);
      read = (timeout) => client.brightness({ timeout, signal });
    } else if (key === FEATURES.PRESENCE) {
      send = (options) => client.setPresence(on, options);
      read = (timeout) => client.presence({ timeout, signal });
    } else {
      const find = (list) => switchable(list).find((m) => m.key === key);
      const module = find(modules);
      if (!module) throw notSent(this.identity.missing(key, modules));
      if (module.hidden === !on) {
        // Already so: nothing to send, the value read is published again.
        this.confirm(key, target);
        return;
      }
      send = (options) => client.setVisible(module.identifier, on, options);
      read = async (timeout) => {
        const hidden = find(await this.rereadModules(batch, timeout))?.hidden;
        return hidden === undefined ? undefined : !hidden;
      };
    }
    const sent = this.send(command, send, signal);
    batch.sends.push(sent.catch(() => {}));
    await sent;
    await this.verify(command, read, context);
  }

  async send(command, send, signal) {
    const timeout = command.left();
    if (timeout < COMMAND_MIN_SEND) throw notSent('timeout');
    try {
      await send({ timeout, signal });
    } catch (err) {
      if (signal.aborted && !this.closed) {
        throw new CommandFailure(err.notSent ? 'not_sent' : 'unconfirmed', 'config_changed');
      }
      throw sendFailure(err);
    }
  }

  /**
   * The modules read once for every command of the batch that waits for them,
   * after the last command was sent (a slow one is not awaited for long).
   */
  rereadModules(batch, timeout) {
    const until = this.monotonic() + timeout;
    if (batch.reread) {
      batch.reread.until = Math.min(batch.reread.until, until);
      return batch.reread.modules;
    }
    const reread = { until };
    batch.reread = reread;
    reread.modules = (async () => {
      await Promise.race([Promise.all(batch.sends), this.pause(REREAD_GAP)]);
      batch.reread = undefined;
      const { client, signal } = batch.context;
      const left = Math.max(1, reread.until - this.monotonic());
      return this.identify(await client.modules({ timeout: left, signal }));
    })();
    return reread.modules;
  }

  /** Reads until the value is the one asked, within the time left. */
  async verify({ key, target, left }, ask, context) {
    let read;
    let failure = 'timeout';
    for (;;) {
      const timeout = left();
      if (timeout < REREAD_GAP) break;
      try {
        read = await ask(timeout);
        failure = undefined;
      } catch (err) {
        read = undefined;
        failure = kindOf(err);
      }
      if (!this.isCurrent(context)) throw new CommandFailure('unconfirmed', 'config_changed');
      if (read !== undefined && Number(read) === target) {
        this.confirm(key, target);
        return;
      }
      if (REFUSED.has(failure) || left() < REREAD_GAP * 2) break;
      await this.pause(REREAD_GAP);
      if (this.closed) throw new CommandFailure('unconfirmed', 'aborted');
    }
    if (read === undefined) throw new CommandFailure('unconfirmed', failure ?? 'bad_answer');
    this.values.set(key, Number(read));
    throw new CommandFailure('unchanged');
  }

  confirm(key, value) {
    // A reading that began before is older than this value.
    this.epoch += 1;
    this.values.set(key, value);
    if (key === FEATURES.SCREEN) this.screenRead(true);
    // The mirror is back: the rest is read again now, not at the next reading.
    if (!this.last?.ok) this.followUp([FOLLOW_UP_SOON]);
    this.forgetPublished(key);
    this.publishLater();
  }

  /**
   * The switch goes back to the last value read; after an uncertain command
   * nothing is known until the next readings, which come soon.
   */
  commandFailed(key, failure) {
    if (this.closed || key === undefined) return;
    this.logger.warn(`Command not confirmed (${failure.outcome} ${failure.kind ?? ''})`);
    this.forgetPublished(key);
    if (failure.outcome === 'not_sent') {
      if (failure.kind === 'timeout' || failure.kind === 'page_closed') this.followUp([0]);
      else if (NO_ANSWER.has(failure.kind) || REFUSED.has(failure.kind)) {
        this.followUp([FOLLOW_UP_SOON]);
      }
    } else {
      if (failure.outcome === 'unconfirmed') this.values.delete(key);
      if (key === FEATURES.SCREEN) this.screenRetryAt = undefined;
      this.followUp(FOLLOW_UPS);
    }
    this.publishLater();
  }

  /** The scene action: one message in the "alert" module of the mirror. */
  async showMessage(fields = {}) {
    const title = cleanText(fields.title, MESSAGE_LIMITS.title);
    const message = cleanMessage(fields.message, MESSAGE_LIMITS.message);
    if (!message) throw notSent('empty');
    const wanted = Number(fields.duration ?? NaN);
    const seconds =
      Number.isFinite(wanted) && wanted > 0
        ? Math.min(Math.max(wanted, MESSAGE_LIMITS.minSeconds), MESSAGE_LIMITS.maxSeconds)
        : MESSAGE_LIMITS.defaultSeconds;
    const work = async () => {
      const blocked = this.blocked();
      if (blocked) throw blocked;
      const context = { client: this.client, signal: this.abort.signal };
      const modules = await this.checkPage(context, MESSAGE_PRECHECK);
      if (!modules.some((m) => m.name === 'alert')) throw notSent('no_alert');
      try {
        await context.client.showAlert(
          { title, message, seconds: Math.round(seconds) },
          { timeout: MESSAGE_SEND, signal: context.signal },
        );
      } catch (err) {
        throw sendFailure(err);
      }
    };
    await this.enqueue(this.lanes.message, work, MESSAGE_WAIT);
  }

  // --- Publishing --------------------------------------------------------------

  async scan() {
    const blocked = this.blocked();
    if (!blocked && (await this.read().main) && this.modules.length > 0) {
      // The user asked: the modules in doubt get their new switches.
      this.modules = this.identify(this.modules, true);
      this.followUp([FOLLOW_UP_SOON]);
    }
    this.lastDiscovery = undefined;
    await this.publishAll();
  }

  async deviceCreated() {
    this.published.clear();
    this.lastTransport = undefined;
    await this.publishAll();
  }

  /** The button: reads the mirror now, even with a refused key. */
  async testConnection() {
    const blocker = this.configRead ? blockerOf(this.config) : 'config_unread';
    if (blocker) return T.failure(blocker);
    await this.read().all;
    if (this.refused) return T.failure(this.lastFailure.kind, this.lastFailure.status);
    return this.currentStatus()[1];
  }

  currentStatus() {
    const blocker = this.configRead ? blockerOf(this.config) : 'config_unread';
    if (blocker) return [false, T.failure(blocker)];
    if (!this.last) return [false, T.waiting];
    if (!this.last.ok) return [false, T.failure(this.last.kind, this.last.status)];
    const shown = this.modules.filter((m) => m.displayed);
    const notes = {
      screenFails: this.screenFailures > 0,
      slow: this.slow,
      doubt: Boolean(this.identity) && shown.some((m) => !m.key),
    };
    return [true, T.ready(shown.length, notes)];
  }

  stateKind() {
    if (this.last.ok) return 'ok';
    const { kind } = this.last;
    if (REFUSED.has(kind)) return 'refused';
    if (NO_ANSWER.has(kind)) return 'unreachable';
    return kind === 'page_closed' || kind === 'no_remote' ? kind : 'error';
  }

  transport() {
    if (!this.last) return undefined;
    if (this.last.ok) return { transport: DEVICE_TRANSPORTS.LOCAL };
    if (NO_ANSWER.has(this.last.kind)) return { transport: DEVICE_TRANSPORTS.UNREACHABLE };
    const message = reasonText(this.last.kind, this.last.status);
    return { transport: DEVICE_TRANSPORTS.LOCAL, degraded: true, message };
  }

  /** Once for everything known in the same turn (the commands of a scene). */
  publishLater() {
    if (this.publishing) return;
    this.publishing = true;
    Promise.resolve()
      .then(() => {
        this.publishing = false;
        return this.publishAll();
      })
      .catch((err) => this.logger.error(`Publication failed (${err?.name ?? 'error'})`));
  }

  async publishAll() {
    if (this.closed) return;
    await Promise.all([
      this.publishStatus(),
      this.publishDiscovery(),
      this.publishTransport(),
      this.publishStates(),
    ]);
  }

  /** Publishes `value` when it is not the last one published in `slot`. */
  async publishOnce(slot, value, publish) {
    const key = JSON.stringify(value);
    if (key === this[slot]) return;
    this[slot] = key;
    try {
      await publish();
    } catch (err) {
      // Published again with the next reading.
      if (this[slot] === key) this[slot] = undefined;
      this.logger.warn(`${slot} not published (${err?.status ?? err?.name ?? 'error'})`);
    }
  }

  publishStatus() {
    const [connected, message] = this.currentStatus();
    return this.publishOnce('lastStatus', [connected, message], () =>
      this.gladys.setConnectionStatus(connected, message),
    );
  }

  created() {
    const id = deviceIds(this.gladys).device;
    return (this.gladys.devices ?? []).find((d) => d?.external_id === id);
  }

  /** The device, once the modules of this mirror are known. */
  async publishDiscovery() {
    if (this.modules.length === 0) return;
    const device = buildDevice(this.gladys, this.modules, {
      language: this.config.language,
      created: this.created(),
    });
    await this.publishOnce('lastDiscovery', device, () =>
      this.gladys.publishDiscoveredDevices([device]),
    );
  }

  async publishTransport() {
    const transport = this.transport();
    if (!transport || !this.created()) return;
    const entry = { external_id: deviceIds(this.gladys).device, ...transport };
    await this.publishOnce('lastTransport', entry, () => this.gladys.publishTransports([entry]));
  }

  forgetPublished(key) {
    this.published.delete(deviceIds(this.gladys).feature(key));
  }

  /** The states of the features the user has in Gladys, nothing unknown. */
  states() {
    const ids = deviceIds(this.gladys);
    const has = new Set((this.created()?.features ?? []).map((f) => f?.external_id));
    const list = [...this.values].map(([key, state]) => ({
      device_feature_external_id: ids.feature(key),
      state,
    }));
    if (this.last) {
      list.push({
        device_feature_external_id: ids.feature(FEATURES.STATE),
        text: STATE_TEXTS[this.stateKind()][this.config.language],
      });
    }
    return list.filter((s) => has.has(s.device_feature_external_id));
  }

  async publishStates() {
    const mono = this.monotonic();
    const due = this.states().filter((s) => {
      const last = this.published.get(s.device_feature_external_id);
      return !last || last.value !== (s.text ?? s.state) || mono - last.at >= HEARTBEAT;
    });
    if (due.length === 0) return;
    const batch = due.slice(0, Math.min(this.budget.remaining(), LIMITS.statesPerRequest));
    if (batch.length > 0) {
      // Counted before the request: two publications at once never send twice.
      this.budget.record(batch.length);
      const marks = batch.map((s) => {
        const mark = { value: s.text ?? s.state, at: mono };
        this.published.set(s.device_feature_external_id, mark);
        return [s.device_feature_external_id, mark];
      });
      try {
        await this.gladys.publishStates(batch);
      } catch (err) {
        for (const [id, mark] of marks) {
          if (this.published.get(id) === mark) this.published.delete(id);
        }
        this.logger.warn(`${batch.length} state(s) not published (${err?.status ?? 'error'})`);
        return;
      }
    }
    if (batch.length < due.length && this.flushTimer === undefined && !this.closed) {
      this.flushTimer = this.timers.setTimeout(
        () => {
          this.flushTimer = undefined;
          this.publishLater();
        },
        Math.max(1000, this.budget.waitMs()),
      );
    }
  }
}
