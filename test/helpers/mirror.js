// A fake MagicMirror² with MMM-Remote-Control. Its answers are the ones
// recorded on a real local MagicMirror² 2.38.0 with MMM-Remote-Control 6.3.0.

import { HttpError } from '../../src/http.js';

/** Built at run time: nothing in the repository looks like a real key. */
export const KEY = ['mirror', 'test', 'key'].join('-');
export const OTHER_KEY = ['another', 'mirror', 'key'].join('-');
/** A secret of another module of the mirror: must never come out. */
export const FOREIGN = ['weather', 'app', 'id', 'secret'].join('-');

export const answer = (status, body) => ({
  status,
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
});
export const PAGE_CLOSED = {
  success: false,
  status: 'error',
  reason: 'unknown',
  info: 'Not connected to the MagicMirror² frontend. Open or refresh a browser pointing at the mirror.',
};
export const WRONG_KEY = { success: false, message: 'Unauthorized: Wrong API Key Provided!' };
export const NO_KEY = {
  success: false,
  message: 'Forbidden: API Key Not Provided! Pass it as header (Authorization: apiKey YOUR_KEY).',
};
export const NOT_ALLOWED =
  'This device is not allowed to access your mirror. <br> Please check your config.js or config.js.sample to change this.';

export const failure = (code, sent = true) => new HttpError(code, code, { notSent: !sent });

export const mod = (index, name, extra = {}) => ({
  index,
  identifier: `module_${index}_${name}`,
  name,
  position: 'top_left',
  hidden: false,
  config: { appid: FOREIGN },
  ...extra,
});

/**
 * `request` has the signature of httpRequest. `clock` gives the delays.
 * - `on(call)` may give an answer, an Error, or undefined (the usual answer);
 * - `delay(call)`: ms before the answer; the timeout and the signal apply;
 * - `page`: 'open', 'closed' (never opened) or 'gone' (last data after 3 s);
 * - `frozen`: commands are accepted and change nothing.
 */
export function fakeMirror({ clock, key = '' } = {}) {
  const m = {
    key,
    page: 'open',
    frozen: false,
    modules: [
      mod(0, 'alert', { position: undefined }),
      mod(1, 'clock'),
      mod(2, 'compliments'),
      mod(3, 'clock', { header: 'UTC' }),
      mod(4, 'MMM-Remote-Control', { position: undefined }),
    ],
    brightness: 100,
    presence: undefined,
    monitor: 'on',
    alerts: [],
    /** { at, line ('GET /api/module'), key, json, target }. */
    calls: [],
    on: undefined,
    delay: undefined,
    count: (match) =>
      m.calls.filter((c) => (match instanceof RegExp ? match.test(c.line) : c.line === match))
        .length,
    async request(target, { method, path, key: sentKey, body, timeout, signal }) {
      const call = {
        at: clock.monotonic(),
        line: `${method} ${path}`,
        key: sentKey,
        json: body ? JSON.parse(body.toString('utf8')) : undefined,
        target,
        timeout,
      };
      m.calls.push(call);
      if (signal?.aborted) throw failure('aborted', false);
      const given = m.on?.(call);
      const isPage = /module|brightness/.test(path);
      const wait = m.delay?.(call) ?? (isPage && m.page !== 'open' ? 3000 : 0);
      if (wait > 0) await hold(clock, Math.min(wait, timeout), signal);
      if (wait >= timeout) throw failure('timeout');
      if (given instanceof Error) throw given;
      if (given) return given;
      return m.reply(call);
    },
    reply(call) {
      if (m.key && !call.key) return answer(403, NO_KEY);
      if (m.key && call.key !== m.key) return answer(401, WRONG_KEY);
      const { line } = call;
      if (m.page === 'closed' && /module|brightness/.test(line)) return answer(400, PAGE_CLOSED);
      if (line === 'GET /api/module') return answer(200, { success: true, data: m.modules });
      if (line === 'GET /api/brightness') {
        return answer(200, { success: true, result: m.brightness });
      }
      if (line === 'GET /api/userpresence') {
        return answer(200, { success: true, result: m.presence });
      }
      if (line === 'GET /api/monitor') {
        return m.monitor === 'unknown'
          ? answer(400, { success: false, monitor: 'unknown' })
          : answer(200, { success: true, monitor: m.monitor });
      }
      if (line === 'POST /api/module/alert/showalert') {
        m.alerts.push(call.json);
        return answer(200, { success: true });
      }
      if (!m.frozen) m.apply(line);
      return answer(200, { success: true });
    },
    apply(line) {
      const [, id, verb] = /^GET \/api\/module\/([^/]+)\/(show|hide)$/.exec(line) ?? [];
      if (id) m.modules.find((x) => x.identifier === id).hidden = verb === 'hide';
      const [, bright] = /^GET \/api\/brightness\/(\d+)$/.exec(line) ?? [];
      if (bright) m.brightness = Number(bright);
      const [, present] = /^GET \/api\/userpresence\/(true|false)$/.exec(line) ?? [];
      if (present) m.presence = present === 'true';
      const [, screen] = /^GET \/api\/monitor\/(on|off)$/.exec(line) ?? [];
      if (screen) m.monitor = screen;
    },
  };
  return m;
}

function hold(clock, ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = clock.timers.setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clock.timers.clearTimeout(timer);
        reject(failure('aborted'));
      },
      { once: true },
    );
  });
}
