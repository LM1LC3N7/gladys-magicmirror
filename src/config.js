// -----------------------------------------------------------------------------
// The configuration saved in Gladys -> what the app uses (pure).
// -----------------------------------------------------------------------------

import { DEFAULT_PORT, INTERVALS } from './constants.js';

/** Mirrors the `default` of the manifest (test/manifest.test.js). */
export const DEFAULT_CONFIG = Object.freeze({ refresh_interval: '60', language: 'fr' });

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * "192.168.1.50", "mirror.lan:8081", "https://mirror.lan/prefix" ->
 * { secure, host, port, prefix, url }, or undefined when it is not one. Port
 * 8080 (the one of MagicMirror²) unless typed.
 */
export function parseAddress(value) {
  const raw = text(value);
  if (!raw || raw.length > 300 || /[\s\\]/.test(raw)) return undefined;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  if (scheme && !/^https?$/i.test(scheme[1])) return undefined;
  const full = scheme ? raw : `http://${raw}`;
  let url;
  try {
    url = new URL(full);
  } catch {
    return undefined;
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash) return undefined;
  if (/[?#@]/.test(raw)) return undefined;
  // URL drops a port equal to the default of the scheme: read it from the text.
  const authority = full.replace(/^[a-z]+:\/\//i, '').split('/')[0];
  const typed = /:(\d{1,5})$/.exec(authority.replace(/^\[[^\]]*\]/, ''));
  const port = typed ? Number(typed[1]) : DEFAULT_PORT;
  if (port < 1 || port > 65_535) return undefined;
  const secure = url.protocol === 'https:';
  const prefix = url.pathname.replace(/\/+$/, '');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return {
    secure,
    host,
    port,
    prefix,
    url: `${url.protocol}//${url.hostname}:${port}${prefix}`,
  };
}

/** `error` instead of a value when the key cannot be one (never the key itself). */
export function parseKey(value) {
  const key = text(value);
  if (!key) return { value: '' };
  if (key.length > 512 || !/^[\x21-\x7e]+$/.test(key)) return { value: '', error: 'bad_key' };
  return { value: key };
}

export function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const interval = String(source.refresh_interval ?? '');
  return {
    addressTyped: text(source.address) !== '',
    address: parseAddress(source.address),
    key: parseKey(source.api_key),
    interval:
      Number(INTERVALS.includes(interval) ? interval : DEFAULT_CONFIG.refresh_interval) * 1000,
    language: source.language === 'en' ? 'en' : 'fr',
  };
}

/** Why nothing can be asked to the mirror yet, or undefined. */
export function blockerOf(config) {
  if (!config.addressTyped) return 'no_address';
  if (!config.address) return 'bad_address';
  return config.key.error;
}

/** The same mirror, reached the same way. */
export const sameMirror = (a, b) =>
  a.addressTyped === b.addressTyped &&
  a.address?.url === b.address?.url &&
  a.key.value === b.key.value &&
  a.key.error === b.key.error;
