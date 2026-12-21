import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { openNwdSession } from '../core/nwd/nwd-session.mjs';
import { NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION } from '../src/nwd-branch-cache.js';
import { INDEX_VERSION } from '../src/nwd-session-cache.js';
import {
  NWD_LOAD_TRIANGLE_CAP, NWD_LOAD_BRANCH_CAP, normalizeNwdDetail,
  planNwdLoad, createNwdAdoptTicket, adoptNwdBranch
} from '../src/nwd-branch-adopt.js';

const HASH = 'd'.repeat(64);
const fixture = new URL('./fixtures/native-sample.nwc', import.meta.url);

// Multi-element session double implementing the same selection/budget rules as
// openNwdSession. Arithmetic mirrors core/nwd/nwd-session.mjs: selectInitial,
// subtreeElements, streamLoad, flagLoaded/commitLoad with per-element rounding
// after LOD, and unload restoring original source costs.
function fakeSession(costs, { drawable = costs.map(() => true) } = {}) {
  const n = costs.length;
  const parent = new Int32Array(n + 1); parent.fill(0); parent[0] = -1;
  const children = Array.from({ length: n + 1 }, () => []);
  for (let e = 0; e < n; e++) children[0].push(e + 1);
  const occToElem = new Int32Array(n + 1).fill(-1);
  for (let e = 0; e < n; e++) occToElem[e + 1] = e;
  const elementOcc = new Int32Array(n); for (let e = 0; e < n; e++) elementOcc[e] = e + 1;
  const original = Int32Array.from(costs);
  const elemTris = Int32Array.from(costs);
  const loaded = new Uint8Array(n);
  const totalCount = new Int32Array(n + 1);
  const loadedCount = new Int32Array(n + 1);
  for (let e = 0; e < n; e++) if (drawable[e]) { totalCount[e + 1] = 1; totalCount[0]++; }
  let loadedTriangles = 0;
  const ancestors = (e) => { const out = []; for (let node = elementOcc[e]; node >= 0; node = parent[node]) out.push(node); return out; };
  function flagLoaded(e, value) {
    loaded[e] = value ? 1 : 0;
    loadedTriangles += (value ? 1 : -1) * elemTris[e];
    for (const node of ancestors(e)) loadedCount[node] += value ? 1 : -1;
  }
  function subtreeElements(rootOcc, budget = Infinity, forUnload = false) {
    const ids = []; let sum = 0; const stack = [rootOcc];
    while (stack.length && (forUnload || sum < budget)) {
      const node = stack.pop();
      if (forUnload ? !loadedCount[node] : loadedCount[node] === totalCount[node]) continue;
      const e = occToElem[node];
      if (drawable[e] && (forUnload ? loaded[e] : !loaded[e] && sum + elemTris[e] <= budget)) { ids.push(e); sum += elemTris[e]; }
      for (let i = children[node].length - 1; i >= 0; i--) stack.push(children[node][i]);
    }
    return ids;
  }
  function selectInitial(budget) {
    const ids = []; let sum = 0;
    for (let e = 0; e < n; e++) {
      if (loaded[e] || !drawable[e] || sum + elemTris[e] > budget) continue;
      ids.push(e); sum += elemTris[e];
      if (sum >= budget) break;
    }
    return ids;
  }
  function streamLoad(ids, budget = Infinity) {
    const selected = new Set(); let sum = 0;
    for (const e of ids) {
      if (loaded[e] || !drawable[e] || selected.has(e) || sum + elemTris[e] > budget) continue;
      selected.add(e); sum += elemTris[e];
    }
    return { ids: [...selected], records: (function* () {})() };
  }
  function commitLoad(ids, effectiveTriangles) {
    for (const e of ids) if (!loaded[e]) flagLoaded(e, true);
    if (Number.isFinite(effectiveTriangles) && ids.length) {
      let originalSum = 0; for (const e of ids) originalSum += elemTris[e];
      if (originalSum > 0) {
        const ratio = Math.max(0, Math.min(1, Number(effectiveTriangles) / originalSum));
        for (const e of ids) {
          const next = Math.max(0, Math.round(elemTris[e] * ratio));
          loadedTriangles += next - elemTris[e];
          elemTris[e] = next;
        }
      }
    }
  }
  function unload(ids) {
    const guids = []; let removed = 0;
    for (const e of ids) {
      if (!loaded[e]) continue;
      removed += elemTris[e]; flagLoaded(e, false); elemTris[e] = original[e]; guids.push('guid-' + e);
    }
    return { guids, removed };
  }
  return {
    elemTris, loaded, streamLoad, selectInitial, subtreeElements, commitLoad, unload,
    elementInfo(e) {
      return { id: e, occ: elementOcc[e], name: 'E' + e, guid: 'guid-' + e, tris: elemTris[e], loaded: loaded[e] === 1 };
    },
    get loadedTriangles() { return loadedTriangles; }
  };
}

