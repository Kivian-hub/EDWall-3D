const ZERO_WIDTH = /^0(?:\.0+)?(?:px)?$/i;

/**
 * Classify a real keyboard-focus snapshot. BODY/HTML are navigation wrappers, not focus targets.
 * outline-style:none hides the outline even when the computed width is non-zero (for example 3px).
 */
export function hasVisibleFocus(snapshot) {
  const tag = String(snapshot?.tagName || snapshot?.tag || '').toUpperCase();
  if (tag === 'BODY' || tag === 'HTML') return false;
  const style = String(snapshot?.outlineStyle || '').toLowerCase();
  const width = String(snapshot?.outlineWidth || '').trim();
  const hasOutline = style !== '' && style !== 'none' && width !== '' && !ZERO_WIDTH.test(width);
  const shadow = String(snapshot?.boxShadow || '').trim().toLowerCase();
  const hasShadow = shadow !== '' && shadow !== 'none';
  return hasOutline || hasShadow;
}
