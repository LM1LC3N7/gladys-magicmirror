// -----------------------------------------------------------------------------
// A sliding one-minute window of the states published (Gladys admits 300 per
// minute per integration; what does not fit waits). `now` is monotonic.
// -----------------------------------------------------------------------------

const WINDOW_MS = 60_000;

export class Budget {
  constructor({ perMinute, now }) {
    this.perMinute = perMinute;
    this.now = now;
    this.entries = []; // [at, count]
  }

  prune() {
    const since = this.now() - WINDOW_MS;
    while (this.entries.length > 0 && this.entries[0][0] <= since) this.entries.shift();
  }

  used() {
    this.prune();
    return this.entries.reduce((sum, [, count]) => sum + count, 0);
  }

  remaining() {
    return Math.max(0, this.perMinute - this.used());
  }

  /** When room comes back (ms from now), 0 when there is room now. */
  waitMs() {
    this.prune();
    if (this.remaining() > 0 || this.entries.length === 0) return 0;
    return Math.max(0, this.entries[0][0] + WINDOW_MS - this.now());
  }

  record(count) {
    if (count > 0) this.entries.push([this.now(), count]);
  }
}
