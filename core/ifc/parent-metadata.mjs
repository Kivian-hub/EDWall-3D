// Legacy RVM/IFC producer keys used the Russian prefix until Kladis 3D 0.1-beta.
export const LEGACY_PARENT_PREFIX = 'Родитель.';
export const PARENT_PREFIX = 'Parent.';

export function normalizeParentPsets(psets) {
  if (!psets || typeof psets !== 'object' || Array.isArray(psets)) return psets;
  let changed = false;
  const out = {};
  for (const [key, value] of Object.entries(psets)) {
    if (!key.startsWith(LEGACY_PARENT_PREFIX)) { out[key] = value; continue; }
    const nextKey = PARENT_PREFIX + key.slice(LEGACY_PARENT_PREFIX.length);
    if (Object.hasOwn(psets, nextKey) && psets[nextKey] !== value) {
      // Both spellings exist with different values: keep both rather than silently discarding data.
      out[key] = value;
      continue;
    }
    out[nextKey] = value;
    changed = true;
  }
  return changed ? out : psets;
}

export function normalizeElementMeta(meta) {
  if (!meta?.psets) return meta;
  const psets = normalizeParentPsets(meta.psets);
  return psets === meta.psets ? meta : { ...meta, psets };
}

export function normalizeElementMetaMap(map) {
  if (!map || typeof map !== 'object') return map;
  let changed = false;
  const out = {};
  for (const [guid, meta] of Object.entries(map)) {
    const next = normalizeElementMeta(meta);
    if (next !== meta) changed = true;
    out[guid] = next;
  }
  return changed ? out : map;
}

export function normalizeStoredTagAttributes(attributes) {
  const ifc = attributes?.IFC;
  if (!ifc || typeof ifc !== 'object' || Array.isArray(ifc)) return attributes;
  const next = normalizeParentPsets(ifc);
  return next === ifc ? attributes : { ...attributes, IFC: next };
}
