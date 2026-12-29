import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { modelSource } from '../server/hub-client.mjs';

test('model exchange reads grouped values and excludes local edits and unverified codes', async t => {
  const dir=await mkdtemp(join(tmpdir(),'model-exchange-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const data=Buffer.from('{"elements":[["a","Valve"],["b","Valve"]],"meta":{\n'+
    '"a":{"tag":"001","name":"Source","ifcClass":"Valve"},\n"b":{"tag":"002"}\n},"stats":{}}');
  const header=Buffer.from(new Uint32Array([0x4d443350,1,0,2,0,data.length]).buffer);
  await writeFile(join(dir,'mesh.gz'),gzipSync(Buffer.concat([header,data])));
  const catalog={models:{list:()=>[{id:1,meshFilename:'mesh.gz',meshStatus:'ready'}]},
    tags:()=>[{code:'001',geometryIds:['a'],displayName:'Spreadsheet'},
      {code:'From a document',geometryIds:['b']},{code:'Local',geometryIds:[]}]};
  const source=modelSource({catalog,baseDataDir:dir,meshCacheDir:dir});
  assert.deepEqual((await source()).records,[{tag:'001',name:'Source',class:'Valve',storey:'',ids:['a']}]);
  await writeFile(join(dir,'audit-access.json'),JSON.stringify({schema:'edwall.3d.audit-access.v1',allow:[]}));
  assert.deepEqual((await source()).records,[]);
});
