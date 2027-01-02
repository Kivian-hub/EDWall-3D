import { crc32,deflateSync } from 'node:zlib';
import { check,sha,safe,digest,readRevision } from './coordination-ifc.mjs';
import { permits } from './model-scope.mjs';

const put=n=>{const bytes=Buffer.alloc(4);bytes.writeUInt32BE(n);return bytes;};
function chunk(name,bytes){
  const content=Buffer.concat([Buffer.from(name),bytes]);
  return Buffer.concat([put(bytes.length),content,put(crc32(content))]);
}
// Never forward an uploaded document or metadata. A capture has exactly one
// RGB raster from the model canvas. The approver sees the encoded result.
export function snapshotPng(pixels){
  const w=1200,h=660;
  check(pixels.length===w*h*4,422);
  const body=Buffer.alloc((w*3+1)*h);
  let distinct=false;
  for(let y=0,i=0,j=0;y<h;y++){
    j++;
    for(let x=0;x<w;x++,i+=4){
      check(pixels[i+3]===255,422);
      for(let c=0;c<3;c++){
        if(pixels[i+c]!==pixels[c])distinct=true;
        body[j++]=pixels[i+c];
      }
    }
  }
  check(distinct,422);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([put(w),put(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(body)),chunk('IEND',Buffer.alloc(0))]);
}
export function snapshotPermission(desk,snap,person,role,action){
  if(!desk?.applied || desk.project!==snap.project || !desk.captures?.includes(digest(snap)) ||
    !person?.active || !person.projects.includes('primary') || person.work?.role!==role || snap.approver!==(desk.applied.directory?desk.applied.reviewer:desk.applied.approved))return false;
  if(role==='R04')return snap.sender===person.id && ['submit_snapshot','snapshot_log','revoke_snapshot'].includes(action);
  if(role==='R05')return snap.approver===person.id && ['preview_snapshot','issue_snapshot','snapshot_log','revoke_snapshot'].includes(action);
  return role==='R08' && snap.recipient===person.id && action==='open_snapshot';
}
export async function stageCapture({policy,plan,dir,actor,input}){
  const {desk,actors}=policy;
  const {revision,id,module,pixels}=input;
  const ref=plan.models.at(-1);
  check(desk.applied && actor.work.role==='R04' && actor.active && safe(id) && safe(module) &&
    ref?.revision===revision && ref.sha256===input.sourceSha256 && plan.project===desk.project);
  check(!(plan.snapshots||[]).some(a=>a.id===id),409);
  const approver=actors.find(p=>p.id===(desk.applied.directory?desk.applied.reviewer:desk.applied.approved) && p.active && p.work.role==='R05');
  const viewers=actors.filter(p=>p.active && p.work?.role==='R08');
  check(approver && viewers.length===1);
  const grants=actor.grants.filter(g=>g.role==='R04' && g.scope.module===module && g.scope.revision===ref.revision &&
    g.scope.package===ref.sha256 && g.scope.project===plan.project && permits(actor,g.scope,'model_scene',['id','geometry']));
  const areas=new Set(grants.map(g=>g.scope.discipline));check(areas.size);
  const model=await readRevision(dir,plan,ref);
  const visible=[...model.records.values()].filter(x=>x.attributes.Module===module&&areas.has(x.attributes.Discipline)).length;
  check(visible && visible===input.objects && typeof pixels==='string',422);
  const bytes=snapshotPng(Buffer.from(pixels,'base64'));
  const snap={id,project:plan.project,revision,module,discipline:'assigned',visible,sha256:sha(bytes),
    sourceSha256:ref.sha256,sender:actor.id,recipient:viewers[0].id,approver:approver.id};
  return {snap,bytes};
}
