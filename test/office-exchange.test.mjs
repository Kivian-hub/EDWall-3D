import test from 'node:test';
import assert from 'node:assert/strict';
import { projectGrants } from '../server/model-office.mjs';
import { verifyIndex } from '../server/coordination-delivery.mjs';
import { compareRisk } from '../server/geometry-risk.mjs';
import { sha } from '../server/coordination-ifc.mjs';

const zone={module:'M01',discipline:'ME'};
const actor={id:'reviewer',active:true,epoch:1,work:{role:'R04',zones:[zone]}};
const v1={revision:'V1',sha256:'a'.repeat(64)},v2={revision:'V2',sha256:'b'.repeat(64)};
const reference={...zone,id:'incoming',guid:'0'.repeat(22),revision:'V2',release:'r1',sourceSha256:v2.sha256,
  manifestSha256:'c'.repeat(64),index:'d'.repeat(64),upload:true};
const plan={project:'Demo',organization:'Company',contract:'Project',models:[v1,v2],pairs:[],references:[reference]};
const grants=p=>projectGrants(p,plan,'chair','admin').filter(g=>g.actions.includes('audit_links'));
test('Only the assigned expert and the matching model revision may read the Audit index',()=>{
  const access=grants(actor);
  assert.equal(access.length,1);
  assert.equal(access[0].scope.revision,'V2');
  assert.deepEqual(access[0].fields,['guid','tag','links']);
  assert.deepEqual(grants({...actor,work:{role:'R01',zones:[zone]}}),[]);
  assert.deepEqual(grants({...actor,work:{role:'R04',zones:[{...zone,module:'M02'}]}}),[]);
  assert.deepEqual(grants({...actor,active:false}),[]);
});
test('A pinned Audit upload retains provenance. A foreign document, edition or lookalike must not appear',()=>{
  const row={verified:true,tag:'AB-123',producer:'edwall-audit',document:'Demo-01',page:2,
    project:'Demo',revision:'V2',manifestSha256:reference.manifestSha256,
    release:'r1',documentRevision:'02',documentSha256:'e'.repeat(64)};
  const verify=(entry,bytes)=>verifyIndex(entry,bytes,'Demo',v2,'AB-123');
  const bytes=JSON.stringify([row]),entry={...reference,index:sha(bytes)};
  assert.equal(verify(entry,bytes)[0].documentRevision,'02');
  assert.throws(()=>verify(entry,bytes+' '));
  assert.throws(()=>verify({...entry,sourceSha256:v1.sha256},bytes));
  for(const change of [{project:'Other'},{release:'r2'},{producer:'CAD'},{tag:'АB-123'},{verified:false},
    {revision:'V3'},{documentSha256:'invalid'},{page:0},{manifestSha256:v1.sha256}]){
    const other=JSON.stringify([row,{...row,...change}]);
    assert.throws(()=>verify({...entry,index:sha(other)},other));
  }
});
test('Risk compares GUID pairs independent of ordering and exports no local references',()=>{
  const make=(id,status)=>({id,ids:['0'.repeat(22),'1'.repeat(22)],status,secret:'PRIVATE'});
  const first={ref:v1,checks:[make('A','clear'),make('B','intersection')]};
  const second={ref:v2,checks:[make('B','clear'),make('A','intersection')]};
  const result=compareRisk('Demo',first,second);
  assert.equal(result.introduced,1);
  assert.equal(result.cleared,1);
  assert.equal(result.remaining,1);
  const bytes=Buffer.from(result.pdf,'base64').toString('ascii');
  assert.match(bytes,/^%PDF-/);assert.ok(bytes.includes(v2.sha256));
  assert(!JSON.stringify(result).includes('PRIVATE')&&!bytes.includes('PRIVATE'));
  assert.throws(()=>compareRisk('Demo',first,{...second,checks:[second.checks[0]]}));
  assert.throws(()=>compareRisk('Demo',first,{...second,checks:[second.checks[1],second.checks[1]]}));
  second.checks[0].ids[0]='2'.repeat(22);
  assert.throws(()=>compareRisk('Demo',first,second));
});
