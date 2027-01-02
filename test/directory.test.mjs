import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provisionDirectory } from '../server/office-directory.mjs';
import { projectGrants } from '../server/model-office.mjs';
import { validGrant, permits } from '../server/model-scope.mjs';
import { cookieToken, collaborationRolePolicyIssue, sessionCookieName } from '../server/collaboration.mjs';
import { manages, registerCameras } from '../server/office-views.mjs';

test('Directory installations have no approval events, independent scopes and a restricted named view', t=>{
  const dir=mkdtempSync(join(tmpdir(),'edwall-config-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'policy'),source=join(dir,'input');
  writeFileSync(source,'{}');
  writeFileSync(source+'.map','[]');
  const pin='a'.repeat(64), ref={revision:'A',phase:'01',sha256:pin};
  const zone={module:'M01',discipline:'ME'},guid='1'.repeat(22);
  const view={module:'M01',record:'P-01',guid,contractor:'A',package:'sub'};
  const staff=[{id:'engineer',role:'R04',zones:[zone]},{id:'manager',role:'R05'},
    {id:'designer',role:'R01',zones:[zone]},{id:'recipient',role:'R11',view}];
  provisionDirectory(file,{project:'Plant',organization:'Local',contract:'X',originals:[ref],staff,
    design:source,map:source+'.map',books:{first:pin,recheck:pin,replies:pin},assignments:'directory'});
  const policy=JSON.parse(readFileSync(file)),data=JSON.parse(readFileSync(file+'.models.json'));
  const [expert,manager,author,recipient]=policy.actors;
  assert.deepEqual(policy.desk.log,[]);
  assert.ok(!policy.actors.some(a=>a.grants.length));
  assert.equal(policy.desk.applied.approved,undefined);
  const plan=data.coordination;
  plan.models.push(ref);
  expert.grants=projectGrants(expert,plan);
  author.grants=projectGrants(author,plan);
  const [g]=expert.grants;
  assert.ok(permits(expert,g.scope,'verify_issues',['id']));
  assert.ok(!permits(author,g.scope,'verify_issues',['id']));
  assert.ok(!permits(expert,{...g.scope,module:'M02'},'verify_issues',['id']));
  assert.ok(!permits(expert,{...g.scope,project:'Other'},'verify_issues',['id']));
  for(const change of [{directory:pin},{epoch:2},{role:'R01'},{approved_by:'manager'},{actions:['approve_camera']}]){
    assert.ok(!validGrant({...g,...change},expert));
  }
  const record={elementId:guid,tag:'T1',attributes:{Module:'M01',Discipline:'ME',RecordId:'P-01',Equipment:'Equipment'}};
  registerCameras(policy,data,{ref,records:new Map([[guid,record]])});
  const [request]=plan.cameras;
  assert.ok(manages(policy.desk,plan,manager,'R05',request));
  assert.ok(!manages(policy.desk,plan,author,'R05',request));
  assert.ok(!manages(policy.desk,plan,manager,'R05',{...request,account:author.id}));
  assert.ok(!permits(recipient,g.scope,'model_scene',['id']));
  assert.equal(collaborationRolePolicyIssue(policy),'');
  delete policy.desk.applied;
  assert.ok(collaborationRolePolicyIssue(policy));
});

test('A second review server does not replace the first project session',()=>{
  const first={directoryLogin:true,socket:{localPort:3001}},second={directoryLogin:true,socket:{localPort:3002}};
  const headers={cookie:sessionCookieName(first)+'=one; '+sessionCookieName(second)+'=two'};
  assert.equal(cookieToken({...first,headers}),'one');
  assert.equal(cookieToken({...second,headers}),'two');
  assert.equal(cookieToken({headers}),'');
  assert.equal(cookieToken({...first,headers:{cookie:sessionCookieName(second)+'=two'}}),'');
});