function adoptPayload(session, ticket, effectiveTriangles, overrides = {}) {
  const ids = overrides.ids ?? ticket.ids;
  return {
    token: ticket.token,
    contentHash: HASH,
    algorithm: NWD_BRANCH_ALGORITHM,
    descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
    indexVersion: INDEX_VERSION,
    lod: ticket.lod,
    ids,
    sourceTriangles: ticket.sourceTriangles,
    effectiveTriangles,
    guids: ids.map((id) => session.elementInfo(id)?.guid),
    ...overrides
  };
}

test('NWD adopt selection matches the live session budget rules exactly and costs no geometry decode', () => {
  const session = fakeSession([4, 6, 10, 2]);
  const plan = planNwdLoad(session, { subtree: 0, triangleCap: 100, budget: 12 });
  assert.equal(plan.cap, 100);
  assert.equal(plan.remaining, 12);
  assert.deepEqual(plan.ids, [0, 1, 3], 'DFS order, 10 skipped when it would exceed the budget, 2 still fits');
  assert.equal(plan.sourceTriangles, 12);
  assert.deepEqual(plan.sourceCosts, [4, 6, 2], 'the live plan carries per-element source costs for chunk validation');
  // The same plan as the pre-existing nwLoad arithmetic: list + streamLoad filter.
  const list = session.subtreeElements(0, 12);
  assert.deepEqual(plan.ids, session.streamLoad(list, 12).ids);
  // Explicit id lists use the same budget filter, and ids already loaded are skipped.
  assert.deepEqual(planNwdLoad(session, { ids: [3, 2, 1], triangleCap: 100, budget: 8 }).ids, [3, 1]);
  assert.deepEqual(planNwdLoad(session, { ids: [2, 1], triangleCap: 100, budget: 6 }).ids, [1]);
  // Default caps match the worker's 5M safe / 10M branch limit.
  assert.equal(NWD_LOAD_TRIANGLE_CAP, 5000000);
  assert.equal(NWD_LOAD_BRANCH_CAP, 40000000);
  assert.equal(planNwdLoad(session, { ids: [0], triangleCap: 500000000 }).cap, NWD_LOAD_BRANCH_CAP);
  // LOD normalization mirrors the worker's historical clamp/fallback input rules.
  assert.equal(normalizeNwdDetail(1), 1);
  assert.equal(normalizeNwdDetail(0.5), 0.5);
  assert.equal(normalizeNwdDetail(0.01), 0.05);
  assert.equal(normalizeNwdDetail(99), 1);
  assert.equal(normalizeNwdDetail(0), 1);
  assert.equal(normalizeNwdDetail(undefined), 1);
  assert.equal(normalizeNwdDetail('0.25'), 0.25);
});

