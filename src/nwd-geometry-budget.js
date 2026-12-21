// Explicit NWD geometry budget. The safe default matches the portable worker
// cap (5M triangles); the owner can opt in to the 10M cap after a warning.
import { NWD_MAX_RECORDS, NWD_MAX_TRIANGLES } from '@edwall-3d/nwd-parser';

export const NWD_COMPLEXITY_REFUSAL_CODE = 'NWD_MODEL_TOO_LARGE';

// Refuse impossible models from the cheap directory/TOC estimate before a
// session tries to decode them. The triangle budget is the user-selected one.
export function nwdComplexityRefusal(estimate, maxTriangles = NWD_MAX_TRIANGLES) {
  const limit = Number(maxTriangles) || NWD_MAX_TRIANGLES;
  if (!estimate || (estimate.estTriangles <= limit && estimate.records <= NWD_MAX_RECORDS)) return null;
  return {
    code: NWD_COMPLEXITY_REFUSAL_CODE,
    details: { triangles: Math.round(Number(estimate.estTriangles) / 1e6), records: Number(estimate.records), limit: limit / 1e6 }
  };
}
export const NWD_GEOMETRY_BUDGET_SAFE = 5000000;
// Recommended opt-in ceilings by system RAM. They are engineering limits, not a
// guarantee: browser tabs, GPU memory sharing and the model shape still matter.
export const NWD_GEOMETRY_BUDGET_8GB = 10000000;
export const NWD_GEOMETRY_BUDGET_16GB = 20000000;
export const NWD_GEOMETRY_BUDGET_32GB = 40000000;
export const NWD_GEOMETRY_BUDGETS = Object.freeze([
  NWD_GEOMETRY_BUDGET_SAFE, NWD_GEOMETRY_BUDGET_8GB, NWD_GEOMETRY_BUDGET_16GB, NWD_GEOMETRY_BUDGET_32GB
]);
export const NWD_GEOMETRY_BUDGET_MAX = NWD_GEOMETRY_BUDGET_32GB;
export const NWD_GEOMETRY_BUDGET_KEY = 'tectum.nwdGeometryBudget';
export const NWD_DETAIL_KEY = 'tectum.nwdDetailLevel';
export const NWD_DETAIL_LEVELS = Object.freeze([1, 0.5, 0.25]);

export function normalizeNwdGeometryBudget(value) {
  const number = Number(value);
  return NWD_GEOMETRY_BUDGETS.includes(number) ? number : NWD_GEOMETRY_BUDGET_SAFE;
}

export function readNwdGeometryBudget() {
  try { return normalizeNwdGeometryBudget(globalThis.localStorage?.getItem(NWD_GEOMETRY_BUDGET_KEY)); }
  catch { return NWD_GEOMETRY_BUDGET_SAFE; }
}

export function writeNwdGeometryBudget(value) {
  const budget = normalizeNwdGeometryBudget(value);
  try { globalThis.localStorage?.setItem(NWD_GEOMETRY_BUDGET_KEY, String(budget)); } catch {}
  return budget;
}

export function readNwdDetailLevel() {
  try {
    const value = Number(globalThis.localStorage?.getItem(NWD_DETAIL_KEY));
    return NWD_DETAIL_LEVELS.includes(value) ? value : 1;
  } catch { return 1; }
}

export function writeNwdDetailLevel(value) {
  const level = Number(value) === 0.5 || Number(value) === 0.25 ? Number(value) : 1;
  try { globalThis.localStorage?.setItem(NWD_DETAIL_KEY, String(level)); } catch {}
  return level;
}

export function maximumNwdGeometryEnabled() {
  return readNwdGeometryBudget() > NWD_GEOMETRY_BUDGET_SAFE;
}

// navigator.deviceMemory is only a hint, never proof that a tab can hold the 10M cap.
export function deviceMemoryHintGb() {
  const value = typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function formatNwdGeometryBudget(value) {
  return String(Math.round(Number(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function isNwdMemoryError(error) {
  const message = String(error?.message || error || '');
  return /allocation failed|out of memory|cannot enlarge memory|array buffer allocation|invalid typed array length|memory access out of bounds|\u043d\u0435\u0434\u043e\u0441\u0442\u0430\u0442\u043e\u0447\u043d\u043e \u043f\u0430\u043c\u044f\u0442\u0438|\u043d\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u043f\u0430\u043c\u044f\u0442\u0438/i.test(message);
}
