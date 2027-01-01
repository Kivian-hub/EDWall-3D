import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { permits } from './model-scope.mjs';
import { check, digest, sha, safe, modelRef, binding, readRevision, measureModel, reassess } from './coordination-ifc.mjs';
import { exportAudit, deliverSnapshot, auditLinks } from './coordination-delivery.mjs';

import { sceneData, panelView } from './coordination-panel.mjs';
import { cameraActions, personalCamera } from './personal-camera.mjs';
import { comparison } from './office-recheck.mjs';
import { noticeActions, prepareNotice } from './change-notice.mjs';
import { compareRisk } from './geometry-risk.mjs';
const panels=['model_panel','save_panel','open_panel','export_panel'];
const operations=[...panels,...noticeActions,'model_scene','scan_model','assign_issues','issue_inbox','receive_issues','reply_issues','verify_issues','issue_report',
  'comment_issues','decision_inbox','record_decision','review_progress','review_book','export_risk'];
const delivery=['snapshot_access','submit_snapshot','preview_snapshot','issue_snapshot','open_snapshot','revoke_snapshot','snapshot_log'];
export const coordinationActions=new Set([...operations,...delivery,...cameraActions,'export_audit','audit_links']);
const fields=['id','guid','properties','geometry','history'];
const authorActions=new Set(['issue_inbox','receive_issues','reply_issues','comment_issues']);
const reason=s=>typeof s==='string' && s.trim() && s.length<=1000;
const date=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0,10)===s;
const strict=(obj,keys)=>check(obj && Object.keys(obj).every(k=>keys.includes(k)),422);
const base=['project','revision','sourceSha256','action'];
export function coordinationScope(plan,ref,module,discipline){
  return {project:plan.project,organization:plan.organization,contract:plan.contract,module,discipline,
    revision:ref.revision,package:ref.sha256,status:'review',object_type:'coordination',object_id:binding(plan)};
}
function scoped(who,role,op,scope,columns){
  return !!who && who.active!==false && who.projects.includes('primary') && who.grants.some(g=>
    g.role===role && g.actions.includes(op) && g.scope.module===scope.module &&
    g.scope.discipline===scope.discipline && permits({...who,grants:[g]},scope,op,columns));
}
function report(rows,asOf) {
  check(date(asOf),422);
  const groups=new Map(), totals={};
  for(const {issue,events} of rows){
    const state=events.at(-1)?.status??'observed';
    totals[state]=(totals[state]??0)+1;
    const key=issue.module+'/'+issue.discipline;
    if(!groups.has(key))groups.set(key,{zone:key,count:0,closed:0,open:0,overdue:[]});
    const group=groups.get(key);
    group.count++;
    if(state==='verified')group.closed++;
    else{
      group.open++;
      const assignment=events.findLast(e=>e.action==='assign_issues');
      if(assignment?.due<asOf)group.overdue.push({id:issue.id,responsible:assignment.responsible,
        days:(Date.parse(asOf)-Date.parse(assignment.due))/86400000});
    }
  }
  return {asOf,totals,groups:[...groups.values()],rows};
}
export function progressStatus(action,last,actor,result){
  if(action==='comment_issues'){
    check(last.status==='received' && last.actor===actor);
    return 'commented';
  }
  if(action==='record_decision'){
    check(last.status==='commented' && last.actor!==actor);
    return 'provisional';
  }
  check(action==='review_progress' && ['commented','provisional'].includes(last.status) &&
    last.actor!==actor && typeof result?.pass==='boolean');
  return result.pass?'clear_on_recheck':'reopened';
}
async function prepare(ctx) {
  const {input,actor,actors,ref,plan,dir}=ctx;
  const {action,items,target}=input;
  const author=authorActions.has(action);
  const lead=['decision_inbox','record_decision'].includes(action);
  const progress=action==='review_progress';
  const role=author?'R01':lead?'R06':'R04';
  const permission=(who,role,op,model,item)=>scoped(who,role,op,
    coordinationScope(plan,model,item.module,item.discipline),fields);
  const visible=new Set();
  for(const g of actor.grants){
    if(g.role===role && g.scope.revision===ref.revision && permission(actor,role,action,ref,g.scope))
      visible.add(JSON.stringify([g.scope.module,g.scope.discipline]));
  }
  check(visible.size);
  const responding=action==='reply_issues', verifying=action==='verify_issues', assigning=action==='assign_issues';
  const panel=panels.includes(action);
  const read=[...panels,'model_scene','scan_model','export_risk','issue_inbox','issue_report','decision_inbox'].includes(action);
  strict(input,[...base,...(read?[]:['items']),...(responding||verifying||progress?['target']:[]),...((action==='issue_report'||panel)?['asOf']:[]),...(panel?['name']:[]),...(action==='model_scene'?['module','guid']:[])]);
  const before=await readRevision(dir,plan,ref);
  const allowed=(m,d)=>visible.has(JSON.stringify([m,d]));
  if(action==='model_scene'){
    check(input.guid===undefined || typeof input.guid==='string' ||
      (Array.isArray(input.guid) && input.guid.length===2 && new Set(input.guid).size===2 &&
        plan.pairs.some(p=>digest(p.ids)===digest(input.guid))));
    return ()=>sceneData(before,allowed,input.module,input.guid);
  }
  const scan=measureModel(plan,before,allowed);
  if(action==='export_risk'){
    const earlier=plan.models[plan.models.indexOf(ref)-1];
    check(earlier && scan.checks.length===plan.pairs.length);
    const permitted=(m,d)=>allowed(m,d) && permission(actor,role,action,earlier,{module:m,discipline:d});
    const prior=measureModel(plan,await readRevision(dir,plan,earlier),permitted);
    return ()=>compareRisk(plan.project,prior,scan);
  }
  const series=[];
  if(panel){
    for(const other of plan.models){
      if(other===ref){series.push(scan);continue;}
      const permitted=new Set(actor.grants.filter(g=>g.role===role && g.scope.revision===other.revision &&
        permission(actor,role,action,other,g.scope)).map(g=>JSON.stringify([g.scope.module,g.scope.discipline])));
      if([...visible].every(zone=>permitted.has(zone))){
        series.push(measureModel(plan,await readRevision(dir,plan,other),allowed));
      }
    }
  }
  const pin=binding(plan);
  if(action==='scan_model')return ()=>({...scan,basis:pin});
  const after=responding||verifying||progress?modelRef(plan,target?.revision):null;
  if(after){
    strict(target,['revision','sha256','phase']);
    check(after.sha256===target.sha256 && after.phase===target.phase && after.sha256!==ref.sha256 &&
      plan.models.indexOf(after)>plan.models.indexOf(ref) && after.phase!==ref.phase);
  }
  const candidate=after && await readRevision(dir,plan,after);
  const find=id=>actors.find(a=>a.id===id);
  const index=new Map(scan.issues.map(issue=>[issue.id,issue]));
  if(!read)check(Array.isArray(items) && items.length && new Set(items.map(it=>it.id)).size===items.length,422);
  return ({log,append})=>{
    const rows=[];
    for(const request of read?scan.issues:items){
      const issue=index.get(request.id);
      check(issue);
      const key=['issue',plan.project,ref.revision,ref.sha256,pin,issue.id];
      const events=log(key);
      const last=events.at(-1), assignment=events.findLast(e=>e.action==='assign_issues');
      if(assignment)check(digest(issue)===assignment.observation && assignment.source.sha256===ref.sha256);
      if(author && (assignment?.responsible!==actor.id || assignment.recipientEpoch!==actor.epoch)){
        if(read)continue;
        check(false);
      }
      if(lead && (!issue.pair || !events.some(e=>e.action==='comment_issues'))){
        if(read)continue;
        check(false);
      }
      if(read){
        const statement=plan.replies?.find(r=>r.revision===ref.revision && r.id===issue.id);
        rows.push({issue,events,...(statement?{statement}:{})});
        continue;
      }
      strict(request,['id','version',...(action==='receive_issues'?[]:['reason']),...(assigning?['responsible','due']:[])]);
      check(request.version===events.length,409);
      if(action!=='receive_issues')check(reason(request.reason),422);
      const event={action,actor:actor.id,epoch:actor.epoch,version:events.length+1,at:new Date().toISOString(),
        source:ref,observation:digest(issue),reason:request.reason};
      if(assigning){
        check(!last || last.status==='unresolved',409);
        const recipient=find(request.responsible);
        check(date(request.due),422);
        check(recipient && actor.id!==recipient.id && ['issue_inbox','receive_issues','reply_issues'].every(op=>
          permission(recipient,'R01',op,ref,issue)));
        Object.assign(event,{responsible:recipient.id,recipientEpoch:recipient.epoch,due:request.due,status:'assigned',issue});
      }else{
        check(assignment);
        const issuer=find(assignment.actor), recipient=find(assignment.responsible);
        check(issuer?.epoch===assignment.epoch && recipient?.epoch===assignment.recipientEpoch &&
          permission(issuer,'R04','assign_issues',ref,issue) && permission(recipient,'R01','reply_issues',ref,issue));
        if(author)check(actor.id!==issuer.id);
        if(action==='receive_issues'){
          check(last.status==='assigned',409);
          event.status='received';
        }else if(progress || lead || action==='comment_issues'){
          check(issue.pair && (author || actor.id!==recipient.id));
          if(lead)check(actor.id!==issuer.id);
          if(progress){
            check(permission(actor,'R04',action,after,issue));
            event.target=after;
            event.result=reassess(issue,candidate);
          }
          event.status=progressStatus(action,last,actor.id,event.result);
        }else{
          check(permission(recipient,'R01','reply_issues',after,issue));
          event.target=after;
          if(responding){
            check(last.status==='received' && last.actor===actor.id ||
              ['reopened','clear_on_recheck'].includes(last.status) && events.some(e=>e.version>assignment.version &&
                e.action==='receive_issues' && e.actor===actor.id),409);
            const previous=events.findLast(e=>e.target);
            if(previous)check(plan.models.indexOf(after)>plan.models.indexOf(modelRef(plan,previous.target.revision)));
            event.status='answered';
          }else{
            check(verifying && actor.id!==recipient.id && last.status==='answered' && last.actor===recipient.id &&
              digest(last.target)===digest(after) && permission(actor,'R04','verify_issues',after,issue));
            event.result=reassess(issue,candidate);
            event.status=event.result.pass?'verified':'unresolved';
          }
        }
      }
      append(key,event);
      rows.push({id:issue.id,event});
    }
    if(action==='issue_report' || panel){
      const analysis={source:ref,basis:pin,quality:scan.quality,checks:scan.checks,...report(rows,input.asOf)};
      if(panel)return panelView({actor,plan,ref,input,visible,analysis,series,log,append});
      return analysis;
    }
    return {source:ref,rows};
  };
}

