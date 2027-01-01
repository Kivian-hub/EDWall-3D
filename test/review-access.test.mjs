import test from 'node:test';
import assert from 'node:assert/strict';
import {requiredCollaborationRole, createCollaborationSessionStore} from '../server/collaboration.mjs';
import {reviewResources} from '../server/review-resources.mjs';

test('Deleting a project requires approval rights, editing its contents remains separate',()=>{
  assert.equal(requiredCollaborationRole('DELETE','/api/projects'),'approver');
  assert.equal(requiredCollaborationRole('POST','/api/projects'),'editor');
  assert.equal(requiredCollaborationRole('DELETE','/projects/sample/api/models/5'),'editor');
});

test('New sessions replace the oldest active session when the store is full',()=>{
  const store=createCollaborationSessionStore({maxSessions:2});
  const first=store.issue({id:'first',token:'alpha'});
  const second=store.issue({id:'second',token:'beta'});
  const third=store.issue({id:'third',token:'gamma'});
  assert.equal(store.get(first.token),null);
  assert.equal(store.get(second.token).actorId,'second');
  assert.equal(store.get(third.token).actorId,'third');
});

test('Review serves its local dependencies only, with current permission',async()=>{
  const error=(_,code)=>code;
  const permit={tectumRevalidateActor:()=>({allowed:true})};
  const response={writeHead:status=>assert.equal(status,200),end:body=>body.length};
  assert.equal(await reviewResources(permit,response,'/review/unknown.js',error),404);
  assert.equal(await reviewResources({tectumRevalidateActor:()=>({allowed:false})},response,'/review/net-fetch.mjs',error),403);
  for(const name of ['three.module.js','three.core.js','pdf.min.mjs','pdf.worker.min.mjs','net-fetch.mjs','allowlist.mjs','policy.mjs','errors.mjs'])
    assert.ok(await reviewResources(permit,response,'/review/'+name,error)>100);
});

import {provisionDirectory} from '../server/office-directory.mjs';
import {loginCollaborationActor,collaborationRolePolicyIssue} from '../server/collaboration.mjs';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

test('The staff directory stores verifiers and returns new credentials only at setup',t=>{
  const dir=mkdtempSync(join(tmpdir(),'edwall-directory-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const policyFile=join(dir,'directory.json'),source=join(dir,'source.json');
  writeFileSync(source,'{}');writeFileSync(source+'.map','[]');
  const pin='1'.repeat(64);
  const credentials=provisionDirectory(policyFile,{project:'A',organization:'Client',contract:'Supply',
    staff:[{id:'owner',role:'R05'},{id:'operator',role:'R17'}],
    originals:[{revision:'01',phase:'Review',sha256:pin}],books:{first:pin,recheck:pin,replies:pin},
    design:source,map:source+'.map'});
  const sessions=createCollaborationSessionStore(),raw=readFileSync(policyFile,'utf8');
  const policy=JSON.parse(raw);
  for(const {id,token} of credentials){
    assert.equal(raw.includes(token),false);
    const actor=policy.actors.find(row=>row.id===id);
    assert.match(actor.tokenSha256,/^[a-f0-9]{64}$/);
    const login=credential=>loginCollaborationActor({actorId:id,credential,policyFile,sessions});
    assert.equal(login(token).allowed,true);
    assert.equal(login(actor.tokenSha256).allowed,false);
  }
  const [first,second]=credentials;
  const sign=(user,credential)=>loginCollaborationActor({actorId:user.id,credential,policyFile,sessions});
  for(let i=0;i<7;i++) assert.equal(sign(first,'invalid').status,401);
  assert.equal(sign(first,first.token).status,429);
  assert.equal(sign(second,second.token).allowed,true);
  const legacy=structuredClone(policy);
  for(const [i,actor] of legacy.actors.entries()){
    delete actor.tokenSha256;
    actor.token=credentials[i].token;
  }
  assert.equal(collaborationRolePolicyIssue(legacy),'');
  assert.equal(collaborationRolePolicyIssue({...policy,actors:[{...policy.actors[0],token:'extra'}]}),'role-policy-actor');
  const sameKey={...legacy.actors[1],token:credentials[0].token};
  assert.equal(collaborationRolePolicyIssue({...policy,actors:[policy.actors[0],sameKey]}),'role-policy-actor');
});
