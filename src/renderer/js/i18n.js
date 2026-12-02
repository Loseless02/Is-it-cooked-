// Tiny translation layer. Dictionaries are plain objects; leaves are strings, arrays or functions
// (functions take the values to fill in, so every language can handle its own grammar).
import en from './i18n/en.js';
import tr from './i18n/tr.js';
import de from './i18n/de.js';

export const LANGS = { en, tr, de };
const STORE_KEY = 'iic.lang';

function initialLang() {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved && LANGS[saved]) return saved;
  } catch {}
  const sys = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return LANGS[sys] ? sys : 'en';
}

let current = initialLang();
const listeners = new Set();
document.documentElement.lang = current;

export const getLang = () => current;
export const locale = () => LANGS[current].meta.locale;

export function setLang(lang) {
  if (!LANGS[lang] || lang === current) return;
  current = lang;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(STORE_KEY, lang);
  } catch {}
  for (const fn of listeners) fn(lang);
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function lookup(dict, key) {
  let v = dict;
  for (const part of key.split('.')) {
    if (v == null) return undefined;
    v = v[part];
  }
  return v;
}

// t('verdict.overall') → string; t('units.seconds', 5) → calls the function with 5.
// Falls back to English, then to the key itself, so a missing text is visible but never crashes.
export function t(key, ...args) {
  let v = lookup(LANGS[current], key);
  if (v === undefined) v = lookup(en, key);
  if (v === undefined) return key;
  return typeof v === 'function' ? v(...args) : v;
}