// File decoding and workbook generation happen outside the transaction.
// Always revalidate the same named session and pinned inputs before commit.
export async function coordinate({policyFile,dbPath,actor,input,revalidate}){
  let db;
  try{
    const sourceFile=policyFile+'.models.json',dir=policyFile+'.inputs';
    const p=readFileSync(policyFile),s=readFileSync(sourceFile);
    const {actors,desk}=JSON.parse(p),source=JSON.parse(s);
    const {action,project,revision}=input,plan=source.coordination;
    check(source.schema==='edwall.3d.review/1' && safe(project) && project===plan?.project &&
      actor.active!==false && actor.projects.includes('primary') && coordinationActions.has(action));
    const ref=modelRef(plan,revision);
    const renew=()=>{
      const current=revalidate();
      check(current.allowed && current.scoped?.id===actor.id && digest(current.scoped)===digest(actor) &&
        p.equals(readFileSync(policyFile)) && s.equals(readFileSync(sourceFile)));
    };
    renew();
    const ctx={input,actor,actors,desk,ref,plan,dir,scoped,strict,records:source.records,zoneScope:coordinationScope,basis:binding(plan)};
    const camera=cameraActions.has(action);
    if(!camera && !delivery.includes(action) && !panels.includes(action))check(ref.sha256===input.sourceSha256);
    const handler=noticeActions.includes(action)?prepareNotice:action==='review_book'?comparison:
      camera?personalCamera:delivery.includes(action)?deliverSnapshot:action==='export_audit'?exportAudit:action==='audit_links'?auditLinks:prepare;
    const run=await handler(ctx);
    renew();
    db=new DatabaseSync(dbPath);
    db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS review_events(item TEXT,version INTEGER,body TEXT,PRIMARY KEY(item,version))');
    const select=db.prepare('SELECT body FROM review_events WHERE item=? ORDER BY version');
    const insert=db.prepare('INSERT INTO review_events(item,version,body) VALUES(?,?,?)');
    const log=key=>select.all(JSON.stringify(key)).map(r=>JSON.parse(r.body));
    const append=(key,event)=>insert.run(JSON.stringify(key),event.version,JSON.stringify(event));
    const result=run({log,append});
    renew();
    db.exec('COMMIT');
    return {status:200,result};
  }catch(error){
    if(db?.isTransaction)db.exec('ROLLBACK');
    const status=error.reviewStatus||503;
    return {status,result:{code:status===409?'STALE_VERSION':status===422?'INVALID_INPUT':status===403?'ACCESS_DENIED':'REVIEW_UNAVAILABLE'}};
  }finally{db?.close();}
}
