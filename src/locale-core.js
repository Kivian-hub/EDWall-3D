import { gunzipSync } from 'fflate';
import { locales as packedLocales } from './locales/packed.js';

export function decodePackedJson(encoded) {
  const binary = atob(encoded);
  const compressed = Uint8Array.from(binary, character => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(gunzipSync(compressed)));
}

const decodedLocales = decodePackedJson(packedLocales);

export const LANGUAGE_STORAGE_KEY = 'tectum.language';
export const LEGACY_LANGUAGE_STORAGE_KEY = 'cadlink.language';
export const OLDER_LANGUAGE_STORAGE_KEY = 'synapse.language';
export const LOCALES = { en: decodedLocales.en, ru: decodedLocales.ru };

export function readStoredLanguage(fallback = 'en') {
  try {
    for (const key of [LANGUAGE_STORAGE_KEY, 'kladis.language', LEGACY_LANGUAGE_STORAGE_KEY, OLDER_LANGUAGE_STORAGE_KEY]) {
      const saved = globalThis.localStorage?.getItem?.(key);
      if (saved === 'en' || saved === 'ru') return saved;
    }
  } catch {}
  return fallback;
}

export function formatTranslation(key, lang = 'en', vars = {}) {
  const dict = lang === 'ru' ? LOCALES.ru : LOCALES.en;
  const template = Object.hasOwn(dict, key)
    ? dict[key]
    : Object.hasOwn(LOCALES.en, key)
      ? LOCALES.en[key]
      : key;
  if (!vars || typeof template !== 'string') return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) && vars[name] != null ? String(vars[name]) : match
  );
}