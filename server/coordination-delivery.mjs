import { randomUUID } from 'node:crypto';
import { snapshotPermission } from './snapshot-office.mjs';
import { exportTagsWorkbookBytes } from '../core/excel/excel-export.mjs';
import { projectFacts, workbookRows } from '../core/exchange/model-facts.mjs';
import { inspectTransfer } from '../core/exchange/packet-review.mjs';
import { check, digest, sha, safe, guid, hash, pinned, readRevision } from './coordination-ifc.mjs';

export function deliveryScope(plan,ref,object_type,entry){
  return {project:plan.project,organization:plan.organization,contract:plan.contract,
    revision:ref.revision,module:entry.module,discipline:entry.discipline,status:'review',
    object_type,object_id:entry.id,package:digest([ref,entry,plan.design,plan.map])};
}
function find(entries,id){
  const rows=entries?.filter(x=>x.id===id);
  check(safe(id) && rows?.length===1);
  return rows[0];
}
export async function exportAudit({input,ref,plan,actor,scoped,dir,strict}){
  strict(input,['action','project','revision','sourceSha256','id','guid','fields','lang']);
  const grant=find(plan.audit,input.id),{fields}=input;
  const scope=deliveryScope(plan,ref,'audit',grant);
  check(scoped(actor,'R04',input.action,scope,['guid','tag','properties']) &&
    grant.revision===ref.revision && grant.guid===input.guid && guid(input.guid) &&
    Array.isArray(fields) && fields.length && fields.every(k=>grant.fields.includes(k)) &&
    new Set(fields).size===fields.length && ['ru','en'].includes(input.lang));
  const model=await readRevision(dir,plan,ref);
  const row=model.records.get(input.guid),design=model.expected.get(input.guid);
  check(row && design && row.attributes.RecordId===design.id && row.attributes.Module===grant.module &&
    row.attributes.Discipline===grant.discipline && design.disc===grant.discipline && design.module===grant.module);
  const allowed=new Set(['Module','Discipline','RecordId','Equipment','ClassId','Code','Area','Unit','System','EquipmentClassId','EquipmentCode']);
  for(const source of model.expected.values()){
    for(const name of Object.keys(source.attrs))allowed.add('EDWall_Properties.'+name);
    for(const name of Object.keys(source.eqattrs))allowed.add('EDWall_Equipment.'+name);
  }
  check(fields.every(k=>allowed.has(k)) && fields.some(k=>Object.hasOwn(row.attributes,k)));
  const objects=projectFacts([...model.records.values()],plan.project,[input.guid],fields);
  const workbook=Buffer.from(await exportTagsWorkbookBytes(workbookRows(objects),input.lang,plan.project));
  const {revision,sha256:sourceSha256}=ref;
  const snapshot={modelRevision:revision,elementCount:objects.length,sourceSha256,fields};
  const payload=Buffer.from(JSON.stringify({modelRevision:revision,snapshot,
    objects:objects.map(r=>({...r,property:fields[0],value:r.attributes[fields[0]]}))}));
  const path='data/payload.json',packageId=randomUUID(),at=new Date().toISOString();
  const manifest=Buffer.from(JSON.stringify({schemaVersion:'0.1.0',payloadVersion:'0.1.0',profileVersion:'0.1.0',
    projectId:plan.project,revision,packageId,createdAt:at.slice(0,19)+'Z',purpose:'E10',kind:'model-facts',producer:'edwall-3d',
    scope:plan.project+'-IFC',files:[{path,bytes:payload.length,sha256:sha(payload)}],inputs:[],
    completeness:'complete',synthetic:true,limitations:['Selected IFC properties for review only']}));
  const packet={kind:'E10',manifest:manifest.toString('base64'),files:{[path]:payload.toString('base64')}};
  inspectTransfer(packet,plan.project,{byId:()=>null},'outbound');
  return ({log,append})=>{
    pinned(dir,ref.sha256,'ifc');
    const key=['audit',plan.project,scope.package];
    const receipt={at,version:log(key).length+1,actor:actor.id,action:input.action,packageId,source:ref,
      fields,guid:input.guid,xlsx:sha(workbook),manifest:sha(manifest),profile:scope.package};
    append(key,receipt);
    return {packet,workbook:workbook.toString('base64'),receipt};
  };
}

export function verifyIndex(entry,text,project,ref,tag){
  check(entry.sourceSha256===ref.sha256 && entry.revision===ref.revision && hash(entry.manifestSha256) &&
    typeof text==='string' && text.length<=1500000 && sha(text)===entry.index);
  let records;
  try{records=JSON.parse(text);}catch{check(false,422);}
  check(Array.isArray(records) && records.length>0 && records.length<=5000);
  const seen=new Set();
  return records.map(r=>{
    check(r && r.producer==='edwall-audit' && r.project===project && r.revision===ref.revision &&
      r.tag===tag && r.verified===true && r.manifestSha256===entry.manifestSha256 && r.release===entry.release &&
      safe(r.document) && safe(r.documentRevision) && hash(r.documentSha256) && Number.isSafeInteger(r.page) && r.page>0);
    const {document,documentRevision,documentSha256,page,release,manifestSha256}=r;
    const key=JSON.stringify([document,documentRevision,page]);
    check(!seen.has(key));seen.add(key);
    return {document,documentRevision,documentSha256,page,release,manifestSha256};
  });
}

