import { check, digest, safe, guid, hash, binding, pinned, readRevision } from './coordination-ifc.mjs';
import { sceneData } from './coordination-panel.mjs';
import { permits } from './model-scope.mjs';
import { manages } from './office-views.mjs';

const control=['approve_camera','apply_camera','revoke_camera'];
export const cameraActions=new Set([...control,'camera_requests','camera_targets','personal_scene','save_camera',
  'open_camera','export_camera','camera_access','camera_history']);
const columns=['id','tag','source','evidence'];
const keyOf=x=>['camera-permission',x.scope.project,x.scope.revision,x.account,x.id,x.stamp];
const active=a=>a?.active!==false && a?.projects.includes('primary');

// Control is an explicit permission on one fingerprint, not a right to
// read a source row or to grant access to a different assignment.
export function cameraControlScope(plan,ref,request,row,operator=false){
  const {module,discipline,project,contract,organization,revision}=row.scope;
  return {project,organization,contract,discipline,module,revision,status:'issued',
    object_type:operator?'service':'permission',object_id:request.key,
    package:digest([binding(plan),ref,request,row.scope,row.data])};
}

export function cameraPose(pose){
  check(Array.isArray(pose) && pose.length===3 && pose.every(Number.isFinite) &&
    Math.abs(pose[0])<=Math.PI && Math.abs(pose[1])<=1.45 && pose[2]>=.4 && pose[2]<=5,422);
  return pose;
}

function resolve(ctx,request){
  const {actors,ref,plan,records,scoped}=ctx;
  const {key,account,approver,operator,role,id}=request;
  const fixed=!!ctx.desk?.applied?.directory;
  check([key,account,approver,id].every(safe) && account!==approver &&
    (fixed ? !operator && role==='R11' : safe(operator) && new Set([account,approver,operator]).size===3) &&
    ['R11','R12'].includes(role));
  const find=name=>actors.find(a=>a.id===name);
  const author=find(account),manager=find(approver),admin=find(operator);
  check(active(author) && active(manager) && (fixed || active(admin)));
  const matches=records.filter(r=>r.scope.project===plan.project && r.scope.revision===ref.revision && r.scope.object_id===id);
  check(matches.length===1);
  const row=matches[0],{scope,data}=row,ev=data.evidence;
  check(scope.object_type==='analytics' && scope.status==='issued' && scope.module==='M01' &&
    scope.contract===plan.contract && scope.organization===plan.organization && scope.package===ref.sha256 &&
    data.id===id && data.source===ref.sha256 && data.tag && guid(ev?.guid) && safe(ev.record) &&
    (role==='R11'?ev.contractor==='A' && safe(ev.package):ev.module===scope.module && ev.tag===data.tag));
  const office=manages(ctx.desk,plan,manager,'R05',request) && (fixed || manages(ctx.desk,plan,admin,'R17',request));
  if(fixed)check(office && author.work?.assignment?.directory===request.directory);
  const grant=author.grants.find(g=>g.role===role && (office?
    permits({...author,grants:[g]},scope,'use_camera',columns):g.actions.includes('card') &&
    permits({...author,grants:[g]},scope,'inspect',columns)));
  check(grant);
  const a=cameraControlScope(plan,ref,request,row),b=cameraControlScope(plan,ref,request,row,true);
  check(office || (scoped(manager,'R05','approve',a,['id']) && scoped(admin,'R17','maintain',b,['event'])));
  const stamp=digest([a.package,author.epoch,grant,manager.epoch,fixed?request.directory:admin.epoch]);
  return {...request,scope,stamp,guid:ev.guid,record:ev.record,tag:data.tag};
}

const validName=value=>typeof value==='string' && /^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,63}$/u.test(value) && value===value.trim();

