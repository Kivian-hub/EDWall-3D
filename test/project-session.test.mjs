import test from 'node:test';
import assert from 'node:assert/strict';
import {projectSession,loadInitialScene} from '../src/features/scene-session.js';
import {publicationLabels,readableChanges,readingError} from '../core/soma/reading.mjs';
import {LOCALES} from '../src/locale-core.js';
import {createCollaborationSessionStore,authorizeCollaborationRequest,collaborationRolePolicyIssue,
  COLLAB_ROLE_POLICY_SCHEMA_V2,COLLAB_SESSION_COOKIE} from '../server/collaboration.mjs';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import schema from '../core/soma/soma-schema-1.1.json' with {type:'json'};

test('Late events from a previous model cannot update the current progress',async()=>{
  const session=projectSession(),events=[],loads=[];
  const viewer={load(url,classes,config){
    const gate=Promise.withResolvers();
    loads.push({url,classes,config,gate});
    return gate.promise;
  }};
  const start=url=>session.start(async current=>{
    await loadInitialScene(viewer,url,new Map(),{format:'rvm',attUrl:url+'.att'},{
      spatialIndex:true,onProgress:v=>events.push(v),onPercent:v=>events.push(v)
    },current);
    if(current())events.push(url);
  });
  const first=start('A');
  loads[0].config.onProgress('first');
  const second=start('B');
  assert.equal(session.opening,second);
  assert.equal(loads[1].config.attUrl,'B.att');
  assert.equal(loads[1].config.spatialIndex,true);
  loads[0].config.onProgress('stale');
  loads[0].config.onPercent(80);
  loads[1].config.onPercent(100);
  loads[1].gate.resolve();
  await second;
  loads[0].gate.resolve();
  await first;
  assert.deepEqual(events,['first',100,'B']);
});

test('Only recent refusals in this session and the current project grants are displayed',()=>{
  const sessions=createCollaborationSessionStore();
  const actor={id:'reviewer',role:'reader',token:randomBytes(24).toString('hex'),projects:['primary','south']};
  const {token}=sessions.issue(actor);
  const all=Array.from({length:52},(_,i)=>sessions.denied(token,i%2?'primary':'south','export'));
  assert.deepEqual(sessions.history(token,actor),all.slice(-50).reverse());
  assert.deepEqual(sessions.history(token,{...actor,projects:['primary']}),all.filter((_,i)=>i>1&&i%2).reverse());
  assert.deepEqual(sessions.history(token,actor,'north'),[]);
  assert.deepEqual(sessions.history(sessions.issue(actor).token,actor),[]);
  sessions.revoke(token);
  assert.deepEqual(sessions.history(token,actor),[]);
});

test('A changed credential invalidates the original training session and its references',()=>{
  const sessions=createCollaborationSessionStore();
  const actor={id:'trainee',role:'reader',token:randomBytes(24).toString('hex'),projects:['primary']};
  const policy={schema:COLLAB_ROLE_POLICY_SCHEMA_V2,actors:[actor]};
  const policyFile=join(mkdtempSync(join(tmpdir(),'session-policy-')),'roles.json');
  const save=()=>writeFileSync(policyFile,JSON.stringify(policy));
  assert.ok(collaborationRolePolicyIssue({...policy,actors:[actor,{...actor,id:'other'}]}));
  save();
  const {token}=sessions.issue(actor);
  const request={headers:{cookie:COLLAB_SESSION_COOKIE+'='+token}};
  const check=()=>authorizeCollaborationRequest({request,method:'POST',pathname:'/api/models',sessions,policyFile});
  assert.match(check().reference.id,/^\d{6}-\d{6}-\d{6}$/);
  const original=actor.token;
  actor.token=randomBytes(24).toString('hex');save();
  assert.equal(check().status,403);
  assert.deepEqual(sessions.history(token,actor),[]);
  actor.token=original;save();
  assert.equal(check().status,401);
});

for(const lang of ['ru','en'])test('Readable comparisons preserve source keys, quantities and translated field names in '+lang,()=>{
  const id='abc0'.repeat(8);
  const data={Classes:[{id,name:'Насос',code:'PUMP'}],Sources:[{id:'project',name:id}]};
  const unchanged=JSON.stringify(data);
  assert.equal(publicationLabels(data,lang).name('Classes',id),'Насос');
  const changes=readableChanges(lang,data,data);
  const diff=changes('Sources',{version:'R1'},{...data.Sources[0],version:'R2'},['version']);
  assert.match(diff.lines[0],/R1 → R2/);
  const attrs=changes('Attributes',{maximum:90},{id,code:'M-102',maximum:89},['maximum']);
  assert.equal(attrs.label,'M-102');
  assert.match(attrs.lines[0],/90 → 89/);
  for(const spec of Object.values(schema.tables))for(const col of Object.keys(spec.columns)){
    assert.ok(LOCALES[lang]['somaField.'+col],col);
  }
  const messages=[diff,attrs,readingError('duplicate',lang,{loc:'A',fields:'parent_id, class_id',key:id}),
    readingError('mixed',lang,{loc:'B',key:'project_id'}),readingError('conflict',lang,{id})];
  assert.doesNotMatch(JSON.stringify(messages),/abc0|_id|somaField\.|undefined|\{\w+\}/);
  assert.equal(JSON.stringify(data),unchanged);
});
