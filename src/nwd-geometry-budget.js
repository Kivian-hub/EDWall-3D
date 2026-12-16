// Explicit NWD geometry budget. The safe default matches the portable worker
// cap (5M triangles); the owner can opt in to the 10M cap after a warning.
export const NWD_GEOMETRY_BUDGET_SAFE = 5000000;
export const NWD_GEOMETRY_BUDGET_MAX = 10000000;
export const NWD_GEOMETRY_BUDGET_KEY = 'kladis.nwdGeometryBudget';

export function readNwdGeometryBudget() {
  try {
    const value = Number(globalThis.localStorage?.getItem(NWD_GEOMETRY_BUDGET_KEY));
    return value === NWD_GEOMETRY_BUDGET_MAX ? NWD_GEOMETRY_BUDGET_MAX : NWD_GEOMETRY_BUDGET_SAFE;
  } catch { return NWD_GEOMETRY_BUDGET_SAFE; }
}

export function writeNwdGeometryBudget(value) {
  const budget = Number(value) === NWD_GEOMETRY_BUDGET_MAX ? NWD_GEOMETRY_BUDGET_MAX : NWD_GEOMETRY_BUDGET_SAFE;
  try { globalThis.localStorage?.setItem(NWD_GEOMETRY_BUDGET_KEY, String(budget)); } catch {}
  return budget;
}

export function maximumNwdGeometryEnabled() {
  return readNwdGeometryBudget() === NWD_GEOMETRY_BUDGET_MAX;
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
  return /allocation failed|out of memory|cannot enlarge memory|array buffer allocation|invalid typed array length|memory access out of bounds|недостаточно памяти|не хватает памяти/i.test(message);
}
