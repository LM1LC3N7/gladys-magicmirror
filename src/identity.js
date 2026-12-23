// -----------------------------------------------------------------------------
// Which module of the mirror a switch stands for.
//
// The mirror gives its modules no lasting identifier: `module_3_clock` is a
// place in its configuration, and moves when a module is added or removed. A
// module alone of its name is known by this name. Between several modules of
// one name, only their header, position and configuration tell them apart.
//
// The key of a switch is `visible-<name>`, then `.2`, `.3`... A number stays
// with the module that got it and is never given to another one: when what
// the mirror shows does not say which module a key stands for, the key stands
// for none (commands are refused) until the user scans, and the modules in
// doubt then get new numbers.
//
// Kept in /data: per name, the numbers given and, for each, three 16-bit marks
// (HMAC-SHA256 with a random salt, truncated) of the header, the position and
// the configuration. The configuration of a module may hold its own keys: it
// is only read to compute its mark.
// -----------------------------------------------------------------------------

import { createHmac, randomBytes } from 'node:crypto';
import { LIMITS, MODULE_PREFIX } from './constants.js';

export const slugOf = (name) =>
  name
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.name) || 'module';

/** "." never comes from a name: two modules never share a key. */
const keyOf = (slug, n) => `${MODULE_PREFIX}${slug}${n > 1 ? `.${n}` : ''}`;

/** `visible-clock.2` -> { slug: 'clock', n: 2 }, or undefined. */
function parseKey(key) {
  const [, slug, n] = /^visible-([\w-]+)(?:\.([1-9]\d{0,8}))?$/.exec(key) ?? [];
  return slug && { slug, n: Number(n ?? 1) };
}

const isMark = (value) => typeof value === 'string' && /^[0-9a-f]{4}$/.test(value);
const isCount = (n) => Number.isInteger(n) && n >= 1 && n <= 1e9;
const sameMarks = (a, b) =>
  a.header === b.header && a.position === b.position && a.config === b.config;

/** The names kept in /data, or none when they are not ours. */
function readNames(saved) {
  const names = new Map();
  if (!Array.isArray(saved)) return names;
  for (const { name, next, list } of saved.map((x) => x ?? {})) {
    const valid =
      typeof name === 'string' &&
      slugOf(name) === name &&
      isCount(next) &&
      Array.isArray(list) &&
      list.every(
        (e) =>
          isCount(e?.n) &&
          e.n < next &&
          (e.header === '' || isMark(e.header)) &&
          isMark(e.position) &&
          isMark(e.config),
      );
    if (!valid) return new Map();
    const entries = list.map(({ n, header, position, config }) => ({
      n,
      marks: { header, position, config },
    }));
    names.set(name, { next, list: entries });
  }
  return names;
}

/**
 * Entries -> modules of one name (Map), only where there is no doubt:
 * 1. the same header, position and configuration, as many times on both sides;
 * 2. else the same header or the same configuration, when nothing else left on
 *    either side could be the one meant.
 */
function match(entries, modules) {
  const found = new Map();
  const leftEntries = () => entries.filter((e) => !found.has(e));
  const leftModules = () => {
    const taken = new Set(found.values());
    return modules.filter((m) => !taken.has(m));
  };
  for (const entry of entries) {
    const twins = entries.filter((e) => sameMarks(e.marks, entry.marks));
    const same = modules.filter((m) => sameMarks(m.marks, entry.marks));
    if (twins.length === same.length) found.set(entry, same[twins.indexOf(entry)]);
  }
  const alike = (e, m) =>
    (e.marks.header !== '' && e.marks.header === m.marks.header) ||
    e.marks.config === m.marks.config;
  const possible = (e, m) => alike(e, m) || e.marks.position === m.marks.position;
  const restEntries = leftEntries();
  const restModules = leftModules();
  for (const e of restEntries) {
    const candidates = restModules.filter((m) => possible(e, m));
    const [m] = candidates;
    if (candidates.length !== 1 || !alike(e, m)) continue;
    if (restEntries.filter((other) => possible(other, m)).length === 1) found.set(e, m);
  }
  return found;
}

