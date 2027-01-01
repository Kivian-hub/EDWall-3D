import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {siteSummary} from './site-check.mjs';
import { permits } from './model-scope.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const safe = s => typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(s);
const reject = (status=403) => {throw Object.assign(Error('Access denied'),{reviewStatus:status});};
const allowed = (condition,status) => { if(!condition)reject(status); };
const vector = p => Array.isArray(p) && p.length===3 && p.every(Number.isFinite);
const writable = new Set(['assign','reply','verify','confirm','record_actual','annotate']);
const readActions = new Set(['search','card','suggest','diagnose','filter','snapshot','count','export','history','inspect','compare','link']);
const digits = (p,q) => p.every((n,i)=>Math.abs(n-q[i])<=1e-6);
export function installation(plan,actual) {
  if(!vector(plan?.position)||!plan.tag)reject(422);
  if(!actual.tag && actual.position==null)return 'missing';
  allowed(typeof actual.tag==='string' && actual.tag && vector(actual.position),422);
  return actual.tag!==plan.tag?'tag':digits(plan.position,actual.position)?'match':'position';
}
function transition(record, actor, input, prior) {
  const {action,reason}=input;
  allowed(typeof reason==='string' && reason.trim() && reason.length<=1000,422);
  const previous=prior?.status || 'open';
  const next={action,actor:actor.id,reason,previous,revision:record.scope.revision,
    at:new Date().toISOString(),version:(prior?.version||0)+1};
  if(action==='assign'){
    allowed(record.pair && safe(input.responsible) && actor.id!==input.responsible &&
      /^\d{4}-\d\d-\d\d$/.test(input.due) && Number.isFinite(Date.parse(input.due)) &&
      new Date(input.due).toISOString().slice(0,10)===input.due,422);
    return {...next,responsible:input.responsible,due:input.due,status:'assigned'};
  }
  if(action==='reply'){
    allowed(previous==='assigned' && actor.id===prior.responsible);
    return {...next,status:'answered'};
  }
  if(action==='verify'){
    allowed(record.pair && ['clear','intersection'].includes(record.result) &&
      prior?.actor!==actor.id && (previous==='answered'||previous==='open'));
    return {...next,status:record.result==='clear'?'clear':'intersection',ids:record.pair};
  }
  if(action==='confirm'){
    allowed(record.scope.object_type==='model' && record.data.guid && record.data.tag && record.geometry &&
      actor.id!==record.author && !record.ambiguous);
    return {...next,status:'confirmed',source:record.geometry};
  }
  if(action==='record_actual'){
    allowed(record.scope.object_type==='installation');
    const status=installation(record.plan,input);
    return {...next,status,tag:input.tag??null,position:input.position??null};
  }
  return {...next,status:previous};
}
function runReview(db,source,actor,actors,input,recheck,policyFile) {
  const {project,action,fields,ids,query='',revision}=input;
  allowed(safe(project) && safe(revision) && actor.projects.includes('primary'));
  const key = id=>JSON.stringify([project,revision,id]);
  const requested=ids!==undefined;
  allowed(!requested || (Array.isArray(ids) && ids.length && ids.every(safe) && new Set(ids).size===ids.length));
  const items=source.records.filter(r=>r.scope.project===project && r.scope.revision===revision);
  const byId=new Map(items.map(r=>[r.scope.object_id,r]));
  allowed(byId.size===items.length);
  const get = id=>byId.get(id) || reject();
  const access=(row,op,columns,who=actor)=>!!row && permits(who,row.scope,op,columns) &&
    columns.every(f=>Object.hasOwn(row.data,f)) &&
    (row.scope.object_type!=='site' || (row.proof && digest(row.proof)===row.scope.package &&
      row.data.id===row.scope.object_id && row.data.tag===row.proof.line));
  const all = (op,columns,who=actor)=> {
    const result=requested?ids.map(get):items.filter(r=>access(r,op,columns,who));
    allowed(result.length && result.every(r=>access(r,op,columns,who)));
    return result;
  };
  const render = (row,columns)=>Object.fromEntries(columns.map(k=>[k,row.data[k]]));
  const load = id => db.prepare('SELECT body FROM review_events WHERE item=? ORDER BY version')
    .all(key(id)).map(r=>JSON.parse(r.body));
  if(['approve_scope','apply_scope','prepare_release'].includes(action)){
    allowed(requested && ids.length===1);
    const record=get(ids[0]), proposal=source.proposals?.[input.proposal];
    allowed(safe(input.proposal) && proposal && proposal.active===true && proposal.project===project &&
      (action==='prepare_release'?proposal.modelRevision===revision:proposal.revision===revision) && proposal.hash===input.hash && /^[a-f0-9]{64}$/.test(proposal.hash));
    const control=JSON.stringify(['scope',project,input.proposal,proposal.hash]);
    const log=db.prepare('SELECT body FROM review_events WHERE item=? ORDER BY version').all(control).map(r=>JSON.parse(r.body));
    const stage=log.length;
    if(action==='prepare_release'){
      allowed(stage===2 && proposal.account===actor.id && access(record,'export',['id','guid','tag']) &&
        record.data.guid===proposal.guid && log[1].actor!==actor.id && log[0].actor!==actor.id);
      return {approved:log[0].actor,applied:log[1].actor,actor:actor.id,hash:proposal.hash};
    }
    const approve=action==='approve_scope';
    allowed(proposal.account!==actor.id && stage===(approve?0:1) && actor.id!==log[0]?.actor &&
      actor.grants.some(g=>g.role===(approve?'R05':'R17') && permits({...actor,grants:[g]},record.scope,
        approve?'approve':'maintain',approve?['id']:['event'])));
    const event={actor:actor.id,action,previous:stage,status:stage+1,revision,at:new Date().toISOString(),reason:'scope-1 '+proposal.hash};
    recheck();
    db.prepare('INSERT INTO review_events(item,version,body) VALUES(?,?,?)').run(control,stage+1,JSON.stringify(event));
    return {version:stage+1};
  }
  const grantsRole=(who,row,op,columns,roles)=>who.grants.some(g=>roles.includes(g.role) &&
    permits({...who,grants:[g]},row.scope,op,columns));
  // The grant pins the whole proof in scope.package. No path or source
  // from the client, and no business decision made by opening the card.
  if(action==='card' && requested && ids.length===1 && get(ids[0]).scope.object_type==='site'){
    const row=get(ids[0]);
    allowed(access(row,'card',fields) && fields.includes('id') && fields.includes('tag') &&
      grantsRole(actor,row,'site_check',['id','tag','site'],['R06','R12']));
    const site=siteSummary(row.proof,row.scope);
    allowed(row.data.tag===site.line && row.data.id===row.scope.object_id);
    return {rows:[render(row,fields)],site};
  }
  if(readActions.has(action)){
    allowed(typeof query==='string' && query.length<=240);
    let list=all(action,fields);
    if(query){
      allowed(['search','suggest','filter'].includes(action));
      list=list.filter(r=>fields.some(f=>String(r.data[f]).includes(query)));
      if(action==='search'){
        const exact=list.filter(r=>fields.some(f=>String(r.data[f])===query));
        if(exact.length)list=exact;
      }
    }
    if(action==='count')return {count:list.length};
    if(action==='history'){
      allowed(requested && ids.length===1 && fields.includes('history'));
      return {events:load(ids[0])};
    }
    if(action==='link'){
      allowed(requested && ids.length===1 && fields.includes('tag') && fields.includes('links'));
      const tag=list[0].data.tag;
      allowed(input.tag===tag && !!tag);
      return {links:(source.audit || []).filter(r=>r.producer==='edwall-audit' && r.project===project &&
        r.tag===tag && r.revision===revision && r.verified===true && /^[a-f0-9]{64}$/.test(r.manifestSha256))
        .map(({document,page,manifestSha256})=>({document,page,manifestSha256}))};
    }
    return {rows:list.map(r=>render(r,fields))};
  }
  const recordView=(event,view,name)=>{
    recheck();
    db.prepare('INSERT INTO review_distribution(at,actor,event,owner,name,recipients) VALUES(?,?,?,?,?,?)')
      .run(new Date().toISOString(),actor.id,event,view.owner,name,JSON.stringify(Object.keys(view.audience)));
  };
  if(action==='save_view'){
    allowed(requested && safe(input.name) && ['report','chart','dashboard'].includes(input.kind));
    const list=all('create_'+input.kind,fields);
    const recipients=input.recipients??[];
    allowed(Array.isArray(recipients) && recipients.every(safe) && new Set(recipients).size===recipients.length);
    const audience={};
    for(const person of [actor.id,...recipients]){
      const who=actors.find(a=>a.id===person);
      allowed(who && who.active!==false && who.projects.includes('primary'));
      if(person!==actor.id)all('publish_group',fields);
      all('open_'+input.kind,fields,who);
      audience[person]=who.epoch;
    }
    const view={project,revision,fields,ids,audience,kind:input.kind,owner:actor.id,epoch:actor.epoch,
      reportHash:list.length===1 && list[0].scope.object_type==='risk'?list[0].scope.package:undefined,
      fingerprints:list.map(r=>digest([r.scope,render(r,fields)]))};
    recheck();
    db.prepare('INSERT INTO review_views(owner,name,body) VALUES(?,?,?) ON CONFLICT(owner,name) DO UPDATE SET body=excluded.body')
      .run(actor.id,input.name,JSON.stringify(view));
    recordView(recipients.length?'share':'save',view,input.name);
    return {saved:input.name};
  }
  if(['open_view','export_view','distribution','open_risk'].includes(action)){
    allowed(safe(input.owner) && safe(input.name));
    const row=db.prepare('SELECT body FROM review_views WHERE owner=? AND name=?').get(input.owner,input.name);
    allowed(row);
    const view=JSON.parse(row.body),owner=actors.find(a=>a.id===view.owner);
    allowed(owner && owner.active!==false && owner.epoch===view.epoch && view.project===project && view.revision===revision &&
      Object.hasOwn(view.audience,actor.id) && view.audience[actor.id]===actor.epoch);
    const rows=view.ids.map((id,i)=>{
      const r=get(id);
      allowed(digest([r.scope,render(r,view.fields)])===view.fingerprints[i] && access(r,'open_'+view.kind,view.fields) &&
        access(r,'create_'+view.kind,view.fields,owner) &&
        (view.owner===actor.id || access(r,'publish_group',view.fields,owner)) &&
        (action!=='export_view'||access(r,'export',view.fields)));
      return render(r,view.fields);
    });
    if(action==='distribution'){
      allowed(view.owner===actor.id);
      return {events:db.prepare('SELECT at,actor,event,recipients FROM review_distribution WHERE owner=? AND name=? ORDER BY rowid')
        .all(actor.id,input.name).map(row=>({...row,recipients:JSON.parse(row.recipients)}))};
    }
    const report=view.kind==='report' && view.ids.length===1 && get(view.ids[0]).scope.object_type==='risk'
      ? get(view.ids[0]) : null;
    const canRead=report && grantsRole(owner,report,'publish_group',view.fields,['R05']) &&
      grantsRole(actor,report,'read_pdf',['id','tag'],['R05','R08']);
    if(action==='open_risk'){
      allowed(canRead && report.scope.status==='issued' && /^[a-f0-9]{64}$/.test(report.scope.package) &&
        input.sha256===report.scope.package && view.reportHash===input.sha256);
      const pdf=readFileSync(policyFile+'.reports/'+input.sha256+'.pdf');
      allowed(pdf.subarray(0,5).toString()==='%PDF-' && createHash('sha256').update(pdf).digest('hex')===input.sha256);
      recordView(action,view,input.name);
      return {sha256:input.sha256,bytes:pdf.toString('base64')};
    }
    recordView(action,view,input.name);
    return {kind:view.kind,rows,...(canRead && view.reportHash?{reportHash:view.reportHash}:{})};
  }
  allowed(writable.has(action) && requested && ids.length===1);
  const record=get(ids[0]);
  // A host-fed legacy pair cannot be used to close an IFC coordination finding.
  if(['assign','reply','verify'].includes(action)){
    allowed(!source.coordination && record.scope.object_type==='clash' && Array.isArray(record.pair) &&
      record.pair.length===2 && new Set(record.pair).size===2 &&
      record.pair.every(id=>typeof id==='string' && /^[0-3][A-Za-z0-9_$]{21}$/.test(id)) &&
      grantsRole(actor,record,action,['id','history'],[action==='reply'?'R01':'R04']));
  }
  const required=action==='record_actual'?['id','tag','position']:action==='confirm'?['id','tag','guid']:['id','history'];
  allowed(access(record,action,required));
  const prior=load(ids[0]).at(-1);
  allowed(input.version===(prior?.version||0),409);
  if(action==='assign'){
    const recipient=actors.find(a=>a.id===input.responsible);
    allowed(recipient?.projects?.includes('primary') && access(record,'reply',required,recipient) &&
      grantsRole(recipient,record,'reply',required,['R01']));
  }
  const event=transition(record,actor,input,prior);
  recheck();
  db.prepare('INSERT INTO review_events(item,version,body) VALUES(?,?,?)').run(key(ids[0]),event.version,JSON.stringify(event));
  return {version:event.version,status:event.status};
}

