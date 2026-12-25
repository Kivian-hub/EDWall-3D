import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew05-col-reader1', active: true },
  { id: 'editor1', role: 'editor', token: 'ew05-col-editor1', active: true },
  { id: 'editor2', role: 'editor', token: 'ew05-col-editor2', active: true }
];

async function call(portal, token, path, { method = 'GET', body, ifMatch } = {}) {
  return fetch(portal.url + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(ifMatch ? { 'If-Match': ifMatch } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
}
const json = res => res.json();

test('EW-05 COL conflict-control: stale tag edit and stale scene paint cannot overwrite a committed change', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-col-conflict-'));
  const dbPath = join(dir, 'tags.sqlite');
  const rolePolicyFile = join(dir, 'role-policy.json');
  await writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: ROLES }));
  const portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });

  const tag0 = await json(await call(portal, 'ew05-col-editor1', '/api/tags/V3_NE_HI'));
  const tagV0 = tag0.version;
  assert.match(tagV0, /^[0-9a-f]{64}$/);
  const tagMissing = await call(portal, 'ew05-col-editor1', '/api/tags/V3_NE_HI', { method: 'PATCH', body: { displayName: 'must require precondition' } });
  assert.equal(tagMissing.status, 428);
  assert.equal((await json(tagMissing)).code, 'PRECONDITION_REQUIRED');
  const firstTag = await call(portal, 'ew05-col-editor1', '/api/tags/V3_NE_HI', { method: 'PATCH', ifMatch: tagV0, body: { displayName: 'first concurrent winner' } });
  assert.equal(firstTag.status, 200);
  const tagV1 = (await json(firstTag)).version;
  assert.notEqual(tagV1, tagV0);
  const staleTag = await call(portal, 'ew05-col-editor2', '/api/tags/V3_NE_HI', { method: 'PATCH', ifMatch: tagV0, body: { displayName: 'stale must not win' } });
  assert.equal(staleTag.status, 409);
  const staleTagBody = await json(staleTag);
  assert.equal(staleTagBody.code, 'EDIT_CONFLICT');
  assert.equal(staleTagBody.version, tagV1);
  const afterStale = await json(await call(portal, 'ew05-col-reader1', '/api/tags/V3_NE_HI'));
  assert.equal(afterStale.displayName, 'first concurrent winner');
  assert.equal(afterStale.version, tagV1);
  const retryTag = await call(portal, 'ew05-col-editor2', '/api/tags/V3_NE_HI', { method: 'PATCH', ifMatch: '"' + tagV1 + '"', body: { displayName: 'retry after reload' } });
  assert.equal(retryTag.status, 200);
  assert.equal((await json(retryTag)).displayName, 'retry after reload');

  const scene0 = await json(await call(portal, 'ew05-col-editor1', '/api/ew03/scene'));
  const sceneV0 = scene0.version;
  assert.match(sceneV0, /^[0-9a-f]{64}$/);
  const sceneMissing = await call(portal, 'ew05-col-editor1', '/api/ew03/scene/paint', { method: 'POST', body: { elementId: 'G-01', color: 'blue' } });
  assert.equal(sceneMissing.status, 428);
  assert.equal((await json(sceneMissing)).code, 'PRECONDITION_REQUIRED');
  const firstPaint = await call(portal, 'ew05-col-editor1', '/api/ew03/scene/paint', { method: 'POST', ifMatch: sceneV0, body: { elementId: 'G-01', color: 'blue' } });
  assert.equal(firstPaint.status, 200);
  const sceneV1 = (await json(firstPaint)).version;
  assert.notEqual(sceneV1, sceneV0);
  const stalePaint = await call(portal, 'ew05-col-editor2', '/api/ew03/scene/paint', { method: 'POST', ifMatch: sceneV0, body: { elementId: 'G-01', color: 'red' } });
  assert.equal(stalePaint.status, 409);
  const stalePaintBody = await json(stalePaint);
  assert.equal(stalePaintBody.code, 'EDIT_CONFLICT');
  assert.equal(stalePaintBody.version, sceneV1);
  const sceneAfter = await json(await call(portal, 'ew05-col-reader1', '/api/ew03/scene'));
  assert.equal(sceneAfter.state.elements.find(x => x.elementId === 'G-01').color, 'blue');
  assert.equal(sceneAfter.version, sceneV1);
  const retryPaint = await call(portal, 'ew05-col-editor2', '/api/ew03/scene/paint', { method: 'POST', ifMatch: 'W/"' + sceneV1 + '"', body: { elementId: 'G-01', color: 'green' } });
  assert.equal(retryPaint.status, 200);
  assert.equal((await json(retryPaint)).state.elements.find(x => x.elementId === 'G-01').color, 'green');
  const roFilter = await call(portal, 'ew05-col-editor1', '/api/ew03/scene/filter', { method: 'POST', body: { tag: 'G-01' } });
  assert.equal(roFilter.status, 200, 'read-only filter POST does not require If-Match');
});
