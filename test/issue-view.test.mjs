import test from 'node:test';
import assert from 'node:assert/strict';
import { createView, restoreView, writeTopic, readTopic } from '../core/ifc/issue-view.mjs';
import { unzipSync, zipSync, strToU8 } from 'fflate';

const selected = ['3ej2w7Jjd0AHhSssKyZVqE'];
const hidden = ['1Q4MXLDEH3NAlX70Ogg8w7'];
const scene = {
  offset:[1e6,5000,-10], ids:new Set([...selected,...hidden]), selected, hidden,
  min:[0,0,0],max:[4,10,5], up:[0,1,0], ortho:true,
  camera:{position:[2,5,10],target:[2,5,2.5],near:0.01},
  planes:[{location:[1,0,0],normal:[1,0,0]}, {location:[0,8,0],normal:[0,-1,0]}]
};
test('IFC world metres, direction and clip planes survive the origin shift', () => {
  for (const ortho of [true,false]) {
    const view = createView({...scene,ortho});
    assert.deepEqual(view.position,[-999998,-20,-4995]);
    const result = restoreView(view,scene);
    assert.deepEqual(result.camera.position,scene.camera.position);
    assert(Math.abs(result.camera.target[2]-2.5)<1e-8);
    assert.equal(result.section.minX,25);
    assert.equal(result.section.y,80);
    assert.deepEqual(result.selected,selected);
    assert.deepEqual(result.hidden,hidden);
  }
});
test('unrepresentable geometry or camera cannot silently become a different view', () => {
  const view = createView(scene);
  assert.throws(()=>restoreView(view,{...scene,ids:new Set(hidden)}),/objects/);
  assert.throws(()=>restoreView({...view,hidden:selected},scene),/objects/);
  assert.throws(()=>restoreView({...view,up:view.direction},scene),/camera/);
  assert.throws(()=>restoreView({...view,planes:[{location:[1,2,3],direction:[1,1,0]}]},scene),/clipping/);
});
test('export has four standard entries, escaped comments and no extra project files', async () => {
  const id=crypto.randomUUID(), viewId=crypto.randomUUID();
  const image=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
  const date='2026-12-27T12:00:00Z';
  const bytes=writeTopic({id,viewId,image,revision:'a'.repeat(64),created:date,author:'Designer',title:'Pump 1',
    assignee:'Reviewer',comments:[{id:crypto.randomUUID(),author:'Designer',date,body:'<pump> & valve'}],view:createView(scene)});
  const files=unzipSync(bytes);
  assert.equal(Object.keys(files).length,4);
  assert.deepEqual(files[id+'/snapshot.png'],image);
  assert.match(new TextDecoder().decode(files[id+'/markup.bcf']),/&lt;pump&gt; &amp; valve/);
  await assert.rejects(()=>readTopic(zipSync({...files,'extra.txt':strToU8('unsupported')}),'a'.repeat(64)),/fields/);
});

import { captureSceneSession, toggleHierarchy, hierarchyVisible, collectHidden } from '../src/features/scene-session.js';

test('undo keeps the old layer, pending load and hidden NWD nodes, without inheriting later changes', () => {
  const layers=[{key:'A',visible:false,opacity:0.5}];
  const viewer={
    getLoadedModels:()=>layers.map(x=>({...x})),captureCamera:()=>null,getSections:()=>null,getProjection:()=>null,
    setModelVisibility:(key,value)=>{layers.find(l=>l.key===key).visible=value;},
    setModelOpacity:(key,value)=>{layers.find(l=>l.key===key).opacity=value;}
  };
  const nwdTreeViews=new Map([['branch',{session:{},hidden:new Set(['nwd-1'])}]]);
  const prior=captureSceneSession(viewer,new Set(['A']),new Map([['B',{}]]),nwdTreeViews);
  layers.push({key:'B',visible:false},{key:'C',visible:true});
  layers[0].opacity=1;
  nwdTreeViews.get('branch').hidden.clear();
  const state={viewer,nwdTreeViews,tagByGuid:new Map([['id',{code:'P'}]]),hiddenCodes:new Set(['P']),
    hiddenGeometry:new Set(['id']),clearedLayers:new Set(['A'])};
  assert(!toggleHierarchy(state,'gone',['id']));
  assert(toggleHierarchy(state,'A',['id']));
  assert(hierarchyVisible(state,'A','id',layers[0].visible));
  assert(toggleHierarchy(state,'A',['id']));
  assert(!hierarchyVisible(state,'A','id',layers[0].visible));
  const added=new Set();
  assert.deepEqual(prior.restoreLayers(viewer,added),new Set(['A','B']));
  assert.deepEqual(added,new Set(['C']));
  assert.deepEqual(layers.map(x=>x.visible),[false,true,false]);
  assert.equal(layers[0].opacity,0.5);
  prior.restoreNodes(nwdTreeViews);
  state.hiddenCodes.add('P');
  assert.deepEqual(collectHidden({...state,tagsByCode:new Map([['P',{geometryIds:['id','id2']}]]),
    registryNwdGuids:()=>['registry']}),new Set(['id','id2','registry','nwd-1']));
});