// The host supplies the current immutable model index alongside the policy.
// It is never accepted from a browser or from a portable proposal.
export function reviewRequest({policyFile,dbPath,actor,input,revalidate}) {
  let db;
  try{
    const policy=JSON.parse(readFileSync(policyFile,'utf8'));
    const source=JSON.parse(readFileSync(policyFile+'.models.json','utf8'));
    const fingerprint=digest(source);
    allowed(source.schema==='edwall.3d.review/1' && Array.isArray(source.records) && input && typeof input==='object');
    function recheck(){
      const current=revalidate();
      allowed(current.allowed && current.scoped?.id===actor.id &&
        digest(policy)===digest(JSON.parse(readFileSync(policyFile,'utf8'))) &&
        fingerprint===digest(JSON.parse(readFileSync(policyFile+'.models.json','utf8'))));
    }
    recheck();
    db=new DatabaseSync(dbPath);
    db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS review_events(item TEXT,version INTEGER,body TEXT,PRIMARY KEY(item,version));'+
      'CREATE TABLE IF NOT EXISTS review_views(owner TEXT,name TEXT,body TEXT,PRIMARY KEY(owner,name));'+
      'CREATE TABLE IF NOT EXISTS review_distribution(at TEXT,actor TEXT,event TEXT,owner TEXT,name TEXT,recipients TEXT)');
    const result=runReview(db,source,actor,policy.actors,input,recheck,policyFile);
    recheck();
    db.exec('COMMIT');
    return {status:200,result};
  }catch(error){
    if(db?.isTransaction)db.exec('ROLLBACK');
    const status=error.reviewStatus || 503;
    return {status,result:{code:status===409?'STALE_VERSION':status===422?'INVALID_INPUT':status===403?'ACCESS_DENIED':'REVIEW_UNAVAILABLE'}};
  }finally{db?.close();}
}