export class Identity {
  /** @param {unknown} saved what `data()` gave before, from /data */
  constructor(saved) {
    const ours = /^[0-9a-f]{32}$/.test(saved?.salt ?? '');
    this.salt = ours ? saved.salt : randomBytes(16).toString('hex');
    this.names = ours ? readNames(saved.names) : new Map();
  }

  data() {
    return {
      salt: this.salt,
      names: [...this.names].map(([name, { next, list }]) => ({
        name,
        next,
        list: list.map(({ n, marks }) => ({ n, ...marks })),
      })),
    };
  }

  mark(label, text) {
    return createHmac('sha256', Buffer.from(this.salt, 'hex'))
      .update(`${label}\n${text}`, 'utf8')
      .digest('hex')
      .slice(0, 4);
  }

  /** The marks of a module as the mirror gives it. */
  describe({ name, header, position, config }) {
    return {
      header: typeof header === 'string' && header ? this.mark('header', `${name}\n${header}`) : '',
      position: this.mark('position', String(position ?? '')),
      config: this.mark('config', `${name}\n${JSON.stringify(config ?? null)}`),
    };
  }

  /**
   * The modules with their number and key (none when in doubt). `scan`: the
   * user asked, the modules in doubt get new numbers. `usedKeys`: the keys the
   * device has in Gladys, never given again when /data was lost.
   * @returns {{ modules: object[], changed: boolean }} changed: to be saved
   */
  assign(modules, { scan = false, usedKeys = [] } = {}) {
    const before = JSON.stringify(this.data());
    const groups = new Map();
    for (const m of modules) {
      const slug = slugOf(m.name);
      groups.set(slug, [...(groups.get(slug) ?? []), m]);
    }
    const numbers = new Map();
    for (const [slug, group] of groups) {
      const known = this.names.get(slug) ?? this.newName(slug, group, usedKeys);
      if (known) this.assignName(known, group, scan, numbers);
    }
    return {
      modules: modules.map((m) => {
        const n = numbers.get(m);
        return { ...m, n, key: n && keyOf(slugOf(m.name), n) };
      }),
      changed: JSON.stringify(this.data()) !== before,
    };
  }

  newName(slug, group, usedKeys) {
    if (this.names.size >= LIMITS.moduleNames) return undefined;
    const used = usedKeys.map(parseKey).filter((k) => k?.slug === slug);
    const highest = Math.max(0, ...used.map((k) => k.n));
    // A name alone keeps its key; several, and nothing says which one had it.
    const next = highest === 1 && group.length === 1 ? 1 : highest + 1;
    const known = { next, list: [] };
    this.names.set(slug, known);
    return known;
  }

  assignName(known, group, scan, numbers) {
    const alone = known.next === 2 && known.list.length === 1 && group.length === 1;
    const found = alone ? new Map([[known.list[0], group[0]]]) : match(known.list, group);
    for (const [entry, m] of found) {
      entry.marks = m.marks;
      numbers.set(m, entry.n);
    }
    const fresh = group.filter((m) => !numbers.has(m));
    if (fresh.length === 0) return;
    if (found.size < known.list.length) {
      if (!scan) return;
      known.list = known.list.filter((e) => found.has(e));
    }
    for (const m of fresh) {
      known.list.push({ n: known.next, marks: m.marks });
      numbers.set(m, known.next);
      known.next += 1;
    }
  }

  /** Why `key` stands for none of `modules` (given by `assign`). */
  missing(key, modules) {
    const parsed = parseKey(key);
    const known = this.names.get(parsed?.slug);
    const group = modules.filter((m) => slugOf(m.name) === parsed?.slug);
    const listed = known?.list.some((e) => e.n === parsed.n);
    if (group.length === 0 || group.some((m) => m.key === key)) return 'module_gone';
    return listed && group.every((m) => m.key) ? 'module_gone' : 'module_changed';
  }
}
