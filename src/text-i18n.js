import { formatTranslation, readStoredLanguage } from './locale-core.js';

// DOM-free translation for workers and Node-side helpers. Main-thread UI uses t() from i18n.js.
export function textT(key, vars = {}) {
  const active = globalThis.document?.documentElement?.lang;
  const language = active === 'en' || active === 'ru' ? active : readStoredLanguage();
  return formatTranslation(key, language, vars);
}
