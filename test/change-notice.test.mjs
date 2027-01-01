import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryDigest, compareInstallations } from '../server/change-notice.mjs';
const mesh=(a,index=0)=>({elements:[['a'],['b']],parts:[{matrix:[1,2,3],gIdx:0,elemIdx:index}],
  geometries:[{verts:new Float32Array(a),inds:new Uint32Array([0,1,2])}]});
test('Keep changes in route bodies even when placements do not move',()=>{
  const first=geometryDigest(mesh([1,2,3]));
  const now=geometryDigest(mesh([1,2,4]));
  assert.notEqual(first.get('a'),now.get('a'));
  const line={tag:'A',placement:[1,0,0],attributes:{RecordId:'id',Module:'M01',Discipline:'PI'}};
  const before={records:new Map([['a',line]]),scene:mesh([1,2,3])};
  const after={...before,scene:mesh([1,2,4])};
  assert.equal(compareInstallations([before,before,after],'M01')[0].state,'body');
  assert.equal(compareInstallations([before,before,after],'M02').length,0);
  assert.equal(compareInstallations([before,before,before],'M01').length,0);
  const missing={records:new Map(),scene:mesh([1],1)};
  assert.equal(compareInstallations([before,missing,after],'M01')[0].state,'restored');
  assert.throws(()=>compareInstallations([missing,before,after],'M01'));
});
