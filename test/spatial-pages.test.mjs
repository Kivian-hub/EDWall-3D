import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, MeshLambertMaterial, BoxGeometry, SphereGeometry, OrthographicCamera, PerspectiveCamera } from 'three';
import { buildIfcBatches, updateIfcBatches, pruneIfcBatches } from '../src/ifc-render-batches.js';
import { buildMotionDetail, renderMotion } from '../src/motion-detail.js';
import { createSpatialRenderer } from '../src/spatial-pages.js';

const noop = async () => {};
const material = new MeshLambertMaterial();
function shape(geometry, x) {
  const part = new Mesh(geometry,material);
  part.userData.baseMaterial = material;
  part.matrix.makeTranslation(x,0,-10);
  return part;
}

test('spatial batches separate distant interleaved copies and unique solids', async () => {
  for (const shared of [true,false]) {
    const template = new BoxGeometry(1,1,1,4,4,4);
    const parts = Array.from({length:1024},(_,i)=>shape(shared?template:template.clone(),i%2?100:-100));
    const {batches,batched} = await buildIfcBatches([{parts}],new Group(),1e8,noop,{spatial:true});
    assert.equal(batched.size,parts.length);
    assert.ok(batches.length >= 2);
    assert.ok(batches.filter(b=>b.bounds.max.x-b.bounds.min.x>3).length <= 1);
    assert.ok(batches.every(b=>b.mesh.isInstancedMesh === true ? shared : !shared));
    assert.ok(batches.every(b=>!!b.mesh.geometry.attributes.position === shared));
  }
});

test('cold display buffers return with exact visibility and motion indices after a camera move', async () => {
  const group = new Group();
  const parts = [0,1,2,3].map(x=>shape(new SphereGeometry(1,32,32),x));
  const {batches} = await buildIfcBatches([{parts}],group,1e7,noop,{spatial:true});
  await buildMotionDetail(batches,1e7,noop);
  const [batch] = batches;
  const {mesh,motion} = batch;
  assert.ok(motion);
  const layer = {batches,visible:true};
  const draw = createSpatialRenderer(0);
  const camera = new PerspectiveCamera(60,1,0.1,100);
  const render = callback=>draw([layer],camera,false,callback);
  assert.equal(mesh.geometry.attributes.position,undefined);
  render(()=>assert.ok(mesh.visible));
  const original = mesh.geometry.attributes.position.array.slice();
  let disposed = 0;
  mesh.geometry.addEventListener('dispose',()=>disposed++);
  camera.position.x=100;
  render(()=>assert.equal(mesh.visible,false));
  assert.ok(mesh.visible && parts.every(p=>p.visible));
  assert.equal(disposed,1);
  assert.equal(mesh.geometry.attributes.position,undefined);
  assert.equal(motion.geometry.attributes.position,undefined);
  parts[1].visible=false;
  updateIfcBatches(batches,group);
  camera.position.x=0;
  render(()=>renderMotion([layer],100,()=>{
    assert.equal(mesh.geometry,motion.exact);
    assert.equal(mesh.geometry.drawRange.count,3*parts[0].geometry.index.count);
    assert.deepEqual(mesh.geometry.attributes.position.array,original);
  }));
  parts[1].visible=true;
  updateIfcBatches(batches,group);
  render(()=>renderMotion([layer],100,()=>{
    assert.equal(mesh.geometry,motion.geometry);
    assert.equal(mesh.geometry.attributes.position,motion.exact.attributes.position);
  }));
  const other=new OrthographicCamera(-4,4,4,-4,0.1,100);
  other.position.x=100;
  assert.throws(()=>draw([layer],other,false,()=>{assert.equal(mesh.visible,false);throw Error('test');}),/test/);
  assert.ok(mesh.visible);
  layer.batches=pruneIfcBatches(batches,new Set([parts[0]]),group);
  render(()=>assert.ok(layer.batches[0].mesh.geometry.attributes.position));
});

test('LRU keeps the recent page and never releases geometry shared with visible copies', async () => {
  const group = new Group(), camera = new OrthographicCamera(-4,4,4,-4,0.1,100);
  const parts = [0,50,100].map(x=>[shape(new BoxGeometry(),x),shape(new BoxGeometry(),x+1)]);
  const batches = [];
  for (const pair of parts) {
    const result = await buildIfcBatches([{parts:pair}],group,1e6,noop,{spatial:true});
    batches.push(...result.batches);
  }
  const draw = createSpatialRenderer(batches[0].bytes);
  for (const x of [0,50,100]) {
    camera.position.x=x;
    draw([{visible:true,batches}],camera,false,()=>assert.equal(batches.filter(b=>b.mesh.visible).length,1));
  }
  assert.deepEqual(batches.map(b=>!!b.mesh.geometry.attributes.position),[false,true,true]);
  const shared = new BoxGeometry();
  let releases=0, buffers=0;
  shared.addEventListener('dispose',()=>releases++);
  const copies = Array.from({length:1024},(_,i)=>shape(shared,i%2 ? 100 : 0));
  const result = await buildIfcBatches([{parts:copies}],group,1e6,noop,{spatial:true});
  const uncached = createSpatialRenderer(0);
  for (const {mesh} of result.batches) mesh.addEventListener('dispose',()=>buffers++);
  for (const x of [100,0,100]) {
    camera.position.x=x;
    uncached([{visible:true,batches:result.batches}],camera,false,()=>{
      const visible=result.batches.filter(b=>b.mesh.visible);
      assert.equal(visible.length,1);
      assert.equal(visible[0].mesh.count,512);
    });
  }
  assert.equal(releases,0);
  assert.equal(buffers,2);
});

test('recent CPU vertices survive GPU eviction without pinning older copies', async () => {
  const camera = new OrthographicCamera(-4,4,4,-4,0.1,100);
  const pages = [];
  for (const x of [0,50,100]) {
    const parts = [shape(new BoxGeometry(),x),shape(new BoxGeometry(),x+1)];
    const {batches}=await buildIfcBatches([{parts}],new Group(),1e6,noop,{spatial:true});
    pages.push(...batches);
  }
  const draw = createSpatialRenderer(0,pages[0].vertexCount*15);
  const render = x=>{
    camera.position.x=x;
    draw([{visible:true,batches:pages}],camera,false,noop);
  };
  let releases=0;
  const first=pages[0].mesh.geometry;
  first.addEventListener('dispose',()=>releases++);
  render(0);
  const original=first.attributes.position;
  render(50);
  assert.equal(releases,1);
  assert.ok(first.attributes.position === original);
  render(0);
  assert.ok(first.attributes.position === original);
  render(50);
  render(100);
  assert.equal(releases,2);
  assert.equal(first.attributes.position,undefined);
  assert.ok(pages[1].mesh.geometry.attributes.position);
});
