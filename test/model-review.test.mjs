import test from 'node:test';
import {cameraPose,cameraControlScope} from '../server/personal-camera.mjs';
import {changes} from '../core/ifc/revision-changes.mjs';

test('Review keeps duplicates, additions, removals and lookalike letters separate',()=>{
  const a={guid:'1',tag:'PS',record:'001'},b={guid:'2',tag:'TX',record:'002'};
  const events=changes([a,b],[{...a,tag:'РS'},{...b,guid:'3',tag:'РS'}]);
  assert.deepEqual(events.map(row=>row.type),['duplicate','mixed-script','removed','added']);
  assert.equal(a.tag,'PS');
});
import assert from 'node:assert/strict';
import {physicalFacts,projectFacts} from '../core/exchange/model-facts.mjs';
import {permits} from '../server/model-scope.mjs';
import {installation} from '../server/model-review.mjs';
import {createCollaborationSessionStore} from '../server/collaboration.mjs';

test('One IFC element stays one fact, with the original GlobalId and only the selected fields',()=>{
  const el={guid:'1KM_Kgor1PVQsoj$a6dRnR',tag:'P-001',psets:{'EDWall.Project':'Plant','EDWall.Module':'M01',
    'EDWall.Discipline':'ME','EDWall.RecordId':'0001', 'Table.title':'private'}};
  const facts=physicalFacts([el,{...el,guid:'other'}],'Plant');
  assert.deepEqual(projectFacts(facts,'Plant',[el.guid],['Module','Discipline']),
    [{elementId:el.guid,tag:'P-001',attributes:{Module:'M01',Discipline:'ME'}}]);
  assert.deepEqual(projectFacts(facts,'Plant',['other'],['RecordId']).map(x=>x.elementId),['other']);
  assert.deepEqual(projectFacts(facts,'Plant','all',['RecordId']).map(x=>x.elementId),[el.guid,'other']);
  assert.throws(()=>projectFacts(facts,'Plant',[],['Module']));
  assert.throws(()=>projectFacts(facts,'Plant','all',['Table.title']));
  assert.throws(()=>physicalFacts([el,el],'Plant'));
  assert.throws(()=>physicalFacts([el],'Foreign'));
});

test('Scope is checked as a complete tuple and single grant. No field union or old session after an epoch change',()=>{
  const scope={project:'Plant',organization:'A',contract:'CT-01',module:'M01',discipline:'ME',
    package:'Pkg',status:'review',revision:'01',object_type:'model',object_id:'0001'};
  const grant={scope,account:'reviewer',role:'R04',approved_by:'owner',applied_by:'operator',
    actions:['inspect'],fields:['id'],epoch:1};
  const actor={id:'reviewer',epoch:1,role:'reader',token:'training',grants:[grant,{...grant,fields:['tag']}]};
  assert(permits(actor,scope,'inspect',['id']));
  assert(!permits(actor,scope,'inspect',['id','tag']));
  for(const k of Object.keys(scope))assert(!permits(actor,{...scope,[k]:''},'inspect',['id']));
  const sessions=createCollaborationSessionStore();
  const {token}=sessions.issue(actor);
  assert(sessions.matches(token,actor));
  assert(!sessions.matches(token,{...actor,epoch:2}));
  assert(!permits({...actor,epoch:2},scope,'inspect',['id']));
});

test('Installation does not silently replace an approved tag or treat a missing reading as a match',()=>{
  const plan={tag:'A-01',position:[1,2,0]};
  assert.equal(installation(plan,plan),'match');
  assert.equal(installation(plan,{...plan,tag:'A-1'}),'tag');
  assert.equal(installation(plan,{...plan,position:[1.25,2,0]}),'position');
  assert.equal(installation(plan,{}),'missing');
  assert.throws(()=>installation(plan,{tag:'A-01',position:[1,2,null]}));
});

import {siteSummary} from '../server/site-check.mjs';
import {createHash} from 'node:crypto';

