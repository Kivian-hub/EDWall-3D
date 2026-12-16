export function exactTagKey(value) {
  return value.trim().normalize('NFC');
}
