import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, MeshBasicMaterial, Group, BoxGeometry, OrthographicCamera } from 'three';
import { buildIfcBatches, updateIfcBatches, pruneIfcBatches } from '../src/ifc-render-batches.js';
import { createSpatialRenderer } from '../src/spatial-pages.js';
import { storeGeometryPages, withOriginals, restoreSplitPages } from '../src/geometry-stream.js';

async function scene(store=async blob=>blob) {
  const material=new MeshBasicMaterial(),group=new Group();
  const parts=[0,1,2,3].map(x=>{
    const part=new Mesh(new BoxGeometry(),material);
    part.matrix.makeTranslation(x+0.3,0,1);
    return part;
  });
  const {batches}=await buildIfcBatches([{parts}],group,1e6,async()=>{},{spatial:true});
  const bytes=await storeGeometryPages(batches,parts.map(p=>p.geometry),{store,threshold:0});
  return {parts,group,bytes,batch:batches[0]};
}

test('source vertices are actually dropped, display and exact pick restore separately',async()=>{
  const {parts,batch,bytes}=await scene();
  assert.ok(bytes>0);
  const originals=parts.map(()=>new BoxGeometry().attributes.position.array);
  const display=batch.mesh.geometry.attributes.position.array.slice();
  batch.stream.release();
  assert.equal(parts[0].geometry.attributes.position.array,null);
  batch.mesh.geometry.deleteAttribute('position');
  batch.mesh.geometry.deleteAttribute('normal');
  await batch.stream.restoreDisplay();
  assert.deepEqual(batch.mesh.geometry.attributes.position.array,display);
  assert.equal(parts[0].geometry.attributes.position.array,null);
  await withOriginals(parts,()=>{
    for (const [i,p] of parts.entries()) assert.deepEqual(p.geometry.attributes.position.array,originals[i]);
    batch.stream.release();
    assert.ok(parts[0].geometry.attributes.position.array);
  });
  assert.equal(parts[0].geometry.attributes.position.array,null);
});

test('breakout parts and partial NWD removal retain their exact coordinates',async()=>{
  const {parts,group,batch}=await scene();
  batch.stream.release();
  parts[1].material=new MeshBasicMaterial();
  updateIfcBatches([batch],group);
  await batch.stream.restoreSource();
  batch.stream.release();
  assert.ok(parts[1].geometry.attributes.position.array);
  assert.equal(parts[1].parent,group);
  parts[1].material=parts[0].material;
  updateIfcBatches([batch],group);
  batch.stream.release();
  const removed=new Set(parts.slice(0,3));
  await restoreSplitPages([batch],removed);
  pruneIfcBatches([batch],removed,group);
  assert.ok(parts[3].geometry.attributes.position.array);
  assert.equal(parts[3].parent,group);
});

test('blocked storage retains in-memory originals and no partial page',async()=>{
  const {parts,batch,bytes}=await scene(async()=>{throw Error('quota')});
  assert.equal(bytes,0);
  assert.ok(!batch.stream);
  assert.ok(parts.every(p=>p.geometry.attributes.position.array));
});

test('moving back restores display data without reading the originals or revealing hidden slots',async()=>{
  const {batch,parts,group}=await scene();
  const draw=createSpatialRenderer(0);
  const camera=new OrthographicCamera(-6,6,6,-6,0.1,100);
  camera.position.z=10;
  const frame=(visible,reads)=>draw([{visible:true,batches:[batch]}],camera,false,requests=>{
    assert.equal(batch.mesh.visible,visible);
    assert.equal(requests.length,reads);
    return requests;
  });
  frame(true,0);
  camera.position.x=30;
  frame(false,0);
  assert.equal(batch.mesh.geometry.attributes.position,undefined);
  parts[2].visible=false;
  updateIfcBatches([batch],group);
  camera.position.x=0;
  const [load]=frame(false,1);
  await load();
  frame(true,0);
  assert.ok(batch.stream.cold);
  assert.equal(batch.mesh.geometry.drawRange.count,3*parts[0].geometry.index.count);
  assert.equal(parts[2].visible,false);
});

test('a shared original is never detached and overlapping reads pin the same source',async()=>{
  const material=new MeshBasicMaterial(),group=new Group();
  const parts=[0,1,2,3].map(()=>new Mesh(new BoxGeometry(),material));
  const {batches}=await buildIfcBatches([{parts}],group,1e6,async()=>{},{spatial:true});
  const shared=parts[0].geometry;
  await storeGeometryPages(batches,[shared,...parts.map(p=>p.geometry)],{store:async b=>b,threshold:0});
  assert.ok(shared.attributes.position.array);
  const position=parts[1].geometry.attributes.position;
  assert.equal(position.array,null);
  let unlock;
  const gate=new Promise(resolve=>{unlock=resolve;});
  const first=withOriginals(parts,()=>gate);
  await withOriginals(parts,()=>assert.ok(position.array));
  assert.ok(position.array);
  unlock();
  await first;
  assert.equal(position.array,null);
  assert.ok(shared.attributes.position.array);
});
