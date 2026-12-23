// -----------------------------------------------------------------------------
// On a real clock (sped up x100): the readings follow the interval, and
// nothing is left armed after stop().
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, within } from './helpers/app.js';
import { fakeMirror } from './helpers/mirror.js';
import { measurePeriod, realClock, spyOn } from './kit/index.mjs';

test('the mirror is read every 30 s when asked so', async (t) => {
  const clock = realClock({ speed: 100 });
  const mirror = fakeMirror({ clock });
  const ctx = makeApp({
    clock,
    mirror,
    config: { address: '192.168.1.50', refresh_interval: '30' },
  });
  t.after(() => {
    ctx.app.stop();
    clock.close();
  });
  const spy = spyOn(ctx.app, 'readMain', clock);
  await within(ctx.gladys.connect());
  await measurePeriod(spy, { count: 5, period: 30_000, max: 60_000 });
  ctx.app.stop();
  const armed = clock.timersSet;
  await clock.sleep(60_000);
  assert.equal(clock.timersSet, armed, 'no timer armed after stop()');
});
