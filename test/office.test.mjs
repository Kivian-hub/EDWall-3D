import test from 'node:test';
import assert from 'node:assert/strict';
import { approveAccess, projectGrants, validateSource } from '../server/model-office.mjs';
import { validGrant } from '../server/model-scope.mjs';
import { createCollaborationSessionStore } from '../server/collaboration.mjs';
import { progressStatus } from '../server/coordination.mjs';
const scope={project:'Demo',organization:'Company',contract:'Project',pairs:[],models:[
  {revision:'A',sha256:'a'.repeat(64),phase:'01'}],design:'d'.repeat(64),map:'e'.repeat(64)};
function setup(){
  const actors=['engineer','author','chair','admin','chief'].map((id,i)=>({id,epoch:1,active:true,grants:[],
    work:{role:['R04','R01','R05','R17','R06'][i],zones:[{module:'M1',discipline:'PI'}]}}));
  return {actors,desk:{project:'Demo',version:0,log:[]}};
}
const denied=fn=>assert.throws(fn,e=>e.reviewStatus===403);
test('The model registrar keeps the upload receipt while all old or revoked sessions stay invalid',()=>{
  const sessions=createCollaborationSessionStore();
  const before={...setup().actors[0],role:'reader',projects:['primary'],token:'local'};
  const after={...before,grants:projectGrants(before,scope,'chair','admin')};
  const first=sessions.issue(before),second=sessions.issue(before);
  assert.ok(!sessions.matches(first.token,after));
  for(const changes of [{active:false},{epoch:12},{id:'different'},{work:{role:'R05'}},{projects:[]}]){
    assert.equal(sessions.extendModelSession(first.token,before,{...after,...changes}),false);
  }
  assert.equal(sessions.extendModelSession(first.token,before,after),true);
  assert.equal(sessions.matches(first.token,after),true);
  assert.equal(sessions.matches(second.token,after),false);
  assert.equal(sessions.extendModelSession(first.token,after,before),false);
  sessions.revoke(second.token);
  assert.equal(sessions.extendModelSession(second.token,before,after),false);
});
test('An author claim and a preliminary decision never certify geometry',()=>{
  const current={status:'received',actor:'author'};
  assert.equal(progressStatus('comment_issues',current,'author'), 'commented');
  denied(()=>progressStatus('comment_issues',current,'unrelated'));
  const comment={status:'commented',actor:'author'};
  denied(()=>progressStatus('record_decision',comment,'author'));
  assert.equal(progressStatus('record_decision',comment,'chief'),'provisional');
  const decision={status:'provisional',actor:'chief'};
  assert.equal(progressStatus('review_progress',decision,'engineer',{pass:false}),'reopened');
  assert.equal(progressStatus('review_progress',decision,'engineer',{pass:true}),'clear_on_recheck');
  denied(()=>progressStatus('review_progress',current,'engineer',{pass:true}));
});
test('Access is approved and applied by different people against the same roster and version',()=>{
  const p=setup(),[eng,,chair,admin]=p.actors;
  const input={action:'office_approve',version:0,target:'*',mode:'enable'};
  denied(()=>approveAccess(p,eng,scope,input));
  denied(()=>approveAccess(p,admin,scope,{...input,action:'office_apply'}));
  approveAccess(p,chair,scope,input);
  assert.equal(eng.grants.length,0);
  const apply={action:'office_apply',version:1};
  denied(()=>approveAccess(p,chair,scope,apply));
  assert.throws(()=>approveAccess(p,admin,scope,{...apply,version:0}),e=>e.reviewStatus===409);
  const stale=structuredClone(p);
  stale.actors[0].work.zones[0].discipline='ME';
  denied(()=>approveAccess(stale,stale.actors[3],scope,apply));
  approveAccess(p,admin,scope,apply);
  assert.ok(eng.grants.some(g=>g.actions.includes('assign_issues')));
  assert.ok(eng.grants.every(g=>validGrant(g,eng)&&g.approved_by===chair.id&&g.applied_by===admin.id));
  assert.equal(admin.grants.length,0);
  assert.equal(p.desk.log.length,2);
  assert.ok(p.actors[1].grants.every(g=>!g.actions.includes('verify_issues')));
  approveAccess(p,chair,scope,{...input,version:2,target:eng.id,mode:'disable'});
  approveAccess(p,admin,scope,{...apply,version:3});
  assert.equal(eng.active,false);
  assert.equal(eng.grants.length,0);
  const revoked=eng.epoch;
  approveAccess(p,chair,scope,{...input,version:4,target:eng.id});
  approveAccess(p,admin,scope,{...apply,version:5});
  assert.equal(eng.active,true);
  assert.ok(eng.epoch>revoked && eng.grants.every(g=>validGrant(g,eng)));
});
test('Model input cannot replace a previous revision or be uploaded by an unassigned employee',()=>{
  const [eng,author,,admin]=setup().actors;
  const ref=scope.models[0];
  denied(()=>validateSource(admin,ref,ref,0));
  denied(()=>validateSource(author,ref,ref,0));
  denied(()=>validateSource(eng,ref,{...ref,sha256:'f'.repeat(64)},0));
  assert.throws(()=>validateSource(eng,ref,ref,1));
  validateSource(eng,ref,ref,0);
  denied(()=>validateSource(eng,null,ref,0));
  denied(()=>validateSource(author,null,ref,0));
  author.work.coordinator=true;
  validateSource(author,null,ref,0);
  assert.equal(projectGrants(admin,scope,'chair','other').length,0);
});

test('Review filters belong to one signed-in tab and cannot restore results or grant scope',async()=>{
  const {reviewFilters}=await import('../server/review-page.mjs');
  let saved;
  const storage={getItem:()=>saved,setItem:(_,v)=>{saved=v;},removeItem:()=>{saved=undefined;}};
  const fields={project:{value:'Example'},query:{value:'P-45'},coordination:{open:true},zone:{value:'M03'},rows:{value:'private'}};
  const create=()=>reviewFilters({el:id=>fields[id],storage});
  const active=create();
  active.bind('alice','public-session-id');
  active.save();
  assert.ok(saved && !saved.includes('private'));
  fields.project.value='';fields.coordination.open=false;
  create().bind('alice','public-session-id');
  assert.equal(fields.project.value,'Example');assert.equal(fields.coordination.open,true);
  for(const [actor,id] of [['alice','other-session'],['bob','public-session-id']]){
    active.save();fields.project.value='';
    create().bind(actor,id);
    assert.equal(fields.project.value,'');assert.equal(saved,undefined);
    fields.project.value='Example';
  }
  active.save();active.reset();active.save();
  assert.equal(saved,undefined);assert.equal(fields.query.value,'');assert.equal(fields.zone.value,'M01');
});
