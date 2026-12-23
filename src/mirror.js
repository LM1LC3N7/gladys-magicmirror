// -----------------------------------------------------------------------------
// The API of MMM-Remote-Control, the third-party module of MagicMirror² this
// integration needs. MagicMirror² itself has no such API.
//
// ROUTES is the whole list of what can be asked. MMM-Remote-Control can also
// restart or stop the mirror and its computer, run commands, install and
// update modules and rewrite the configuration: none of these routes exist
// here, and `checkRoute` refuses any path outside the list before the network.
// -----------------------------------------------------------------------------

import { LIMITS, STALE_AFTER } from './constants.js';
import { HttpError, httpRequest } from './http.js';
import { cleanText } from './text.js';

export const ROUTES = Object.freeze({
  modules: { method: 'GET', path: () => '/api/module' },
  brightness: { method: 'GET', path: () => '/api/brightness' },
  presence: { method: 'GET', path: () => '/api/userpresence' },
  screen: { method: 'GET', path: () => '/api/monitor' },
  setVisible: {
    method: 'GET',
    path: ({ identifier, visible }) =>
      `/api/module/${encodeURIComponent(identifier)}/${visible ? 'show' : 'hide'}`,
  },
  setBrightness: { method: 'GET', path: ({ value }) => `/api/brightness/${value}` },
  setPresence: { method: 'GET', path: ({ on }) => `/api/userpresence/${on ? 'true' : 'false'}` },
  setScreen: { method: 'GET', path: ({ on }) => `/api/monitor/${on ? 'on' : 'off'}` },
  showAlert: { method: 'POST', path: () => '/api/module/alert/showalert' },
});

