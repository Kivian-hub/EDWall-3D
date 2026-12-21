// Typography variations in engineering codes. Script and digits carry identity.
export function searchToken(value) {
  return String(value ?? '').normalize('NFC').toLocaleLowerCase('ru').replace(/[‐‑‒–—−]/g, '-').trim();
}