export async function auditLinks({input,ref,plan,actor,scoped,dir,strict}){
  const entry=find(plan.references,input.id);
  strict(input,['action','project','revision','sourceSha256','id','guid','tag',...(entry.upload?['index']:[])]);
  const scope=deliveryScope(plan,ref,'reference',entry);
  check(scoped(actor,'R04',input.action,scope,['guid','tag','links']) &&
    entry.revision===ref.revision && entry.guid===input.guid && guid(input.guid));
  const model=await readRevision(dir,plan,ref);
  const row=model.records.get(input.guid),design=model.expected.get(input.guid);
  check(row && design && design.id===row.attributes.RecordId && row.tag===input.tag && row.tag===design.tag &&
    model.tags.get(row.tag)===1 && entry.module===row.attributes.Module && entry.discipline===row.attributes.Discipline);
  const links=entry.upload ? verifyIndex(entry,input.index,plan.project,ref,row.tag) :
    JSON.parse(pinned(dir,entry.index,'json')).filter(r=>r.producer==='edwall-audit' && r.project===plan.project && r.revision===ref.revision &&
    r.tag===row.tag && r.verified===true && hash(r.manifestSha256) && r.manifestSha256===entry.manifestSha256 &&
    safe(r.document) && Number.isSafeInteger(r.page) && r.page>0)
    .map(({document,page,manifestSha256})=>({document,page,manifestSha256}));
  return ()=>({source:ref,guid:input.guid,tag:row.tag,record:design.id,equipment:row.attributes.Equipment,links});
}

// Only the host can register a viewer capture and its permitted audience.
// The client may name a capture, never upload pixels, paths or recipients.
export async function deliverSnapshot({input,ref,plan,actor,actors,scoped,dir,strict,desk}){
  const {id}=input,probe=input.action==='snapshot_access',action=probe?'open_snapshot':input.action;
  const opening=['preview_snapshot','open_snapshot'].includes(action);
  const listing=action==='snapshot_log';
  strict(input,['action','project','revision','id',...(!listing && action!=='open_snapshot'?['sha256','sourceSha256','version']:[])]);
  const snap=find(plan.snapshots,id);
  const scope=deliveryScope(plan,ref,'snapshot',snap);
  const {sender,approver,recipient}=snap;
  check(snap.revision===ref.revision && snap.sourceSha256===ref.sha256 &&
    new Set([sender,approver,recipient]).size===3 && snap.visible>0);
  const person=id=>actors.find(a=>a.id===id);
  const fields=['id','snapshot'];
  const can=(id,role,op)=>snapshotPermission(desk,snap,person(id),role,op)||scoped(person(id),role,op,scope,fields);
  const role=actor.id===sender?'R04':actor.id===approver?'R05':actor.id===recipient?'R08':null;
  const expected={submit_snapshot:['R04'],preview_snapshot:['R05'],issue_snapshot:['R05'],
    open_snapshot:['R08'],snapshot_log:['R04','R05'],revoke_snapshot:['R04','R05']};
  check(expected[action].includes(role) && can(actor.id,role,action));
  if(!listing && action!=='open_snapshot')check(input.sha256===snap.sha256 && input.sourceSha256===ref.sha256);
  const epochs=[sender,approver,recipient].map(id=>person(id)?.epoch);
  return ({log,append})=>{
    const key=['snapshot',plan.project,ref.revision,id],events=log(key),last=events.at(-1);
    if(listing)return {events};
    const stamp=scope.package;
    if(action!=='open_snapshot')check(input.version===events.length,409);
    if(last)check(last.stamp===stamp && last.status!=='revoked');
    const status={submit_snapshot:'submitted',preview_snapshot:'reviewed',issue_snapshot:'issued',
      open_snapshot:'issued',revoke_snapshot:'revoked'}[action];
    if(action==='revoke_snapshot')check(last);
    else{
      check(can(sender,'R04','submit_snapshot') && can(approver,'R05','preview_snapshot') &&
        can(approver,'R05','issue_snapshot') && can(recipient,'R08','open_snapshot'));
      if(last)check(digest(last.epochs)===digest(epochs));
      const prior={submit_snapshot:undefined,preview_snapshot:'submitted',issue_snapshot:'reviewed',open_snapshot:'issued'};
      check(last?.status===prior[action] || (action==='preview_snapshot' && last?.status==='reviewed' && last.actor===actor.id));
    }
    let image;
    if(action!=='revoke_snapshot'){
      pinned(dir,ref.sha256,'ifc');
      const png=pinned(dir,snap.sha256,'png');
      check(png.length<=16*1024*1024 && png.subarray(0,8).toString('hex')==='89504e470d0a1a0a' &&
        png.subarray(12,16).toString()==='IHDR' && png.subarray(-8,-4).toString()==='IEND');
      if(opening)image={bytes:png.toString('base64'),width:png.readUInt32BE(16),height:png.readUInt32BE(20)};
    }
    if(probe)return {id,status};
    const event={version:events.length+1,action,at:new Date().toISOString(),actor:actor.id,epochs,
      stamp,status,sha256:snap.sha256,source:ref,recipient};
    append(key,event);
    return {id,revision:ref.revision,status,version:event.version,sha256:snap.sha256,...image};
  };
}