test('adopting a validated descriptor reproduces cold commit, LOD cost rounding and unload exactly', () => {
  const costs = [4, 6, 10, 2];
  const cold = fakeSession(costs);
  const warm = fakeSession(costs);
  const request = { subtree: 0, triangleCap: 100, budget: 12 };
  // Cold path: plan -> streamLoad -> commitLoad with the rendered LOD triangle cost.
  const coldPlan = planNwdLoad(cold, request);
  const coldLoad = cold.streamLoad(coldPlan.list, coldPlan.remaining);
  assert.deepEqual(coldLoad.ids, coldPlan.ids);
  const effective = 7; // a reduced LOD result: ratio 7/12 is rounded per element
  cold.commitLoad(coldLoad.ids, effective);
  const coldState = { loaded: [...cold.loaded], tris: [...cold.elemTris], total: cold.loadedTriangles };
  assert.deepEqual(coldState.loaded, [1, 1, 0, 1]);
  assert.deepEqual(coldState.tris, [2, 4, 10, 1]);
  assert.equal(coldState.total, 7);
  // Warm path: plan -> descriptor validation -> commit; no streamLoad iteration/decode.
  const ticket = createNwdAdoptTicket({ session: warm, payload: request, lod: 0.5, token: 1, contentHash: HASH });
  assert.deepEqual(ticket.ids, coldPlan.ids);
  assert.equal(ticket.sourceTriangles, coldPlan.sourceTriangles);
  assert.equal(ticket.preview, 0);
  const payload = adoptPayload(warm, ticket, effective);
  const adopted = adoptNwdBranch({ session: warm, ticket, payload, contentHash: HASH });
  assert.deepEqual(adopted.ids, coldPlan.ids);
  assert.equal(adopted.loadedTriangles, coldState.total);
  assert.deepEqual([...warm.loaded], coldState.loaded);
  assert.deepEqual([...warm.elemTris], coldState.tris);
  assert.deepEqual(warm.elementInfo(0), { id: 0, occ: 1, name: 'E0', guid: 'guid-0', tris: 2, loaded: true });
  // The next selection observes the same effective cost and loaded set as cold.
  assert.deepEqual(planNwdLoad(warm, { ...request, budget: 100, triangleCap: 20 }).ids,
    planNwdLoad(cold, { ...request, budget: 100, triangleCap: 20 }).ids);
  // Unload restores source costs and empties loaded state identically.
  assert.deepEqual(warm.unload(adopted.ids), cold.unload(coldPlan.ids));
  assert.equal(warm.loadedTriangles, 0);
  assert.deepEqual([...warm.elemTris], [...cold.elemTris]);
  assert.deepEqual([...warm.loaded], [0, 0, 0, 0]);
  // A second ticket for the same request is plan-independent and non-mutating until adopt.
  const nextCold = planNwdLoad(cold, request);
  const nextTicket = createNwdAdoptTicket({ session: warm, payload: request, lod: 0.5, token: 2, contentHash: HASH });
  assert.deepEqual(nextTicket.ids, nextCold.ids);
  assert.equal(warm.loadedTriangles, 0, 'planning alone must not mark anything loaded');
});

test('LOD level and plan identity are validated before any element is marked loaded', () => {
  const session = fakeSession([4, 6, 10, 2]);
  const request = { subtree: 0, triangleCap: 100, budget: 12 };
  const ticket = createNwdAdoptTicket({ session, payload: request, lod: 0.5, token: 7, contentHash: HASH });
  const base = adoptPayload(session, ticket, 6);
  const state = () => ({ loaded: [...session.loaded], tris: [...session.elemTris], total: session.loadedTriangles });
  assert.deepEqual(state(), { loaded: [0, 0, 0, 0], tris: [4, 6, 10, 2], total: 0 });
  const reject = (payload, pattern, expected = { session, ticket, payload, contentHash: HASH }) => {
    assert.throws(() => adoptNwdBranch(expected), (error) => {
      assert.equal(error.code, 'NWD_ADOPT_REJECTED');
      if (pattern) assert.match(error.message, pattern);
      return true;
    });
    assert.deepEqual(state(), { loaded: [0, 0, 0, 0], tris: [4, 6, 10, 2], total: 0 }, 'rejection must leave state untouched: ' + pattern);
  };
  reject({ ...base, token: 999 }, /stale plan token/);
  reject({ ...base, contentHash: 'e'.repeat(64) }, /content hash/);
  reject({ ...base, algorithm: 'nwd-branch-v2' }, /algorithm or index version/);
  reject({ ...base, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION + 1 }, /algorithm or index version/);
  reject({ ...base, indexVersion: INDEX_VERSION + 1 }, /algorithm or index version/);
  reject({ ...base, lod: 1 }, /detail level/);
  reject({ ...base, ids: [1, 0, 3] }, /element ids/);
  reject({ ...base, ids: [0, 1] }, /element ids/);
  reject({ ...base, sourceTriangles: 5 }, /source triangle cost/);
  reject({ ...base, effectiveTriangles: -1 }, /effective triangle cost/);
  reject({ ...base, effectiveTriangles: NaN }, /effective triangle cost/);
  reject({ ...base, guids: ['x', 'guid-1', 'guid-3'] }, /element state or guid/);
  reject({ ...base, guids: ['guid-0'] }, /element guids/);
  reject(base, /session/, { session: null, ticket, payload: base, contentHash: HASH });
  reject(base, /plan ticket/, { session, ticket: null, payload: base, contentHash: HASH });
  reject(base, /content hash/, { session, ticket, payload: base, contentHash: 'e'.repeat(64) });
  // No ticket means nwAdopt without nwAdoptPlan can never mark elements loaded.
  assert.throws(() => adoptNwdBranch({ session, ticket: { token: 7, ids: [], lod: 0.5, contentHash: HASH, sourceTriangles: 0 }, payload: base, contentHash: HASH }), /empty selection/);
  assert.equal(session.loadedTriangles, 0);
  // A valid adoption still works after all rejected attempts.
  const adopted = adoptNwdBranch({ session, ticket, payload: base, contentHash: HASH });
  assert.deepEqual(adopted.ids, [0, 1, 3]);
  assert.equal(session.loadedTriangles, 6);
});

