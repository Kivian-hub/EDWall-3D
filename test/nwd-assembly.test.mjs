import assert from 'node:assert/strict';
import test from 'node:test';
import { assemblyFor, altCode } from '../core/nwd/nwd-assembly.mjs';
import { resolveNwdRegistry, verifyNwdSelections } from '../core/nwd/nwd-coverage.mjs';

const revision='1'.repeat(64);
const root={id:1,end:6,name:'Plant',depth:0};
const unit={id:2,end:5,name:'/-VR-01',cls:'lcldrvm_container',hasChildren:true,totalCount:3,depth:1};
const nodes=[null,root,unit,...['BOX 1 of EQUIPMENT /-VR-01','BOX 1 of EQUIPMENT /-VR-01-NOZZ',
  'CYLINDER 2 of EQUIPMENT /-VR-01'].map((name,i)=>({name,id:i+3,depth:2,tris:5}))];
const session = {
  treeNode:id=>nodes[id], treePath:()=>[root,unit],
  registryNodes:rows=>rows.map(({code})=>({code,ids:[],guids:[]})),
  revisionGeometry:rows=>rows.map(({code,ids})=>({code,ids,guids:ids.map(String)}))
};
const code='VR-01';
const ref={id:2,name:unit.name,end:5,path:'Plant › /-VR-01',revision,scope:'Plant',
  assembly:'equipment',parts:[3,5],total:3,geometry:2};

test('NWD assembly checks complete tag, branch and revision and leaves other nozzles out',()=>{
  assert.deepEqual(assemblyFor(session,code,2),{assembly:'equipment',parts:[3,5],total:3});
  assert.equal(assemblyFor(session,'VR-1',2),undefined);
  assert.equal(assemblyFor(session,'VR-01A',2),undefined);
  assert.equal(altCode('/(ALT)-VR-01'),'VR-01');
  assert.equal(altCode('/-VR-01(ALT)-NOZZ'),undefined);
  assert.deepEqual(verifyNwdSelections(session,[[code,ref]],revision),[code]);
  for (const change of [{scope:'Elsewhere'},{parts:[3,4]},{revision:'b'.repeat(64)},{end:6}])
    assert.deepEqual(verifyNwdSelections(session,[[code,{...ref,...change}]],revision),[]);
});

test('NWD publication resolves only a verified, complete selection without shared parts',()=>{
  const row={code,branch:'Plant',expected:2,approved:ref};
  const resolve=(rows,hash=revision)=>resolveNwdRegistry(session,rows,hash)[0].ids;
  assert.deepEqual(resolve([row]),[3,5]);
  assert.deepEqual(resolve([{...row,approved:undefined}]),[]);
  assert.deepEqual(resolve([row],'2'.repeat(64)),[]);
  assert.deepEqual(resolve([{...row,expected:3}]),[]);
  assert.deepEqual(resolve([row,row]),[]);
});