const ALLOWED = [
  /^GET \/api\/module$/,
  /^GET \/api\/module\/module_\d{1,4}_[\w%.~!'()*-]{1,600}\/(?:show|hide)$/,
  /^GET \/api\/brightness(?:\/(?:\d|[1-9]\d|100))?$/,
  /^GET \/api\/userpresence(?:\/(?:true|false))?$/,
  /^GET \/api\/monitor(?:\/(?:on|off))?$/,
  /^POST \/api\/module\/alert\/showalert$/,
];

/**
 * A "." or ".." segment, encoded any number of times: whatever lies between
 * Gladys and the mirror (a reverse proxy) could resolve it to another route.
 * A "/" alone is fine: MagicMirror² names a module of a subfolder so.
 */
export function hasDotSegment(text) {
  let decoded = text;
  for (;;) {
    if (decoded.split(/[/\\]/).some((part) => part === '.' || part === '..')) return true;
    const next = decoded.replace(/%(2e|2f|5c|25)/gi, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    if (next === decoded) return false;
    decoded = next;
  }
}

export function checkRoute(method, path) {
  if (hasDotSegment(path)) throw new MirrorError('route', { notSent: true });
  if (!ALLOWED.some((pattern) => pattern.test(`${method} ${path}`))) {
    throw new MirrorError('route', { notSent: true });
  }
}

/**
 * `kind`: key_refused, key_needed, not_allowed, no_remote, page_closed,
 * redirect, http (with `status`), rejected (the mirror says it did not do it),
 * or a code of http.js. `answered`: the mirror gave a readable refusal.
 */
export class MirrorError extends Error {
  constructor(kind, { status, notSent = false, answered = false } = {}) {
    super(status ? `${kind} (HTTP ${status})` : kind);
    this.name = 'MirrorError';
    this.kind = kind;
    this.status = status;
    this.notSent = notSent;
    this.answered = answered;
  }
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function parseJson(body) {
  try {
    const json = JSON.parse(body.toString('utf8'));
    return isObject(json) ? json : undefined;
  } catch {
    return undefined;
  }
}

/** The JSON of a success, or a MirrorError. `keySent`: a key left with the request. */
export function interpret({ status, body }, keySent) {
  const json = parseJson(body);
  if (status >= 200 && status < 300) {
    if (json?.success === true) return json;
    if (json?.success === false) throw new MirrorError('rejected', { status, answered: true });
    throw new MirrorError('bad_answer', { status });
  }
  if (status >= 300 && status < 400) throw new MirrorError('redirect', { status, answered: true });
  const refused = { status, answered: true };
  const said = typeof json?.message === 'string' ? json.message : '';
  if (status === 401) throw new MirrorError(keySent ? 'key_refused' : 'key_needed', refused);
  if (status === 403) {
    if (/api key not provided/i.test(said)) throw new MirrorError('key_needed', refused);
    // MagicMirror² itself (ipWhitelist) answers in plain text.
    if (/not allowed to access your mirror/i.test(body.subarray(0, 2000).toString('utf8'))) {
      throw new MirrorError('not_allowed', refused);
    }
    throw new MirrorError('http', refused);
  }
  if (status === 404) throw new MirrorError('no_remote', refused);
  if (typeof json?.info === 'string' && /not connected to the magicmirror/i.test(json.info)) {
    throw new MirrorError('page_closed', refused);
  }
  if (json?.success === false) throw new MirrorError('rejected', refused);
  throw new MirrorError('http', refused);
}

/**
 * The modules of the answer, rebuilt with the only fields used: the answer
 * also carries the whole configuration of each module (their own keys and
 * passwords included), dropped here once `describe` made its marks
 * (src/identity.js).
 */
export function readModuleList(json, describe = () => undefined) {
  if (!Array.isArray(json.data)) throw new MirrorError('bad_answer');
  const list = [];
  for (const m of json.data.slice(0, LIMITS.modules)) {
    if (!isObject(m) || typeof m.name !== 'string' || typeof m.identifier !== 'string') continue;
    const name = cleanText(m.name, 100);
    if (!name || !/^module_\d{1,4}_/.test(m.identifier) || m.identifier.length > 200) continue;
    if (hasDotSegment(m.identifier)) continue;
    list.push({
      identifier: m.identifier,
      name,
      header: typeof m.header === 'string' ? cleanText(m.header.slice(0, 200), 40, true) : '',
      displayed: typeof m.position === 'string' && m.position !== '',
      hidden: typeof m.hidden === 'boolean' ? m.hidden : undefined,
      marks: describe(m),
    });
  }
  return list;
}

export class MirrorClient {
  /**
   * @param {{ address: object, key: string, request?: Function, monotonic: () => number,
   *   describe?: (module: object) => object | undefined }} o
   */
  constructor({ address, key, request = httpRequest, monotonic, describe }) {
    this.address = address;
    this.key = key;
    this.request = request;
    this.monotonic = monotonic;
    this.describe = describe;
  }

  async call(route, { timeout, signal, body, ...params }) {
    const { method, path } = ROUTES[route];
    const target = path(params);
    checkRoute(method, target);
    const started = this.monotonic();
    let answer;
    try {
      answer = await this.request(this.address, {
        method,
        path: `${this.address.prefix}${target}`,
        key: this.key,
        body: body ? Buffer.from(JSON.stringify(body), 'utf8') : undefined,
        timeout,
        maxBytes: LIMITS.answerBytes,
        signal,
      });
    } catch (err) {
      if (err instanceof HttpError) throw new MirrorError(err.code, { notSent: err.notSent });
      throw new MirrorError('unreachable');
    }
    return {
      json: interpret(answer, Boolean(this.key)),
      late: this.monotonic() - started >= STALE_AFTER,
    };
  }

  /** What only the page of the mirror knows: an answer it did not give is not one. */
  async fromPage(route, options) {
    const { json, late } = await this.call(route, options);
    if (late) throw new MirrorError('page_closed', { answered: true });
    return json;
  }

  async modules(options) {
    return readModuleList(await this.fromPage('modules', options), this.describe);
  }

  /** 0-100, or undefined. */
  async brightness(options) {
    const { result } = await this.fromPage('brightness', options);
    return Number.isInteger(result) && result >= 0 && result <= 100 ? result : undefined;
  }

  /** true, false, or undefined until something told the mirror. */
  async presence(options) {
    const { result } = (await this.call('presence', options)).json;
    return typeof result === 'boolean' ? result : undefined;
  }

  /** true (on), false (off), or undefined. The mirror itself answers, not its page. */
  async screen(options) {
    const { monitor } = (await this.call('screen', options)).json;
    return monitor === 'on' ? true : monitor === 'off' ? false : undefined;
  }

  setVisible(identifier, visible, options) {
    return this.call('setVisible', { ...options, identifier, visible });
  }

  setBrightness(value, options) {
    return this.call('setBrightness', { ...options, value });
  }

  setPresence(on, options) {
    return this.call('setPresence', { ...options, on });
  }

  setScreen(on, options) {
    return this.call('setScreen', { ...options, on });
  }

  /** `titleType`/`messageType` "text": the mirror would otherwise render HTML. */
  showAlert({ title, message, seconds }, options) {
    return this.call('showAlert', {
      ...options,
      body: {
        title,
        message,
        timer: seconds * 1000,
        titleType: 'text',
        messageType: 'text',
      },
    });
  }
}
