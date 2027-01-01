export const appearanceKey = 'edwall-3d-atlas-appearance';
export const interfaceKey = 'edwall.interface.v1';
export const interfaces = ['atlas', 'eims', 'studio'];
const legacyThemeKey = '3d-portal-theme';
const legacyOptionsKey = '3d-portal-appearance';
const version = 1;

const ordinary = new Map(Object.entries({
  light: 'light', sky: 'light', sand: 'light', mint: 'light',
  dark: 'dark', ocean: 'dark', ember: 'dark', forest: 'dark'
}));
const special = new Map(Object.entries({
  matrix: 'dark', fallout: 'dark', pixel8: 'dark', pixel16: 'dark',
  xp: 'light', win95: 'light', macos: 'light', ipados: 'light'
}));
export const modes = ['auto', 'light', 'dark'];

function read(storage, key, decode) {
  try {
    return decode(storage.getItem(key));
  } catch {
    return null;
  }
}

export function readInterface(storage, fallback = 'atlas') {
  const value = read(storage, interfaceKey, text => text);
  return interfaces.includes(value) ? value : fallback;
}

export function saveInterface(storage, value) {
  if (!interfaces.includes(value)) return false;
  try {
    storage.setItem(interfaceKey, value);
    return true;
  } catch {
    return false;
  }
}

export function loadAppearance(storage) {
  const saved = read(storage, appearanceKey, JSON.parse);
  if (saved?.version === version && modes.includes(saved.mode) && typeof saved.background === 'boolean') {
    return { preference: { mode: saved.mode, background: saved.background }, needsSave: false };
  }
  const legacy = read(storage, legacyThemeKey, value => value);
  const options = read(storage, legacyOptionsKey, JSON.parse);
  const tone = options?.tone;
  const specialTone = tone === 'light' || tone === 'dark' ? tone : special.get(legacy);
  const mode = ordinary.get(legacy) ?? (special.has(legacy) ? specialTone : legacy === 'auto' || !legacy ? 'auto' : 'light');
  return { preference: { mode, background: options?.background !== false }, needsSave: true };
}

export function saveAppearance(storage, preference) {
  try {
    storage.setItem(appearanceKey, JSON.stringify({ version, ...preference }));
    return true;
  } catch {
    return false;
  }
}
