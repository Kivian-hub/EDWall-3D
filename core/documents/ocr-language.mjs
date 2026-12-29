// Similar glyphs can represent distinct equipment codes. Choose the OCR
// alphabet from the catalog before indexing. Never rewrite identifiers.
export function tagLanguage(tags) {
  let latin = false, cyrillic = false;
  for (const {code} of tags) {
    latin ||= /[A-Za-z]/.test(code);
    cyrillic ||= /[А-Яа-яЁё]/.test(code);
    if (latin && cyrillic) break;
  }
  return latin === cyrillic ? 'eng+rus' : latin ? 'eng' : 'rus';
}
