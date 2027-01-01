import test from 'node:test';
import assert from 'node:assert/strict';
import { registerCameras, manages } from '../server/office-views.mjs';
const dept=(id,role)=>({id,work:{role},active:true,epoch:1,grants:[],projects:['primary']});
const manager=dept('chair','R05'),operator=dept('technical','R17'),worker=dept('site','R12');
const ref={sha256:'c'.repeat(64),revision:'A',phase:'01'};
const row={elementId:'0'.repeat(22),tag:'T',placement:[0,0,1],attributes:{Module:'M01',RecordId:'tag-1',Discipline:'ME',Equipment:'EQ-000001'}};
function state(){
  const project='DEMO',plan={project,organization:'local',contract:'contract',models:[ref],pairs:[],design:'d'.repeat(64),map:'a'.repeat(64)};
  const policy={actors:[manager,operator,structuredClone(worker)],desk:{project,applied:{approved:'chair',actor:'technical'}}};
  policy.actors[2].work.view={record:'tag-1',module:'M01',guid:row.elementId};
  return {policy,source:{records:[],coordination:plan}};
}
test('Resolve only the exact named IFC object from an active, approved local assignment',()=>{
  const model={ref,records:new Map([[row.elementId,row]])};
  const {policy,source}=state();registerCameras(policy,source,model);
  assert.equal(source.records.length,1);
  const request=source.coordination.cameras[0];
  assert.equal(request.account,'site');
  assert.equal(source.records[0].data.evidence.tag,'T');
  assert.ok(manages(policy.desk,source.coordination,manager,'R05',request));
  assert.ok(!manages(policy.desk,source.coordination,operator,'R05',request));
  assert.ok(!manages(policy.desk,{...source.coordination,project:'other'},manager,'R05',request));
  assert.ok(!manages(policy.desk,source.coordination,manager,'R05',{...request,id:'other'}));
  const bad=state();bad.policy.actors[2].work.view.module='M02';
  assert.throws(()=>registerCameras(bad.policy,bad.source,model));
});
