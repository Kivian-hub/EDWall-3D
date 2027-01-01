import { createHash } from 'node:crypto';
import { readRevision,measureModel,digest,safe,check } from './coordination-ifc.mjs';
export const noticeActions=['notice_list','issue_notice','acknowledge_notice','export_notice'];
const cached=new WeakMap();
export function geometryDigest(scene){
  if(cached.has(scene))return cached.get(scene);
  const values=new Map();
  for(const part of scene.parts){
    const id=scene.elements[part.elemIdx][0],mesh=scene.geometries[part.gIdx];
    if(!values.has(id))values.set(id,createHash('sha256'));
    const value=values.get(id);
    value.update(JSON.stringify([...part.matrix]));
    for(const arr of [mesh.verts,mesh.inds])if(arr?.buffer)value.update(Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength));
  }
  const output=new Map([...values].map(([id,h])=>[id,h.digest('hex')]));
  cached.set(scene,output);
  return output;
}
export function compareInstallations(models,module){
  const [a,b,c]=models;
  const signatures=models.map(m=>geometryDigest(m.scene));
  const rows=[];
  for(const [guid,now]of c.records){
    const {RecordId:id,Module,Discipline:discipline}=now.attributes;
    if(module!==Module)continue;
    const before=a.records.get(guid),middle=b.records.get(guid);
    check(before && before.attributes.RecordId===id && (!middle || middle.attributes.RecordId===id),409);
    const [one,two,three]=signatures.map(h=>h.get(guid)||null);
    check(one && three && (!middle||two),409);
    if(one===three && two===three)continue;
    const state=!middle?'restored':one===three?'returned':digest(before.placement)===digest(now.placement)?'body':'moved';
    rows.push({id,guid,module,discipline,tag:now.tag,state,before:before.placement,intermediate:middle?.placement??null,
      after:now.placement,signatures:[one,two,three]});
  }
  return rows;
}
export async function prepareNotice(ctx){
  const {plan,ref,dir,input,actor,actors,strict,scoped,zoneScope,basis}=ctx;
  const {action,module,reason}=input;
  const issue=action==='issue_notice',receive=action==='acknowledge_notice';
  strict(input,['action','project','revision','sourceSha256','module',...(issue||receive?['version','reason']:[])]);
  const latest=plan.models.at(-1);
  check(safe(module) && ref===latest && plan.models.length===3);
  const party=role=>{
    const candidates=actors.filter(a=>a.work?.role===role && a.active &&
      a.grants.some(g=>g.scope.module===module && g.scope.revision===ref.revision && g.actions.includes('notice_list')));
    check(candidates.length===1);return candidates[0];
  };
  const sender=party('R04'),recipient=party('R12');
  check(actor.id===(issue?sender.id:receive?recipient.id:actor.id===recipient.id?recipient.id:sender.id));
  const authorized=(person,role,op,zone,model)=>scoped(person,role,op,zoneScope(plan,model,zone.module,zone.discipline),['id','history']);
  const models=[];
  for(const revision of plan.models)models.push(await readRevision(dir,plan,revision));
  const rows=compareInstallations(models,module);
  const zones=new Map(rows.map(r=>[r.discipline,r]));
  for(const zone of zones.values())for(const revision of plan.models){
    check(authorized(sender,'R04','issue_notice',zone,revision) &&
      authorized(recipient,'R12','acknowledge_notice',zone,revision) &&
      authorized(actor,actor.work.role,action,zone,revision));
  }
  const refs=plan.models;
  const scans=models.map(m=>measureModel(plan,m,(mId,d)=>mId===module && zones.has(d)));
  const proof=digest([basis,refs,module,rows,sender.id,recipient.id,sender.epoch,recipient.epoch]);
  return ({log,append})=>{
    const key=['installation',proof],events=log(key);
    check(actor.id===sender.id||events.length);
    if(issue||receive){
      check(events.length===input.version && events.length===(issue?0:1) && rows.length,409);
      check(typeof reason==='string' && reason.trim() && reason.length<=1000,422);
      if(issue){
        check(!scans.at(-1).issues.length,409);
        for(const {ref:rev,issues} of scans.slice(0,-1))for(const entry of issues){
          const last=log(['issue',plan.project,rev.revision,rev.sha256,basis,entry.id]).at(-1);
          check(last?.status==='verified' && last.target?.sha256===latest.sha256 && last.observation===digest(entry),409);
        }
      }else check(events[0].actor===sender.id && events[0].proof===proof);
      const event={action,version:events.length+1,actor:actor.id,at:new Date().toISOString(),reason,proof,items:rows.map(r=>r.id)};
      append(key,event);events.push(event);
    }
    return {project:plan.project,refs,module,proof,sender:sender.id,recipient:recipient.id,rows,events};
  };
}
