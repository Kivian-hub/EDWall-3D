import { readFileSync, writeFileSync, renameSync, existsSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { coordinationScope } from './coordination.mjs';
import { binding, check, digest, hash, safe, sha, pinned, readRevision, measureModel } from './coordination-ifc.mjs';
import { deliveryScope } from './coordination-delivery.mjs';
import { validGrant } from './model-scope.mjs';
import { readReports } from './office-books.mjs';
import { registerCameras } from './office-views.mjs';
import { stageCapture,snapshotPermission } from './snapshot-office.mjs';

const workActions = {
  R01:['issue_inbox','receive_issues','reply_issues','comment_issues'],
  R04:['scan_model','assign_issues','verify_issues','issue_report','model_scene','model_panel','save_panel','open_panel','review_progress','review_book',
    'notice_list','issue_notice','export_notice','export_panel','export_risk'],
  R12:['notice_list','acknowledge_notice','export_notice'],
  R06:['decision_inbox','record_decision']
};
const columns=['id','guid','properties','geometry','history'];
const roster=p=>digest(p.actors.map(a=>[a.id,a.work,a.active,a.epoch]));
const supervision=role=>['R05','R17'].includes(role);
function event(desk,actor,action,detail){
  const entry={actor:actor.id,action,version:++desk.version,at:new Date().toISOString(),...detail};
  desk.log.push(entry);
  return entry;
}
export function projectGrants(person,plan,approved,applied){
  const {id:account,work,epoch}=person,role=work?.role;
  const grants=[];
  if(!person.active || !work)return grants;
  function add(scope,actions,fields){
    const grant={account,epoch,role,scope,actions,fields,approved_by:approved,applied_by:applied};
    check(validGrant(grant,person));
    grants.push(grant);
  }
  for(const ref of plan.models){
    for(const zone of work.zones||[]){
      if(workActions[role])add(coordinationScope(plan,ref,zone.module,zone.discipline),workActions[role],role==='R12'?['id','history']:columns);
      for(const row of plan.audit||[]){
        if(role==='R04' && row.revision===ref.revision && zone.module===row.module && zone.discipline===row.discipline)
          add(deliveryScope(plan,ref,'audit',row),['export_audit'],['guid','tag','properties']);
      }
      for(const row of plan.references||[]){
        if(role==='R04' && row.upload && row.revision===ref.revision && row.sourceSha256===ref.sha256 &&
          zone.module===row.module && zone.discipline===row.discipline)
          add(deliveryScope(plan,ref,'reference',row),['audit_links'],['guid','tag','links']);
      }
    }
  }
  return grants;
}
export function approveAccess(policy,actor,plan,input){
  const {desk,actors}=policy,approval=input.action==='office_approve';
  const role=actor.work?.role,byId=id=>actors.find(x=>x.id===id);
  check(actor.active && desk.project===plan.project && role===(approval?'R05':'R17'));
  check(desk.version===input.version,409);
  if(approval){
    const {mode,target}=input;
    check(!desk.pending && ['enable','disable'].includes(mode));
    const initial=target==='*',person=byId(target);
    check(initial ? !desk.applied && mode==='enable' :
      desk.applied && person?.work && !supervision(person.work.role) && person.active===(mode==='disable'));
    desk.pending=event(desk,actor,input.action,{mode,target,roster:roster(policy),basis:binding(plan)});
  }else{
    const request=desk.pending;
    check(input.action==='office_apply' && request && request.actor!==actor.id && request.roster===roster(policy) &&
      request.basis===binding(plan) && byId(request.actor)?.active && byId(request.actor).work.role==='R05');
    const initial=request.target==='*';
    for(const person of actors){
      if(!person.work || supervision(person.work.role) || (!initial && request.target!==person.id))continue;
      if(!initial){person.active=request.mode==='enable';person.epoch++;}
      person.grants=projectGrants(person,plan,request.actor,actor.id);
    }
    const result=event(desk,actor,input.action,{request:request.version,approved:request.actor,mode:request.mode,target:request.target});
    if(initial)desk.applied=result;
    delete desk.pending;
  }
}
export function validateSource(actor,original,ref,exists){
  check(actor.active && (original?actor.work?.role==='R04':actor.work?.role==='R01' && actor.work.coordinator));
  check(safe(ref.revision) && safe(ref.phase) && hash(ref.sha256),422);
  check(!original || original.revision===ref.revision && original.sha256===ref.sha256 && original.phase===ref.phase);
  check(!exists,409);
}
function replace(file,obj){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{writeFileSync(tmp,JSON.stringify(obj),{flag:'wx',mode:0o600});renameSync(tmp,file);}
  finally{if(existsSync(tmp))unlinkSync(tmp);}
}
// No client supplies a decision, a destination path, grants or geometric facts.
async function received(plan,dir,dbPath,refs){
  const scans=[];
  for(const ref of refs)scans.push(measureModel(plan,await readRevision(dir,plan,ref),()=>true));
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    check(db.prepare("SELECT 1 FROM sqlite_master WHERE name='review_events'").get(),409);
    const statement=db.prepare('SELECT body FROM review_events WHERE item=? ORDER BY version');
    for(const {ref,issues} of scans)for(const issue of issues){
      const key=JSON.stringify(['issue',plan.project,ref.revision,ref.sha256,binding(plan),issue.id]);
      const events=statement.all(key).map(x=>JSON.parse(x.body));
      const assignment=events.findLast(e=>e.action==='assign_issues');
      check(assignment && assignment.observation===digest(issue) && events.some(e=>e.version>assignment.version &&
        e.action==='receive_issues' && e.actor===assignment.responsible && e.observation===assignment.observation),409);
    }
  }finally{db.close();}
}
function display(policy,plan,actor){
  const {desk,actors}=policy,role=actor.work.role;
  const info={role,actor:actor.id,version:desk.version,project:desk.project,enabled:!!desk.applied,
    coordinator:actor.work.coordinator===true};
  if(supervision(role))Object.assign(info,{log:desk.log,pending:desk.pending,
    roster:actors.filter(a=>a.work).map(a=>({id:a.id,role:a.work.role,active:a.active,zones:a.work.zones||[]}))});
  if(!desk.applied || !actor.active)return info;
  if(['R04','R05'].includes(role))info.captures=(plan.snapshots||[]).filter(s=>snapshotPermission(desk,s,actor,role,'snapshot_log'));
  if(['R04','R12'].includes(role))info.modules=[...new Set(actor.work.zones.map(z=>z.module))].sort();
  if(role==='R04'){
    info.authors=actors.filter(a=>a.active && a.work?.role==='R01').flatMap(a=>a.work.zones.map(z=>({...z,id:a.id})));
    info.deadlines=Object.fromEntries(plan.pairs.map(p=>[p.id,p.due]));
    info.expected=desk.originals[plan.models.length];
    info.audit=(plan.audit||[]).filter(r=>actor.work.zones.some(z=>z.module===r.module && z.discipline===r.discipline));
    info.references=(plan.references||[]).filter(r=>r.upload && actor.grants.some(g=>
      g.actions.includes('audit_links') && g.scope.object_id===r.id && g.scope.revision===r.revision))
      .map(({id,guid,revision})=>({id,guid,revision}));
    info.sources=plan.localReports;
    info.hasReplies=Array.isArray(plan.replies);
  }
  if(workActions[role])info.models=plan.models.filter(ref=>actor.grants.some(g=>g.scope.revision===ref.revision &&
    g.scope.package===ref.sha256 && g.scope.object_type==='coordination' && g.scope.object_id===binding(plan)));
  return info;
}
export async function modelOffice({actor,input,dbPath,policyFile,revalidate,onRegistered}){
  try{
    const files=[policyFile,policyFile+'.models.json'],dir=policyFile+'.inputs';
    const [p,s]=files.map(f=>readFileSync(f));
    const policy=JSON.parse(p),source=JSON.parse(s),plan=source.coordination;
    const {desk}=policy;
    const checkNow=()=>{
      const next=revalidate();
      check(next.allowed && next.scoped?.id===actor.id && digest(next.scoped)===digest(actor) &&
        p.equals(readFileSync(files[0])) && s.equals(readFileSync(files[1])));
    };
    checkNow();
    check(actor.active && actor.work && actor.projects.includes('primary') && desk && desk.project===input.project &&
      source.schema==='edwall.3d.review/1' && plan?.project===desk.project);
    const who=policy.actors.find(a=>a.id===actor.id);
    check(who && digest(who)===digest(actor));
    const {action}=input;
    if(['office_approve','office_apply'].includes(action)){
      approveAccess(policy,who,plan,input);
      checkNow();
      replace(files[0],policy);
    }else if(['office_reports','office_replies'].includes(action)){
      check(who.work.role==='R04' && desk.applied && !desk.pending);
      const replies=action==='office_replies';
      check(input.version===desk.version && (replies?plan.models.length===1 && !plan.replies:!plan.models.length && !plan.localReports),409);
      const pins=replies?[desk.books.replies]:[desk.books.first,desk.books.recheck];
      const data=await readReports(input.files,pins,replies);
      if(replies){
        await received(plan,dir,dbPath,plan.models);
        for(const item of data){
          const pair=plan.pairs.find(p=>p.id===item.id);
          check(pair && pair.revisions.includes(item.revision) && item.author==='R01-'+pair.discipline &&
            item.due===pair.due && item.revision===plan.models[0].revision,422);
        }
        check(new Set(data.map(d=>d.id)).size===data.length,422);
        plan.replies=data;
      }else{
        plan.pairs=data.pairs;
        const template=desk.books.recheck;
        const dest=dir+'/'+template+'.xlsx';
        if(!existsSync(dest))writeFileSync(dest,Buffer.from(input.files[1],'base64'),{flag:'wx'});
        else check(sha(readFileSync(dest))===template);
        const {objects}=JSON.parse(pinned(dir,plan.design,'json'));
        const byRecord=new Map(objects.filter(o=>o.physical).map(o=>[o.id,o]));
        const ids=JSON.parse(pinned(dir,plan.map,'json'));
        for(const item of [...data.links,...data.controls]){
          const record=byRecord.get(item.record);
          if(record){
            check(record.module===item.module && ids[item.record]===item.id);
            item.tag??=record.tag;
          }else check(item.document==='—');
        }
        plan.localReports={links:data.links,controls:data.controls,reports:data.reports,template};
      }
      event(desk,who,action,{pins});
      checkNow();
      replace(files[0],policy);
      try{replace(files[1],source);}catch(err){replace(files[0],JSON.parse(p));throw err;}
    }else if(action==='office_capture'){
      const {snap,bytes}=await stageCapture({policy,plan,actor:who,input,dir});
      checkNow();
      const file=dir+'/'+snap.sha256+'.png';
      if(!existsSync(file))writeFileSync(file,bytes,{flag:'wx'});
      else check(sha(readFileSync(file))===snap.sha256);
      (plan.snapshots??=[]).push(snap);
      (desk.captures??=[]).push(digest(snap));
      event(desk,who,action,{id:snap.id,sha256:snap.sha256});
      replace(files[0],policy);
      try{replace(files[1],source);}catch(err){replace(files[0],JSON.parse(p));throw err;}
      return {status:200,result:snap};
    }else if(action==='office_upload'){
      check(desk.applied && !desk.pending);
      check(input.version===desk.version,409);
      const {revision,phase,content}=input;
      const original=desk.originals.find(f=>f.revision===revision);
      check(original ? who.work.role==='R04' : who.work.role==='R01' && who.work.coordinator);
      check(typeof content==='string' && content.length<=48*1024*1024,422);
      const bytes=Buffer.from(content,'base64');
      check(bytes.length && bytes.toString('base64')===content && bytes.subarray(0,13).toString()==='ISO-10303-21;',422);
      const ref={revision,phase,sha256:sha(bytes)};
      const count=plan.models.length;
      check(!desk.books || plan.localReports && (!count || plan.replies),409);
      validateSource(who,original,ref,plan.models.some(f=>f.revision===revision || f.sha256===ref.sha256 || f.phase===phase));
      check(original ? desk.originals.indexOf(original)===count : count>=desk.originals.length && count>0,409);
      if(count)await received(plan,dir,dbPath,plan.models);
      const verified=await readRevision(dir,plan,ref,bytes);
      const facts=measureModel(plan,verified,()=>true);
      check(facts.totals.objects>0,422);
      plan.models.push(ref);
      registerCameras(policy,source,verified);
      for(const person of policy.actors){
        if(person.work && !supervision(person.work.role)){
          const grants=projectGrants(person,plan,desk.applied.approved,desk.applied.actor);
          person.grants.push(...grants.filter(g=>g.scope.revision===revision));
        }
      }
      event(desk,who,action,{ref,objects:facts.totals.objects});
      checkNow();
      const dest=dir+'/'+ref.sha256+'.ifc';
      if(!existsSync(dest))writeFileSync(dest,bytes,{flag:'wx'});
      else check(sha(readFileSync(dest))===ref.sha256);
      // New rights without a registered model are inert. Roll back on a failed second write.
      replace(files[0],policy);
      try{replace(files[1],source);}catch(err){replace(files[0],JSON.parse(p));throw err;}
      onRegistered?.(who);
      return {status:200,result:{ref,objects:facts.totals.objects}};
    }else check(action==='office_status');
    return {status:200,result:display(policy,plan,who)};
  }catch(error){
    const status=error.reviewStatus||503;
    return {status,result:{code:status===409?'STALE_VERSION':status===422?'INVALID_INPUT':status===403?'ACCESS_DENIED':'REVIEW_UNAVAILABLE'}};
  }
}