test('Site review checks the applicable sheet, separate actors, units, reinspection and immutable scope',()=>{
  const pages=Object.fromEntries(['08.10',...Array.from({length:11},(_,i)=>'09.'+String(i+2).padStart(2,'0'))]
    .map((v,i)=>[v,(i+1).toString(16).repeat(64)]));
  const model={line:'Pipe',module:'A',discipline:'PI',guid:'1KM_Kgor1PVQsoj$a6dRnR',
    control:'V1',candidate:'V2',controlHash:'a'.repeat(64),candidateHash:'b'.repeat(64)};
  for(const approved of [true,false]){
    const revision=approved?'01':'00',x=approved?13320:13200;
    const proof={project:'Plant',line:'Pipe',pages,model,original:13200,observed:13320,
      decision:{change:'CR',request:'RFI',outcome:approved?'approved':'rejected',x},
      issue:{revision,originalRevision:'00',newRevision:'01',change:'CR',request:'RFI',sender:'Plant-R23',recipient:'Plant-R19',x},
      contractor:{actor:'Plant-R19',inspection:'АН-17',revision,x},
      witness:{actor:'Plant-R21',inspection:'АН-17',revision,x,checked:true},
      asBuilt:{line:'Pipe',change:'CR',original:13200,x}};
    const scope=input=>({project:'Plant',revision,module:'A',discipline:'PI',object_type:'site',
      status:'issued',object_id:'Support',package:createHash('sha256').update(JSON.stringify(input)).digest('hex')});
    const summary=siteSummary(proof,scope(proof));
    assert.equal(summary.x,x);
    assert.equal(summary.releaseAllowed,false);
    for(const [field,change] of [['contractor',{x:13.32}],['witness',{actor:'Plant-R19'}],['witness',{inspection:'AH-17'}],['issue',{revision:'02'}],
      ['model',{candidate:'V1'}],['asBuilt',{line:'Other'}],['pages',{'09.06':null}]]){
      const changed={...proof,[field]:{...proof[field],...change}};
      assert.throws(()=>siteSummary(changed,scope(proof)));
      assert.throws(()=>siteSummary(changed,scope(changed)));
    }
  }
});

import { measureModel, reassess } from '../server/coordination-ifc.mjs';
import { panelMetrics, sceneData } from '../server/coordination-panel.mjs';
import { deliveryScope } from '../server/coordination-delivery.mjs';

