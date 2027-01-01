import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {buildE17ModelReleasePayload,inspectWirePackage} from './wire-acceptance.mjs';
import {checkStandardProfile} from './project-profile.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=x=>Buffer.from(JSON.stringify(x));
function requireMatch(ok){if(!ok)throw Error('MODEL_RELEASE_REFUSED');}
function read(packet,purpose,producer,kind) {
  const m=JSON.parse(packet.manifest);
  requireMatch(m.purpose===purpose && m.producer===producer && m.kind===kind && m.completeness==='complete' &&
    m.synthetic===true && m.schemaVersion==='0.1.0' && (purpose==='E04' || m.profileVersion==='0.1.0') &&
    m.payloadVersion===m.profileVersion && m.files.length===Object.keys(packet.files).length &&
    new Set(m.files.map(file=>file.path)).size===m.files.length && m.files.every(file=>Object.hasOwn(packet.files,file.path)));
  for(const f of m.files) {
    const content=packet.files[f.path];
    requireMatch(content && content.length===f.bytes && hash(content)===f.sha256);
  }
  const {projectId,packageId,revision}=m;
  return {manifest:m,ref:{projectId,packageId,revision,kind,manifestSha256:hash(packet.manifest)}};
}

export function readModelStandard(packet) {
  const result=read(packet,'E04','edwall-standard','standard');
  checkStandardProfile(result.manifest,packet.files);
  return result;
}

