import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotPng, snapshotPermission } from '../server/snapshot-office.mjs';
import { digest } from '../server/coordination-ifc.mjs';
test('Model screenshots include only the actual dimensions and pixel data',()=>{
  const rgba=Buffer.alloc(1200*660*4,255);
  rgba[1234]=21;
  const png=snapshotPng(rgba);
  assert.equal(png.readUInt32BE(16),1200);
  assert.equal(png.readUInt32BE(20),660);
  assert.ok(png.includes(Buffer.from('IDAT')) && !png.includes(Buffer.from('tEXt')));
  assert.throws(()=>snapshotPng(Buffer.alloc(5)));
  assert.throws(()=>snapshotPng(Buffer.alloc(1200*660*4,255)));
});
test('Recipient must match the exact approved project, image, revision and role',()=>{
  const snap={project:'demo',id:'test',sender:'a',approver:'b',recipient:'c',revision:'03'};
  const desk={project:'demo',applied:{approved:'b'},captures:[digest(snap)]};
  const person={id:'c',active:true,projects:['primary'],work:{role:'R08'}};
  assert.ok(snapshotPermission(desk,snap,person,'R08','open_snapshot'));
  for(const change of [{active:false},{id:'d'},{work:{role:'R04'}},{projects:[]}]){
    assert.ok(!snapshotPermission(desk,snap,{...person,...change},'R08','open_snapshot'));
  }
  assert.ok(!snapshotPermission(desk,{...snap,project:'other'},person,'R08','open_snapshot'));
  assert.ok(!snapshotPermission(desk,snap,person,'R08','issue_snapshot'));
});
