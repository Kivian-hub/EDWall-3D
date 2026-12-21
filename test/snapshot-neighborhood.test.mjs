import test from 'node:test';
import assert from 'node:assert/strict';
import { fillAllNeighborhood, SNAPSHOT_NEIGHBORHOOD_LIMIT } from '../core/snapshot/neighborhood-all.mjs';

test('all-in-cube loads every batch only after preflighting all layer limits', async () => {
  const calls = { plans: [], fills: [], temporary: [] };
  const sessions = [{ loadedTriangles: 10, branchCap: 100 }, { loadedTriangles: 0, branchCap: 200 }];
  const matches = [{ session: sessions[0], ids: [0] }, { session: sessions[1], ids: [1] }];
  const viewer = {
    async reportNeighborhood(session, box, ids, all) {
      calls.plans.push({ session, box, ids, all });
      return session === sessions[0]
        ? { batches: [[10, 11], [12]], triangles: 20, total: 3 }
        : { batches: [[20]], triangles: 30, total: 1 };
    },
    async fillReportCube(session, box, all, current) {
      assert.equal(all, true);
      assert.deepEqual(box, [-1, -1, -1, 1, 1, 1]);
      assert.equal(current(), true);
      calls.fills.push(session);
    }
  };
  const result = await fillAllNeighborhood({ viewer, matches, box: [-1, -1, -1, 1, 1, 1],
    isCurrent: () => true, addTemporary: entry => calls.temporary.push(entry) });
  assert.deepEqual(result, { total: 4, cancelled: false });
  assert.equal(calls.plans.length, 2);
  assert.deepEqual(calls.plans.map(call => call.all), [true, true]);
  assert.deepEqual(calls.plans.map(call => call.ids), [[0], [1]]);
  assert.deepEqual(calls.temporary.map(entry => entry.ids), [[10, 11, 12], [20]]);
  assert.deepEqual(calls.fills, sessions);
});

test('all-in-cube rejects an over-limit layer before loading any batch', async () => {
  let fills = 0;
  const temp = [];
  const sessions = [{ loadedTriangles: 80, branchCap: 100 }, { loadedTriangles: 0, branchCap: 50 }];
  const viewer = {
    async reportNeighborhood(session) {
      return session === sessions[0]
        ? { batches: [[1]], triangles: 10, total: 1 }
        : { batches: [[2]], triangles: 80, total: 1 };
    },
    async fillReportCube() { fills++; }
  };
  await assert.rejects(
    fillAllNeighborhood({ viewer, matches: sessions.map((session, index) => ({ session, ids: [index] })), box: [0, 0, 0, 1, 1, 1],
      addTemporary: entry => temp.push(entry) }),
    error => error.code === SNAPSHOT_NEIGHBORHOOD_LIMIT
  );
  assert.equal(fills, 0);
  assert.deepEqual(temp, []);
});

test('all-in-cube stops when the ticket is no longer current', async () => {
  let fills = 0;
  const viewer = {
    async reportNeighborhood() { return { batches: [[1]], triangles: 10, total: 1 }; },
    async fillReportCube() { fills++; }
  };
  const result = await fillAllNeighborhood({ viewer, matches: [{ session: { loadedTriangles: 0, branchCap: 100 }, ids: [0] }],
    box: [0, 0, 0, 1, 1, 1], isCurrent: () => false });
  assert.deepEqual(result, { total: 0, cancelled: true });
  assert.equal(fills, 0);
});
