export function exactTagKey(value) {
  // Reject blank cells without changing the spelling of a nonblank identifier.
  return value.trim() ? value.normalize('NFC') : '';
}