export async function personalCamera(ctx){
  const {actor,input,plan,ref,dir,strict}=ctx;
  const {action,key,selection,viewId}=input;
  const base=['action','project','revision'];
  const proposals=plan.cameras;
  check(Array.isArray(proposals) && proposals.length && new Set(proposals.map(p=>p.key)).size===proposals.length);
  if(action==='camera_requests'){
    strict(input,base);
    const selected=proposals.filter(r=>manages(ctx.desk,plan,actor,actor.work?.role,r));
    check(selected.length);
    return ({log})=>({requests:selected.map(r=>{
      const x=resolve(ctx,r);
      const row=ctx.records.find(item=>item.scope.object_id===r.id && item.scope.revision===ref.revision);
      const events=log(keyOf(x));
      return {account:r.account,key:r.key,stamp:cameraControlScope(plan,ref,r,row).package,
        version:events.length,last:events.at(-1)?.action,events};
    })});
  }
  if(control.includes(action)){
    strict(input,[...base,'key','version','stamp']);
    const request=proposals.find(p=>p.key===key);
    check(request && (action==='apply_camera'?request.operator:request.approver)===actor.id);
    const x=resolve(ctx,request);
    const row=ctx.records.find(r=>r.scope.project===plan.project && r.scope.revision===ref.revision && r.scope.object_id===x.id);
    check(input.stamp===cameraControlScope(plan,ref,request,row).package);
    return ({log,append})=>{
      const k=keyOf(x),events=log(k),last=events.at(-1);
      check(events.length===input.version,409);
      if(action==='approve_camera')check(!last || last.action==='revoke_camera',409);
      if(action==='apply_camera')check(last?.action==='approve_camera' && last.actor===x.approver);
      if(action==='revoke_camera')check(last && last.action!=='revoke_camera',409);
      const event={action,key,actor:actor.id,version:events.length+1,stamp:input.stamp,at:new Date().toISOString()};
      append(k,event);
      return event;
    };
  }
  const listing=action==='camera_targets',probe=action==='camera_access',saving=action==='save_camera';
  const picking=saving || action==='personal_scene';
  strict(input,[...base,...(listing?[]:picking?['selection']:probe?['access']:['viewId']),...(saving?['name','pose']:[])]);
  const candidates=[];
  for(const item of proposals){
    if(item.account!==actor.id)continue;
    try{ candidates.push(resolve(ctx,item)); }
    catch(error){if(error.reviewStatus!==403)throw error;}
  }
  check(candidates.length);
  const drawing=!listing && !probe && action!=='camera_history';
  const model=drawing?await readRevision(dir,plan,ref):null;
  return ({log,append})=>{
    const choices=[];
    for(const x of candidates){
      const permit=log(keyOf(x)).at(-1);
      if(ctx.desk?.applied?.directory){
        if(permit?.action!=='approve_camera' || permit.actor!==x.approver)continue;
      }else if(permit?.action!=='apply_camera' || permit.actor!==x.operator)continue;
      const id=digest([x.stamp,permit.version,x.guid]);
      choices.push({id,tag:x.tag,guid:x.guid,record:x.record,discipline:x.scope.discipline});
    }
    check(choices.length);
    const access=digest(choices);
    pinned(dir,ref.sha256,'ifc');
    pinned(dir,plan.design,'json');
    pinned(dir,plan.map,'json');
    if(probe){check(input.access===access);return {access};}
    const k=['personal-camera',plan.project,ref.revision,actor.id,actor.epoch];
    const events=log(k);
    const views=events.filter(row=>row.action==='save_camera' && row.selection.every(id=>choices.some(c=>c.id===id)));
    if(listing)return {access,source:ref,choices,views:views.map(({name,viewId})=>({name,viewId}))};
    const old=views.find(row=>row.viewId===viewId);
    if(!picking)check(hash(viewId) && old);
    if(action==='camera_history')return {events:events.filter(event=>event.viewId===viewId)};
    const ids=picking?selection:old.selection;
    check(Array.isArray(ids) && ids.length && ids.length<=128 && ids.every(hash) && new Set(ids).size===ids.length);
    const selected=ids.map(id=>choices.find(q=>q.id===id));
    for(const choice of selected){
      check(choice);
      const a=model.records.get(choice.guid),b=model.expected.get(choice.guid);
      check(a && b && a.attributes.Module==='M01' && b.module==='M01' && b.disc===choice.discipline &&
        a.attributes.Discipline===b.disc && a.attributes.RecordId===b.id && choice.record===b.id &&
        choice.tag===a.tag && b.tag===a.tag);
    }
    const guids=selected.map(c=>c.guid);
    check(new Set(guids).size===ids.length);
    const data=sceneData(model,(m,d)=>m==='M01' && selected.some(c=>c.discipline===d),'M01',guids);
    const pose=action==='personal_scene'?[.72,.63,1]:cameraPose(saving?input.pose:old.pose);
    const result={...data,access,selection:ids,pose};
    if(action==='personal_scene')return result;
    const name=saving?input.name:old.name;
    check(validName(name),422);
    const fingerprint=digest([k,ref,ids,name,pose]);
    const same=views.find(v=>v.name===name);
    if(saving && same){
      check(same.viewId===fingerprint,409);
      return {...result,name,viewId:fingerprint,version:same.version};
    }
    if(!saving)check(fingerprint===viewId);
    const event={action,actor:actor.id,at:new Date().toISOString(),version:events.length+1,source:ref,
      name,pose,selection:ids,viewId:fingerprint,guids};
    append(k,event);
    return {...result,name,viewId:fingerprint,version:event.version};
  };
}