// Host-side training release. The caller obtains the active binding, pins,
// decisions and model index from its own store, never from a browser.
export function prepareModelRelease({binding,standard,agreed,evidence,projection,e10,model,source,confirmation,installation,grant,feedback}) {
  const s=readModelStandard(standard);
  const v=read(agreed,'E16','edwall-audit','validated');
  const f=read(e10,'E10','edwall-3d','model-facts');
  const a=JSON.parse(evidence),p=JSON.parse(projection),project=binding.projectCode;
  const bindingHash=hash(bytes(binding));
  requireMatch(binding.schema==='edwall.project-binding/1' && binding.localProjectId===grant.localProjectId &&
    grant.active && grant.bindingHash===bindingHash && grant.recipient==='Handover' &&
    grant.evidenceSha256===hash(evidence) && same(grant.e16,v.ref) && same(grant.e10,f.ref) &&
    grant.approved && grant.applied && grant.applied!==grant.approved && grant.actor!==grant.approved && grant.actor!==grant.applied);
  requireMatch(same(binding.e04,s.ref) && same(a.binding,{...binding,localProjectId:a.binding.localProjectId}) &&
    same(p.reference,s.ref) && p.projectCode===project && p.recipient==='Handover' &&
    hash(projection)===binding.fieldsSha256 && hash(source)===binding.ifcSha256 &&
    model.source===binding.ifcSha256 && model.project===project && same(model.reference,s.ref));
  requireMatch(a.projectCode===project && a.purpose==='E16' && a.recipient==='Handover' && same(v.ref,a.reference) &&
    same(a.e10,f.ref) && f.ref.projectId===project && v.ref.projectId===s.ref.projectId &&
    same(v.manifest.inputs,[s.ref,a.decision.observationsPin]) && v.manifest.scope===s.manifest.scope &&
    a.decision.outcome==='publish' && a.approval.status==='approved' &&
    new Set([a.reviewer,a.author,a.approver]).size===3 && a.reviewer===a.decision.reviewer && a.approval.actor===a.approver);
  const decision=JSON.parse(agreed.files['data/review.json']);
  const values=JSON.parse(agreed.files['data/payload.json']).values;
  requireMatch(same(a.decision,decision) && a.fields.length===8 && values.length===8);
  const matches=model.rows.filter(r=>r.guid===a.GlobalId || r.record===a.objectId || r.tag===a.tag);
  const row=matches[0];
  requireMatch(matches.length===1 && row.record===a.objectId && row.tag===a.tag && row.guid===a.GlobalId &&
    row.code===a.code && row.classId===a.classId && row.position?.length===3 &&
    !model.findings.some(item=>item.guid===row.guid));
  const profiles=p.classes.filter(c=>c.code===row.code && c.classId===row.classId);
  requireMatch(profiles.length===1 && profiles[0].modelRequired);
  for(let i=1;i<=8;i++){
    const slot='A'+i,field=profiles[0].fields[slot],proof=a.fields.find(x=>x.slot===slot);
    const value=values.find(x=>x.propertyId===field.propertyId);
    requireMatch(proof && value && proof.propertyId===field.propertyId && value.status==='agreed' &&
      value.objectId===row.record && value.classId===row.classId && value.decisionId===decision.id &&
      field.unit===proof.unit && value.unit===proof.unit && proof.value===value.value && row.props[slot]===value.value);
  }
  const revision=confirmation.revision;
  const origin=JSON.parse(e10.files['data/payload.json']);
  requireMatch(origin.snapshot.sourceSha256===model.source && origin.modelRevision===revision &&
    origin.snapshot.modelRevision===revision && origin.snapshot.elementCount===origin.objects.length &&
    origin.objects.filter(x=>x.elementId===row.guid && x.tag===row.tag && x.attributes.RecordId===row.record &&
      x.attributes.Module===row.module && x.attributes.Discipline===row.discipline).length===1 &&
    installation.action==='record_actual' && installation.revision===revision &&
    installation.position?.length===3 && installation.position.every((n,i)=>Number.isFinite(n)&&Math.abs(n-row.position[i])<=1e-6));
  requireMatch(confirmation.status==='confirmed' && confirmation.action==='confirm' && confirmation.reason &&
    confirmation.actor===grant.actor && confirmation.source===model.source && grant.guid===row.guid &&
    grant.confirmationHash===hash(bytes(confirmation)) && installation.status==='match' && installation.tag===row.tag &&
    grant.installationHash===hash(bytes(installation)) && revision===f.ref.revision);
  const snapshot=bytes({projectCode:project,modelRevision:revision,sourceSha256:model.source,
    elementId:row.guid,tag:row.tag,position:row.position,module:row.module,discipline:row.discipline});
  const payload=bytes(buildE17ModelReleasePayload({modelRevision:revision,snapshotSha256:hash(snapshot),
    bindings:[{objectId:row.record,elementId:row.guid,status:'confirmed',reason:confirmation.reason,actorId:confirmation.actor}]}));
  let packageId=project+'-3D-'+hash(snapshot).slice(0,16);
  if(feedback || grant.returnHash){
    requireMatch(feedback?.purpose==='E19' && grant.returnHash===hash(bytes(feedback)) &&
      feedback.projectCode===project && feedback.reference?.projectId===s.ref.projectId &&
      feedback.status==='open' && feedback.objectId===row.record && feedback.objectRevision===a.objectRevision &&
      feedback.snapshotSha256===hash(snapshot) && same(feedback.savedView,JSON.parse(snapshot)) &&
      feedback.parent?.kind==='model-release' && feedback.parent.projectId===s.ref.projectId &&
      feedback.parent.revision===revision && v.manifest.createdAt>grant.returnedAt &&
      grant.returnedAt===feedback.createdAt && grant.createdAt>=v.manifest.createdAt);
    // A revised review can legitimately refer to unchanged geometry.
    packageId=project+'-3D-'+hash(bytes([s.ref,v.ref,grant.returnHash,hash(snapshot)])).slice(0,24);
  }
  const manifest=bytes({schemaVersion:'0.1.0',payloadVersion:'0.1.0',profileVersion:'0.1.0',kind:'model-release',
    producer:'edwall-3d',purpose:'E17',projectId:s.ref.projectId,packageId,revision,createdAt:grant.createdAt,
    scope:s.manifest.scope,inputs:[s.ref,v.ref],files:[{path:'data/payload.json',sha256:hash(payload),bytes:payload.length}],
    completeness:'complete',synthetic:true,limitations:['Confirmed model selection only']});
  const reference={projectId:s.ref.projectId,kind:'model-release',packageId,revision,manifestSha256:hash(manifest)};
  const appendix=bytes({schema:'edwall.3d.model-evidence/1',purpose:'E17',recipient:'Handover',projectCode:project,reference,
    binding,e04:s.ref,e16:v.ref,e10:f.ref,objectId:row.record,objectRevision:a.objectRevision,tag:row.tag,classId:row.classId,
    code:row.code,GlobalId:row.guid,modelRevision:revision,snapshotSha256:hash(snapshot),ifcSha256:model.source,
    confirmation:{actor:confirmation.actor,status:'confirmed',at:confirmation.at,reason:confirmation.reason},
    installationStatus:installation.status});
  const inspected=inspectWirePackage(manifest,{'data/payload.json':payload},
    {projectId:s.ref.projectId,purpose:'E17',training:true});
  requireMatch(inspected.summary.snapshotSha256===hash(snapshot) && inspected.manifestSha256===reference.manifestSha256);
  return {manifest,payload,snapshot,appendix};
}
