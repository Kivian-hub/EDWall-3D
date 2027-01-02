import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, BoxGeometry, Mesh, PerspectiveCamera, Plane, Vector3 } from 'three';
import { createScenePicker, enclosingSection, outsideSection } from '../src/scene-picking.js';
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

test('a retained section excludes a new pair without treating partial cuts as hidden', () => {
  const entry = (min, max) => ({ bounds: new Box3(new Vector3(...min), new Vector3(...max)) });
  const planes = [new Plane(new Vector3(1, 0, 0), -4), new Plane(new Vector3(-1, 0, 0), 5),
    new Plane(new Vector3(0, -1, 0), 14), new Plane(new Vector3(0, 0, 1), -1)];
  const inBox = entry([4.6, 12, .5], [5.2, 13, 1.2]);
  const hidden = entry([10, 17, .2], [12, 20, 3]);
  assert.equal(outsideSection([inBox], planes), false);
  assert.equal(outsideSection([hidden], planes), true);
  assert.equal(outsideSection([hidden, inBox], planes), false);
  assert.equal(outsideSection([hidden], []), false);
  assert.equal(outsideSection([], planes), false);
  assert.equal(outsideSection([entry([4, 12, 0], [5, 13, 1])], planes), false);
  assert.equal(outsideSection([entry([4, 12, 0], [5, 13, .9])], planes), true);
});

test('auto section encloses a sub-percent selection on each axis, including flat model extents', () => {
  const model = new Box3(new Vector3(-1, -50, 0), new Vector3(199, 50, 0));
  const narrow = new Box3(new Vector3(4.5, -1.3, 0), new Vector3(5.6, -1.1, 0));
  assert.deepEqual(enclosingSection(narrow, model), { minX: 2, x: 4, minY: 48, y: 49, minZ: 0, z: 100 });
  const limits = new Box3(model.min.clone().subScalar(1), model.max.clone().addScalar(1));
  assert.deepEqual(enclosingSection(limits, model), { minX: 0, x: 100, minY: 0, y: 100, minZ: 0, z: 100 });
  for (const point of [model.min, model.max, new Vector3(5, 0, 0)]) {
    const box = enclosingSection(new Box3(point, point), model);
    assert.ok(box.minX < box.x && box.minY < box.y && box.minZ < box.z);
  }
});
