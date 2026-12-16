// Compact rail size and persistence are independent of project data.
export function clampCompactCatalogW(px, forDrawer = false, viewport = window.innerWidth) {
  const max = Math.max(200, Math.min(440, Math.round(viewport * (forDrawer ? .92 : .72))));
  return Math.max(170, Math.min(max, Math.round(px)));
}
export function saveCatalogLayout(key,pinCatalog,compactCatalogW) {
  try { localStorage.setItem(key,JSON.stringify({pinCatalog,compactCatalogW})); }
  catch { /* Storage can be disabled for local files. */ }
}
export function readCatalogLayout(key) {
  try {
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if (!saved) return;
    const width=saved.compactCatalogW;
    return {pinned:Boolean(saved.pinCatalog),width:Number.isFinite(width)&&width>=160 ? width : undefined};
  } catch { return null; }
}