test('Rechecks compare actual GUID, field and restored identity, independent of any claimed verdict',()=>{
  const item={id:'P-1',disc:'ME',module:'M01',eq:'A',tag:'Pump',attrs:{width:'400'},eqattrs:{serial:'xyz'}};
  const guid='1KM_Kgor1PVQsoj$a6dRnR';
  const model={expected:new Map([[guid,item]]),records:new Map(),ref:{revision:'V1'},pairs:[],tags:new Map()};
  const scan=()=>measureModel({project:'P',pairs:[]},model,()=>true);
  const missing=scan().issues[0];
  assert.equal(missing.kind,'missing');
  const attrs={Module:'M01',Discipline:'ME',RecordId:'P-1',Equipment:'A','EDWall_Properties.width':'477','EDWall_Equipment.serial':'xyz'};
  model.records.set(guid,{tag:'Pump',attributes:attrs});model.tags.set('Pump',1);
  assert.equal(reassess(missing,model).pass,false);
  const width=scan().issues[0];
  assert.equal(width.guid,guid);assert.equal(width.field,'EDWall_Properties.width');
  assert.equal(reassess(width,model).pass,false);
  attrs[width.field]='400';
  assert.equal(reassess(width,model).pass,true);
  assert.equal(reassess(missing,model).status,'restored');
  attrs.RecordId='P-2';assert.equal(reassess(width,model).pass,false);
  model.expected.clear();
  const extra=scan().issues[0];
  assert.equal(extra.kind,'extra');assert.equal(reassess(extra,model).pass,false);
  model.records.clear();assert.equal(reassess(extra,model).status,'removed');
});
test('A geometry check cannot clear a missing second object or a different pair',()=>{
  const issue={pair:['a','b'],id:'CL-1'};
  const facts={pairs:[{id:issue.id,ids:issue.pair,status:'clear'}],expected:new Map([['a',{id:'A'}],['b',{id:'B'}]]),
    records:new Map([['a',{attributes:{RecordId:'A'}}]])};
  assert.equal(reassess(issue,facts).status,'unresolved');
  facts.records.set('b',{attributes:{RecordId:'B'}});
  assert.equal(reassess(issue,facts).pass,true);
  facts.pairs[0].status='intersection';assert.equal(reassess(issue,facts).pass,false);
  facts.pairs[0].ids=['a','c'];assert.throws(()=>reassess(issue,facts));
});
test('Module map and overdue days use measured values including zero, without tag histograms',()=>{
  const row=(responsible,status)=>({issue:{id:'F'},events:[{action:'assign_issues',responsible,due:'2026-10-26'},{status}]});
  const data=panelMetrics({quality:[{module:'A',discipline:'ME',valid:0,fields:16,filled:10}],checks:[],
    rows:[row('author','unresolved'),row('other','verified')],asOf:'2026-12-30'},[]);
  assert.equal(data.quality[0].validPercent,0);assert.equal(data.quality[0].completePercent,62.5);
  assert.deepEqual(data.overdue.map(x=>x.days),[65,0]);
});
test('Snapshot scope binds revision, recipient and image. A scene excludes all unauthorized meshes',()=>{
  const base={project:'P',organization:'EPC',contract:'CT'},ref={revision:'V3',sha256:'a'.repeat(64)};
  const image={id:'view',module:'A',discipline:'ME',sha256:'b'.repeat(64),recipient:'A'};
  const scope=entry=>deliveryScope(base,ref,'snapshot',entry).package;
  assert.notEqual(scope(image),scope({...image,recipient:'B'}));
  assert.notEqual(scope(image),scope({...image,sha256:'c'.repeat(64)}));
  const model={ref,records:new Map([['guid',{attributes:{Module:'A',Discipline:'ME'}}]]),
    scene:{elements:[['guid']],parts:[{elemIdx:0,gIdx:0,matrix:[1]}],geometries:[{triangles:1,verts:[1],inds:[0]}]}};
  assert.throws(()=>sceneData(model,()=>false,'A'));
  assert.throws(()=>sceneData(model,()=>true,'B'));
  assert.equal(sceneData(model,()=>true,'A').objects,1);
});
test('A personal view is bound to the exact assignment even when the same GUID appears twice',()=>{
  const plan={project:'P',design:'design',map:'mapping',pairs:[]},ref={revision:'V1',sha256:'a'.repeat(64)};
  const assignment={key:'task',account:'one',approver:'IM',operator:'IT',role:'R11',id:'sheet'};
  const row={scope:{project:'P',module:'M01',discipline:'ME',contract:'C',organization:'EPC',revision:'V1'},
    data:{id:'sheet',evidence:{guid:'1'.repeat(22),contractor:'A'}}};
  const control=cameraControlScope(plan,ref,assignment,row);
  assert.equal(cameraControlScope(plan,ref,assignment,row,true).object_type,'service');
  for(const change of [{account:'two'},{approver:'new'},{operator:'new'},{id:'other'},{role:'R12'}]){
    assert.notEqual(control.package,cameraControlScope(plan,ref,{...assignment,...change},row).package);
  }
  row.data.evidence.contractor='B';
  assert.notEqual(control.package,cameraControlScope(plan,ref,assignment,row).package);
  for(const invalid of [null,[],[0,0,0],[4,0,1],[0,-2,1],[0,0,6],[0,0,Infinity],[0,0,'1'],[0,1,1,1]])
    assert.throws(()=>cameraPose(invalid));
  assert.deepEqual(cameraPose([0,0,1]),[0,0,1]);
});
test('Personal camera selection omits adjacent same-discipline geometry and rejects incomplete sets',()=>{
  const ids=['1','2','3'].map(n=>n.repeat(22));
  const model={records:new Map(ids.map(id=>[id,{attributes:{Module:'M01',Discipline:'ME'}}])),
    scene:{elements:ids.map(id=>[id]),parts:ids.map((id,i)=>({elemIdx:i,gIdx:i,matrix:[i]})),
      geometries:ids.map((id,i)=>({triangles:1,verts:[i],inds:[i]}))}};
  const view=sceneData(model,()=>true,'M01',[ids[0],ids[2]]);
  assert.deepEqual(view.instances.map(x=>x.guid),[ids[0],ids[2]]);
  assert.deepEqual(view.meshes.map(x=>x.vertices),[[0],[2]]);
  assert.throws(()=>sceneData(model,()=>true,'M01',[ids[0],'0'.repeat(22)]));
  assert.throws(()=>sceneData(model,()=>false,'M01',[ids[1]]));
});
