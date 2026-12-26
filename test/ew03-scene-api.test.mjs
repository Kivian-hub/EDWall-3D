import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';
import { createEw03SceneApi, EW03_SCENE_SETTING_KEY } from '../server/ew03-scene-api.mjs';

function request(portal) {
  return async (path, body) => fetch(portal.url + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
}

test('EW-03 scene-review API is available in the standard 3D server and persists revision, color and finding view', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-ew03-scene-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => { await portal.close(); await rm(directory, { recursive: true, force: true }); });
  let req = request(portal);

  let res = await req('/api/ew03/scene'); assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.schema, 'ew03-scene-api-1');
  assert.equal(body.state.revision, 'R1');
  assert.deepEqual(body.state.revisions.map(x => x.revision), ['R1', 'R2']);
  assert.deepEqual(body.state.elements.map(x => x.elementId), ['G-01', 'G-02']);
  assert.equal(body.state.candidates.length, 2);
  assert.ok(body.state.candidates.every(x => x.status === 'candidate' && x.confirmed === false));

  body = await (await req('/api/ew03/scene/revision', { revision: 'R2' })).json();
  assert.equal(body.state.revision, 'R2');
  assert.deepEqual(body.state.elements.map(x => x.elementId), ['G-01', 'G-02', 'G-05']);
  assert.equal(body.state.elements.find(x => x.elementId === 'G-05').confirmedPositionId, null);

  body = await (await req('/api/ew03/scene/paint', { elementId: 'G-05', color: 'orange' })).json();
  assert.equal(body.state.elements.find(x => x.elementId === 'G-05').color, 'orange');
  body = await (await req('/api/ew03/scene/filter', { text: 'P-102', color: 'orange' })).json();
  assert.deepEqual(body.matches.map(x => x.elementId), ['G-05']);

  body = await (await req('/api/ew03/scene/finding/open', { findingId: 'AU8-E15-01' })).json();
  assert.equal(body.state.activeFindingId, 'AU8-E15-01');
  assert.equal(body.view.revision, 'R2');

  await portal.close();
  portal = await startPortal({ port: 0, dbPath }); req = request(portal);
  const persisted = await (await req('/api/ew03/scene')).json();
  assert.equal(persisted.state.revision, 'R2');
  assert.equal(persisted.state.elements.find(x => x.elementId === 'G-05').color, 'orange');
  assert.equal(persisted.state.activeFindingId, 'AU8-E15-01');
  assert.equal(persisted.state.savedFindingViews[0].revision, 'R2');

  const saved = await (await req('/api/ew03/scene/exercise')).json();
  const settings = new Map([[EW03_SCENE_SETTING_KEY, saved]]);
  const temporary = createEw03SceneApi({ catalog: { settings } });
  assert.equal(temporary.load().snapshot().elements.find(x => x.elementId === 'G-05').color, 'orange');
  assert.equal(temporary.handle('POST', '/api/ew03/scene/revision', { revision: 'R1' }).status, 200);
  assert.equal(temporary.exportState().revision, 'R1');
  assert.deepEqual(await (await req('/api/ew03/scene/exercise')).json(), saved);
  body = await (await req('/api/ew03/scene/finding/close', {})).json();
  assert.equal(body.state.activeFindingId, null);
  body = await (await req('/api/ew03/scene/finding/reopen', { findingId: 'AU8-E15-01' })).json();
  assert.equal(body.state.activeFindingId, 'AU8-E15-01');
  assert.equal(body.view.revision, 'R2');
  body = await (await req('/api/ew03/scene/reset', {})).json();
  assert.equal(body.state.revision, 'R1');
  assert.equal(body.state.elements.find(x => x.elementId === 'G-05'), undefined);
});
