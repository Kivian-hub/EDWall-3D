export const VIEWER_SIDES = Object.freeze([10, 20, 40]);
export const VIEWER_MODES = Object.freeze(['context', 'isolate', 'overview']);
export const VIEWER_VIEWS = Object.freeze(['iso', 'top', 'front', 'right']);
export const VIEWER_OPACITY_MIN = 6;
export const VIEWER_OPACITY_MAX = 80;
export const VIEWER_STATE_DEFAULT = Object.freeze({ tag: '', side: 20, mode: 'overview', view: 'iso', opacity: 26 });

export class SnapshotViewerStateError extends Error {
  constructor(message) { super(message); this.name = 'SnapshotViewerStateError'; this.code = 'SNAPSHOT_VIEWER_INVALID_STATE'; }
}
function invalid(message) { throw new SnapshotViewerStateError(message); }

// A confirmed assembly has one tag row with several geometry IDs.
export function viewerRegistry(rows) {
  const registry = new Map();
  for (const row of rows) {
    if (typeof row?.code !== 'string' || !row.code.trim()) invalid('Invalid tag code.');
    if (registry.has(row.code)) {
      const error = new SnapshotViewerStateError('Duplicate tag code.');
      error.code = 'SNAPSHOT_DUPLICATE_TAG';
      error.tag = row.code;
      throw error;
    }
    registry.set(row.code, row);
  }
  return registry;
}

function integer(value, allowed, label, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(number) || (allowed && !allowed.includes(number))) invalid('Invalid viewer ' + label + '.');
  return number;
}

export function normalizeViewerState(input = {}) {
  if (!input || typeof input !== 'object') invalid('Viewer state must be an object.');
  const tag = input.tag == null ? '' : input.tag;
  if (typeof tag !== 'string' || tag.length > 2048) invalid('Invalid viewer tag.');
  const side = integer(input.side, VIEWER_SIDES, 'side', VIEWER_STATE_DEFAULT.side);
  const requestedMode = input.mode == null ? (tag ? 'context' : 'overview') : input.mode;
  if (!VIEWER_MODES.includes(requestedMode)) invalid('Invalid viewer mode.');
  const mode = !tag && requestedMode === 'context' ? 'overview' : requestedMode;
  const view = input.view == null ? VIEWER_STATE_DEFAULT.view : input.view;
  if (!VIEWER_VIEWS.includes(view)) invalid('Invalid viewer view.');
  const opacity = integer(input.opacity, null, 'opacity', VIEWER_STATE_DEFAULT.opacity);
  if (opacity < VIEWER_OPACITY_MIN || opacity > VIEWER_OPACITY_MAX) invalid('Invalid viewer opacity.');
  return { tag, side, mode, view, opacity };
}

export function parseViewerHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw) return { ...VIEWER_STATE_DEFAULT };
  if (!raw.includes('=')) {
    let tag = raw;
    try { tag = decodeURIComponent(raw); } catch {}
    return normalizeViewerState({ tag, side: 20, mode: 'context', view: 'iso', opacity: 26 });
  }
  const params = new URLSearchParams(raw);
  return normalizeViewerState({
    tag: params.get('tag') ?? '',
    side: params.has('side') ? params.get('side') : undefined,
    mode: params.has('mode') ? params.get('mode') : undefined,
    view: params.has('view') ? params.get('view') : undefined,
    opacity: params.has('opacity') ? params.get('opacity') : undefined
  });
}

export function serializeViewerHash(state) {
  const value = normalizeViewerState(state);
  const params = new URLSearchParams();
  if (value.tag) params.set('tag', value.tag);
  params.set('side', String(value.side));
  params.set('mode', value.mode);
  params.set('view', value.view);
  params.set('opacity', String(value.opacity));
  return '#' + params.toString();
}

export function applyViewerSelect(current, data) {
  if (!data || (data.type !== 'tectum:select' && data.type !== 'kladis:select')) return null;
  if (!current || typeof current !== 'object') invalid('Viewer state must be an object.');
  const candidate = { ...current };
  for (const key of ['tag', 'side', 'mode', 'view', 'opacity']) {
    if (Object.hasOwn(data, key)) candidate[key] = data[key];
  }
  return normalizeViewerState(candidate);
}
