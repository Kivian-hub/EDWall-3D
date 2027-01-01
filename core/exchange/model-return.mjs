// Host-only CT-3 finding. The trusted release, its evidence, model bytes and
// receipt pins come from project storage. A return never approves a change.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {parseTransferFile as parse} from './packet-review.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const text=x=>typeof x==='string' && !!x.trim();
const id=x=>text(x) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(x);
const exact=(obj,keys)=>obj && same(Object.keys(obj).sort(),keys.split(' ').sort());
function check(ok,code='INVALID_RETURN'){ if(!ok)throw Error(code); }
function utc(value){
  return text(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value.replace(/Z$/,'.000Z');
}
function verify(packet,projectId,kind,purpose,producer,names){
  const m=parse(packet.manifest);
  check(m.projectId===projectId,'PROJECT_MISMATCH');
  check(exact(m,'schemaVersion payloadVersion profileVersion projectId packageId revision scope createdAt purpose producer kind files inputs synthetic limitations completeness') &&
    m.synthetic===true && m.completeness==='complete' && m.kind===kind && m.producer===producer && m.purpose===purpose &&
    [m.schemaVersion,m.profileVersion,m.payloadVersion].every(x=>x==='0.1.0') && utc(m.createdAt) && text(m.scope) &&
    [m.packageId,m.revision,m.projectId].every(id) && Array.isArray(m.limitations) && m.limitations.every(text) &&
    Array.isArray(m.files) && same(m.files.map(f=>f.path).sort(),names) && same(Object.keys(packet.files).sort(),names));
  for(const f of m.files){
    const data=packet.files[f.path];
    check(exact(f,'path bytes sha256') && f.bytes===data.byteLength && sha(data)===f.sha256,'FILE_MISMATCH');
  }
  const {packageId,revision}=m;
  return {m,payload:parse(packet.files['data/payload.json']),reference:{projectId,packageId,revision,kind,manifestSha256:sha(packet.manifest)}};
}
export function checkModelReturn({finding,release,evidence,snapshot,ifc,pins}){
  const {projectId,projectCode}=pins;
  const from=verify(release,projectId,'model-release','E17','edwall-3d',['data/payload.json']);
  const incoming=verify(finding,projectId,'finding','E19','edwall-handover',['data/detail.json','data/payload.json']);
  const a=parse(evidence),view=parse(snapshot),d=parse(finding.files['data/detail.json']),p=incoming.payload;
  check(from.reference.manifestSha256===pins.e17 && sha(evidence)===pins.evidence &&
    a.schema==='edwall.3d.model-evidence/1' && a.recipient==='Handover' && a.purpose==='E17' &&
    a.projectCode===projectCode && same(a.reference,from.reference) && same(from.m.inputs,[a.e04,a.e16]) &&
    from.m.inputs.every(parent=>parent.projectId===projectId) && same(a.binding.e04,a.e04) &&
    a.binding.projectCode===projectCode && a.ifcSha256===a.binding.ifcSha256 && sha(ifc)===a.ifcSha256,'RELEASE_UNAVAILABLE');
  check(from.m.scope===incoming.m.scope && same(incoming.m.inputs,[from.reference]) &&
    same(d.parent,from.reference) && incoming.m.createdAt>=from.m.createdAt,'REVISION_UNAVAILABLE');
  check(exact(p,'actorId reason status subjectId') && id(p.actorId) && text(p.reason) && p.status==='open' &&
    exact(d,'classId dueAt elementId objectId objectRevision owner parent projectCode requirement savedView snapshotSha256 tag') &&
    d.owner==='3D' && text(d.requirement) && utc(d.dueAt) && d.dueAt>incoming.m.createdAt);
  const {objects,modelRevision,snapshot:summary}=from.payload;
  check(same(d.savedView,view) && a.snapshotSha256===sha(snapshot) && d.snapshotSha256===a.snapshotSha256 &&
    view.sourceSha256===a.ifcSha256 && view.projectCode===projectCode && view.tag===a.tag && view.elementId===a.GlobalId &&
    Array.isArray(view.position) && view.position.length===3 && view.position.every(Number.isFinite) &&
    summary.snapshotSha256===a.snapshotSha256 && summary.modelRevision===modelRevision && modelRevision===a.modelRevision &&
    view.modelRevision===modelRevision && objects.length===1 && summary.elementCount===1 &&
    objects[0].elementId===a.GlobalId && objects[0].objectId===a.objectId && objects[0].status==='confirmed' &&
    objects[0].actorId===a.confirmation.actor && objects[0].reason===a.confirmation.reason &&
    d.elementId===a.GlobalId && p.subjectId===a.objectId &&
    ['projectCode','objectId','objectRevision','classId','tag'].every(k=>text(a[k]) && d[k]===a[k]),'POSITION_MISMATCH');
  check(incoming.reference.manifestSha256===pins.e19,'FINDING_MISMATCH');
  return {purpose:'E19',projectCode,reference:incoming.reference,parent:from.reference,status:'open',activated:false,createdAt:incoming.m.createdAt,
    actor:p.actorId,requirement:d.requirement,reason:p.reason,dueAt:d.dueAt,
    objectId:d.objectId,objectRevision:d.objectRevision,snapshotSha256:a.snapshotSha256,savedView:view};
}
