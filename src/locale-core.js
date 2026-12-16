import enLocale from './locales/en.json' with { type: 'json' };
import ruLocale from './locales/ru.json' with { type: 'json' };

export const LANGUAGE_STORAGE_KEY = 'kladis.language';
export const LEGACY_LANGUAGE_STORAGE_KEY = 'cadlink.language';
export const OLDER_LANGUAGE_STORAGE_KEY = 'synapse.language';
export const LOCALES = { en: enLocale, ru: ruLocale };

export function readStoredLanguage() {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY) || localStorage.getItem(LEGACY_LANGUAGE_STORAGE_KEY) || localStorage.getItem(OLDER_LANGUAGE_STORAGE_KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch {}
  return 'en';
}

export function formatTranslation(key, lang = 'en', vars = {}) {
  const dict = lang === 'ru' ? ruLocale : enLocale;
  const template = Object.hasOwn(dict, key)
    ? dict[key]
    : Object.hasOwn(enLocale, key)
      ? enLocale[key]
      : key;
  if (!vars || typeof template !== 'string') return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) && vars[name] != null ? String(vars[name]) : match
  );
}