test('a changed session selection, already loaded element or stale ticket rejects adoption', () => {
  const session = fakeSession([4, 6, 10, 2]);
  const request = { subtree: 0, triangleCap: 100, budget: 12 };
  const ticket = createNwdAdoptTicket({ session, payload: request, lod: 1, token: 3, contentHash: HASH });
  const payload = adoptPayload(session, ticket, 12);
  // Interleaved load after the plan changes remaining budget/selection.
  session.commitLoad([0], 4);
  assert.throws(() => adoptNwdBranch({ session, ticket, payload, contentHash: HASH }), /selection changed since plan/);
  assert.deepEqual([...session.loaded], [1, 0, 0, 0]);
  assert.equal(session.loadedTriangles, 4, 'the interleaved load is not rolled back');
  // A fresh ticket sees the new selection (ids without 0) and adopts exactly those.
  const ticket2 = createNwdAdoptTicket({ session, payload: request, lod: 1, token: 4, contentHash: HASH });
  assert.deepEqual(ticket2.ids, [1, 3], 'the budget still caps the fresh selection; loaded element 0 is skipped');
  assert.notDeepEqual(ticket2.ids, ticket.ids);
  assert.equal(ticket2.sourceTriangles, 8);
  const payload2 = adoptPayload(session, ticket2, 6);
  const adopted = adoptNwdBranch({ session, ticket: ticket2, payload: payload2, contentHash: HASH });
  assert.deepEqual(adopted.ids, [1, 3]);
  assert.equal(session.loadedTriangles, 11, '4 loaded + rounded 7/12 of the 8 source triangles');
  assert.deepEqual([...session.loaded], [1, 1, 0, 1]);
  // Reusing the consumed ticket fails and changes nothing.
  assert.throws(() => adoptNwdBranch({ session, ticket: ticket2, payload: payload2, contentHash: HASH }), /selection changed since plan|element state/);
});

test('adopt-load keeps Load more budget semantics across a multi-step sequence', () => {
  const costs = [5, 7, 3, 9, 2, 6];
  const cold = fakeSession(costs);
  const warm = fakeSession(costs);
  const request = { subtree: 0, triangleCap: 14, budget: 12 };
  let token = 100;
  let steps = 0;
  const coldHistory = [];
  const warmHistory = [];
  for (;;) {
    const coldPlan = planNwdLoad(cold, request);
    if (!coldPlan.ids.length) break;
    const effective = Math.max(1, Math.floor(coldPlan.sourceTriangles * 0.6));
    const record = (session, ids) => ({ ids: [...ids], loaded: [...session.loaded], tris: [...session.elemTris], total: session.loadedTriangles });
    // Cold commit.
    const coldLoad = cold.streamLoad(coldPlan.list, coldPlan.remaining);
    assert.deepEqual(coldLoad.ids, coldPlan.ids);
    cold.commitLoad(coldLoad.ids, effective);
    coldHistory.push({ ...record(cold, coldPlan.ids), effective, source: coldPlan.sourceTriangles });
    // Warm adopt for the same request/state.
    const ticket = createNwdAdoptTicket({ session: warm, payload: request, lod: 1, token: ++token, contentHash: HASH });
    assert.deepEqual(ticket.ids, coldPlan.ids, 'step ' + steps + ' selection');
    assert.equal(ticket.sourceTriangles, coldPlan.sourceTriangles);
    const payload = adoptPayload(warm, ticket, effective);
    const adopted = adoptNwdBranch({ session: warm, ticket, payload, contentHash: HASH });
    assert.equal(adopted.loadedTriangles, warm.loadedTriangles);
    warmHistory.push({ ...record(warm, adopted.ids), effective, source: ticket.sourceTriangles });
    assert.deepEqual(warmHistory.at(-1), coldHistory.at(-1), 'state matches cold after step ' + steps);
    steps++;
    assert.ok(steps < 10, 'the budget must terminate the sequence');
  }
  assert.ok(steps >= 2, 'fixture exercises more than one budget-limited load');
  assert.deepEqual(warmHistory, coldHistory);
  assert.equal(cold.loadedTriangles, warm.loadedTriangles);
  assert.ok(cold.loadedTriangles <= 14);
  // Subsequent selection after all steps is empty in both sessions.
  assert.deepEqual(planNwdLoad(cold, request).ids, []);
  assert.deepEqual(planNwdLoad(warm, request).ids, []);
  // An attempt to adopt a further, non-selected descriptor is rejected.
  const extra = createNwdAdoptTicket({ session: warm, payload: request, lod: 1, token: ++token, contentHash: HASH });
  assert.equal(extra.ids.length, 0);
  assert.deepEqual(extra.sourceCosts, []);
  assert.deepEqual(extra.guids, []);
  assert.throws(() => adoptNwdBranch({ session: warm, ticket: extra, payload: adoptPayload(warm, extra, 0), contentHash: HASH }), /empty selection/);
});

