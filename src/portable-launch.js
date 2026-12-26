// Hub may suggest display preferences for this file launch only.
export function launchOption(key, allowed, location = globalThis.location) {
  if (location?.protocol !== 'file:') return undefined;
  const values = new URLSearchParams(location.search).getAll(key);
  return values.length === 1 && allowed.includes(values[0]) ? values[0] : undefined;
}
