// Exact adopt-load planning and validation for persisted NWD branches.
//
// nwLoad picks elements from the open session index (no geometry decode), then
// decodes and simplifies records. This module mirrors that selection so a
// cached decoded branch can be adopted only when the current plan would have
// selected the exact same ordered element ids with the same source triangle
// cost, LOD, content hash and format identities. The worker calls
// adoptNwdBranch() before touching session.loaded / loadedTriangles; a failed
// check leaves the session untouched so the viewer can fall back to nwLoad.
import { NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION } from './nwd-branch-cache.js';
import { INDEX_VERSION } from './nwd-session-cache.js';
import { NWD_GEOMETRY_BUDGET_MAX, NWD_GEOMETRY_BUDGET_SAFE } from './nwd-geometry-budget.js';

export const NWD_LOAD_TRIANGLE_CAP = NWD_GEOMETRY_BUDGET_SAFE;
export const NWD_LOAD_BRANCH_CAP = NWD_GEOMETRY_BUDGET_MAX;

export function normalizeNwdDetail(requested) {
  return Math.min(1, Math.max(0.05, Number(requested) || 1));
}

// Same selection arithmetic as the worker's nwLoad: derive remaining budget
// from the live session, select subtree/ids/initial elements, then apply
// session.streamLoad's loaded/drawable/budget filter. Only the cheap ids result
// is used; the geometry generator returned inside `selection` is never advanced.
export function planNwdLoad(session, payload = {}) {
  const { ids, subtree, budget, triangleCap = NWD_LOAD_TRIANGLE_CAP } = payload || {};
  const cap = Math.min(triangleCap, NWD_LOAD_BRANCH_CAP);
  const remaining = Math.max(0, Math.min(budget ?? Infinity, cap - session.loadedTriangles));
  const list = subtree != null
    ? session.subtreeElements(subtree, remaining)
    : ids ?? session.selectInitial(remaining);
  const selection = session.streamLoad(list, remaining);
  let sourceTriangles = 0;
  const sourceCosts = [];
  for (const id of selection.ids) {
    const cost = session.elemTris[id];
    sourceCosts.push(cost);
    sourceTriangles += cost;
  }
  return { cap, remaining, list, selection, ids: selection.ids, sourceTriangles, sourceCosts };
}

export function createNwdAdoptTicket({ session, payload = {}, lod, token, contentHash }) {
  if (!session) throw new Error('NWD session is not open.');
  const effectiveLod = Number(lod);
  if (!Number.isFinite(effectiveLod) || effectiveLod < 0.05 || effectiveLod > 1) {
    throw new Error('NWD adopt plan has an invalid detail level.');
  }
  if (!Number.isInteger(token) || token <= 0) throw new Error('NWD adopt plan token is invalid.');
  if (typeof contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(contentHash)) {
    throw new Error('NWD adopt plan has no verified content hash.');
  }
  const plan = planNwdLoad(session, payload);
  return {
    token,
    contentHash,
    lod: effectiveLod,
    ids: plan.ids.slice(),
    sourceTriangles: plan.sourceTriangles,
    // Per-chunk cache validation uses the live plan's source cost and GUID for
    // each selected element; nwAdopt still re-derives and validates the whole
    // selection before committing anything.
    sourceCosts: plan.sourceCosts.slice(),
    guids: plan.ids.map((id) => session.elementInfo(id)?.guid),
    preview: payload.preview ?? 0,
    request: {
      ids: payload.ids, subtree: payload.subtree, budget: payload.budget, triangleCap: payload.triangleCap
    }
  };
}

function sameIds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function rejection(reason) {
  const error = new Error('NWD branch descriptor rejected: ' + reason);
  error.code = 'NWD_ADOPT_REJECTED';
  return error;
}

// Validate a persisted descriptor against a plan ticket and the live session,
// then commit the load. Nothing is marked loaded before every check passes.
export function adoptNwdBranch({ session, ticket, payload = {}, contentHash, expected = {} }) {
  const algorithm = expected.algorithm ?? NWD_BRANCH_ALGORITHM;
  const descriptorVersion = expected.descriptorVersion ?? NWD_BRANCH_DESCRIPTOR_VERSION;
  const indexVersion = expected.indexVersion ?? INDEX_VERSION;
  if (!session) throw rejection('session');
  if (!ticket || !Number.isInteger(ticket.token)) throw rejection('plan ticket');
  if (!payload || typeof payload !== 'object') throw rejection('payload');
  if (payload.token !== ticket.token) throw rejection('stale plan token');
  if (typeof contentHash !== 'string' || ticket.contentHash !== contentHash || payload.contentHash !== contentHash) {
    throw rejection('content hash');
  }
  if (payload.algorithm !== algorithm || payload.descriptorVersion !== descriptorVersion
      || payload.indexVersion !== indexVersion) {
    throw rejection('algorithm or index version');
  }
  if (payload.lod !== ticket.lod) throw rejection('detail level');
  if (!ticket.ids.length) throw rejection('empty selection');
  // Recompute the selection from the live session. This also rejects a ticket
  // whose target/budget was changed by an interleaved unload or load.
  const current = planNwdLoad(session, ticket.request || {});
  if (!sameIds(current.ids, ticket.ids)) throw rejection('selection changed since plan');
  if (!sameIds(payload.ids, ticket.ids)) throw rejection('element ids');
  if (payload.sourceTriangles !== ticket.sourceTriangles || current.sourceTriangles !== ticket.sourceTriangles) {
    throw rejection('source triangle cost');
  }
  const effective = payload.effectiveTriangles;
  if (typeof effective !== 'number' || !Number.isFinite(effective) || effective < 0) {
    throw rejection('effective triangle cost');
  }
  if (!Array.isArray(payload.guids) || payload.guids.length !== ticket.ids.length) throw rejection('element guids');
  for (let i = 0; i < ticket.ids.length; i++) {
    const id = ticket.ids[i];
    if (!Number.isInteger(id) || id < 0 || id >= session.elemTris.length) throw rejection('element id range');
    const info = session.elementInfo(id);
    if (!info || info.loaded || (session.loaded && session.loaded[id]) || info.guid !== payload.guids[i]) {
      throw rejection('element state or guid');
    }
  }
  session.commitLoad(ticket.ids, effective);
  return { ids: ticket.ids.slice(), loadedTriangles: session.loadedTriangles };
}