test('real NWD session adopt commits the loaded element and rejects a wrong identity', () => {
  const bytes = new Uint8Array(readFileSync(fixture));
  const session = openNwdSession(bytes);
  const request = { subtree: 0, triangleCap: 5000000, budget: 1000 };
  const plan = planNwdLoad(session, request);
  assert.deepEqual(plan.ids, [0]);
  assert.equal(plan.sourceTriangles, 12);
  const ticket = createNwdAdoptTicket({ session, payload: request, lod: 0.5, token: 11, contentHash: HASH });
  assert.deepEqual(ticket.ids, [0]);
  assert.deepEqual(ticket.sourceCosts, [12]);
  assert.deepEqual(ticket.guids, ['0Sp_P8IFeF0HYMvd9OtQz8']);
  const payload = adoptPayload(session, ticket, 7);
  assert.throws(() => adoptNwdBranch({ session, ticket, payload: { ...payload, contentHash: 'f'.repeat(64) }, contentHash: HASH }), /content hash/);
  assert.equal(session.loaded[0], 0);
  assert.equal(session.loadedTriangles, 0);
  const adopted = adoptNwdBranch({ session, ticket, payload, contentHash: HASH });
  assert.deepEqual(adopted.ids, [0]);
  assert.equal(session.loaded[0], 1);
  assert.equal(session.loadedTriangles, 7, 'the LOD-reduced effective cost is charged');
  assert.equal(session.elemTris[0], 7);
  assert.deepEqual(planNwdLoad(session, request).ids, [], 'an adopted element is not decoded or selected again');
  assert.deepEqual(session.elementInfo(0), { id: 0, occ: 2, name: 'V-101', guid: '0Sp_P8IFeF0HYMvd9OtQz8', tris: 7, loaded: true });
  const unloaded = session.unload([0]);
  assert.equal(unloaded.removed, 7);
  assert.equal(session.loadedTriangles, 0);
  assert.equal(session.elemTris[0], 12);
  assert.equal(session.loaded[0], 0);
});

test('adopt plans carry preview and content hash, and missing/hash-only tickets are rejected', () => {
  const session = fakeSession([2, 4]);
  assert.throws(() => createNwdAdoptTicket({ session, payload: { subtree: 0 }, lod: 1, token: 0, contentHash: HASH }), /token/);
  assert.throws(() => createNwdAdoptTicket({ session, payload: { subtree: 0 }, lod: 1, token: 1, contentHash: 'bad' }), /content hash/);
  assert.throws(() => createNwdAdoptTicket({ session, payload: { subtree: 0 }, lod: 2, token: 1, contentHash: HASH }), /detail level/);
  const ticket = createNwdAdoptTicket({ session, payload: { subtree: 0, preview: 42 }, lod: 1, token: 1, contentHash: HASH });
  assert.equal(ticket.preview, 42);
  assert.deepEqual(ticket.sourceCosts, [2, 4], 'the plan ticket carries per-element source costs');
  assert.deepEqual(ticket.guids, ['guid-0', 'guid-1'], 'the plan ticket carries ordered element guids');
  assert.equal(ticket.contentHash, HASH);
  assert.equal(ticket.lod, 1);
  const noPreview = createNwdAdoptTicket({ session, payload: { subtree: 0 }, lod: 1, token: 2, contentHash: HASH });
  assert.equal(noPreview.preview, 0);
  // adoptNwdBranch never reads ticket.preview; the worker applies it only after commit.
  const payload = adoptPayload(session, ticket, 6);
  const adopted = adoptNwdBranch({ session, ticket, payload, contentHash: HASH });
  assert.equal(adopted.loadedTriangles, 6);
  assert.equal(ticket.preview, 42);
});
