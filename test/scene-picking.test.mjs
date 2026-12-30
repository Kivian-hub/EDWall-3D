import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, BoxGeometry, Mesh, PerspectiveCamera, Plane, Vector3 } from 'three';
import { createScenePicker } from '../src/scene-picking.js';
import { createMaterialCache } from '../src/scene-materials.js';

test('each viewer releases its own cached materials exactly once', () => {
  const cache = createMaterialCache({});
  const solid = cache.materialFor('Pipe');
  const paint = cache.paintedMaterial('red');
  const translucent = cache.materialFor('Pipe', 0.5);
  const line = cache.displayMaterial({ isLine: true, type: 'Line', userData: {} }, solid);
  assert.equal(cache.materialFor('Pipe'), solid);
  for (const material of [solid, paint, translucent, line]) {
    material.addEventListener('dispose', () => { material.userData.released = (material.userData.released ?? 0) + 1; });
  }
  cache.disposeMaterials();
  cache.disposeMaterials();
  for (const material of [solid, paint, translucent, line]) assert.equal(material.userData.released, 1);
  assert.notEqual(cache.materialFor('Pipe'), solid);
  cache.disposeMaterials();
});

test('box and pointer selection respect visibility, clipping and disposal', async () => {
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const part = new Mesh(new BoxGeometry());
  const bounds = new Box3().setFromObject(part);
  const entry = { visible: true, bounds, parts: [part], guid: 'P' };
  const layer = { visible: true, bounds, entries: [entry] };
  const rect = { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 };
  const renderer = { clippingPlanes: [], domElement: { getBoundingClientRect: () => rect } };
  let disposed = false;
  const picker = createScenePicker({ renderer, controls: { target: new Vector3() }, loadedModels: [layer],
    getRevision: () => 1, getRegion: () => null, isDisposed: () => disposed });
  const hit = () => picker.pickHit({ clientX: 50, clientY: 50 }, camera);
  const box = () => picker.objectsInRectangle(rect, rect, camera);
  assert.equal((await hit()).object, part);
  assert.deepEqual(box(), ['P']);
  entry.visible = false;
  assert.equal(await hit(), null);
  assert.deepEqual(box(), []);
  entry.visible = true;
  renderer.clippingPlanes.push(new Plane(new Vector3(1, 0, 0), -2));
  assert.equal(await hit(), null);
  assert.deepEqual(box(), []);
  renderer.clippingPlanes.length = 0;
  disposed = true;
  assert.equal(await hit(), undefined);
  part.geometry.dispose();
  part.material.dispose();
});
