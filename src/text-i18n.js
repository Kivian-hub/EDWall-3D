import { formatTranslation } from './locale-core.js';

// DOM-free translation for workers and Node-side helpers. Main-thread UI uses t() from i18n.js.
export function textT(key, vars = {}) {
  let language = '';
  try { const saved = globalThis.localStorage?.getItem?.('tectum.language'); if (saved === 'en' || saved === 'ru') language = saved; } catch {}
  if (!language) {
    try { if (typeof document !== 'undefined' && (document.documentElement?.lang === 'en' || document.documentElement?.lang === 'ru')) language = document.documentElement.lang; } catch {}
  }
  return formatTranslation(key, language || 'ru', vars);
}
