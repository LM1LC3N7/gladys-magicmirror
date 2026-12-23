// -----------------------------------------------------------------------------
// The mirror -> one Gladys device and its features (pure).
//
// One switch per module with a position on the mirror (the others show
// nothing). Its external id comes from the NAME of the module and its rank
// among the modules of the same name, never from its place in the
// configuration (`module_3_clock`), which moves when a module is added.
//
// `switch/dimmer` has no unit in the core: the brightness carries its "%" in
// its name.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as C,
  DEVICE_FEATURE_TYPES as T,
} from '@gladysassistant/integration-sdk';
import { DEVICE, FEATURES, LIMITS, MODULE_PREFIX } from './constants.js';
import { FEATURE_NAMES } from './i18n.js';
import { cut } from './text.js';

const command = { read_only: false, has_feedback: true, min: 0 };

const SWITCH = { category: C.SWITCH, type: T.SWITCH.BINARY, max: 1, ...command };

const SPECS = {
  [FEATURES.STATE]: {
    category: C.TEXT,
    type: T.TEXT.TEXT,
    min: 0,
    max: 0,
    read_only: true,
    has_feedback: false,
    keep_history: false,
  },
  [FEATURES.SCREEN]: { ...SWITCH, keep_history: true },
  [FEATURES.BRIGHTNESS]: {
    category: C.SWITCH,
    type: T.SWITCH.DIMMER,
    max: 100,
    ...command,
    keep_history: true,
  },
  [FEATURES.PRESENCE]: { ...SWITCH, keep_history: true },
};

const slugOf = (name) =>
  name
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, LIMITS.name) || 'module';

/**
 * The modules with their feature key: `visible-clock`, `visible-clock.2`...
 * The rank counts every module of the name, shown or not; "." never comes from
 * a name, so two modules never share a key.
 */
export function withKeys(modules) {
  const ranks = new Map();
  return modules.map((m) => {
    const slug = slugOf(m.name);
    const rank = (ranks.get(slug) ?? 0) + 1;
    ranks.set(slug, rank);
    return { ...m, rank, key: `${MODULE_PREFIX}${slug}${rank > 1 ? `.${rank}` : ''}` };
  });
}

export const shownModules = (modules) =>
  modules.filter((m) => m.displayed).slice(0, LIMITS.moduleFeatures);

export const deviceIds = (gladys) => gladys.externalIds(DEVICE.type, DEVICE.id);

/** The key of a feature of our device (`screen`, `visible-clock.2`), or undefined. */
export function featureKey(gladys, externalId) {
  const prefix = deviceIds(gladys).feature('');
  const text = String(externalId ?? '');
  return text.startsWith(prefix) && text.length > prefix.length
    ? text.slice(prefix.length)
    : undefined;
}

function moduleName(m, language) {
  const detail = m.header && m.header !== m.name ? ` (${m.header})` : '';
  const rank = m.rank > 1 ? ` ${m.rank}` : '';
  return cut(`${FEATURE_NAMES.module[language]} ${m.name}${rank}${detail}`, 100);
}

/**
 * `created` (the device as Gladys has it) adds back any feature this list
 * would not have (a module removed from the mirror since): a device published
 * again never loses a feature.
 */
export function buildDevice(gladys, modules, { language, created }) {
  const ids = deviceIds(gladys);
  const features = Object.entries(SPECS).map(([key, spec]) => ({
    name: FEATURE_NAMES[key][language],
    external_id: ids.feature(key),
    ...spec,
  }));
  for (const m of shownModules(modules)) {
    features.push({
      name: moduleName(m, language),
      external_id: ids.feature(m.key),
      ...SWITCH,
      keep_history: false,
    });
  }
  const known = new Set(features.map((f) => f.external_id));
  for (const f of Array.isArray(created?.features) ? created.features : []) {
    if (f && typeof f.external_id === 'string' && !known.has(f.external_id)) {
      known.add(f.external_id);
      features.push({ ...f });
    }
  }
  return {
    name: 'MagicMirror',
    external_id: ids.device,
    model: 'MagicMirror²',
    should_poll: false,
    params: [],
    features,
  };
}
