// Host only. Pins and the active grant come from local storage. Re-read the
// model at confirmation and replay. Never treat receipt of a finding as approval.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {checkModelReturn} from './model-return.mjs';
import {parseTransferFile as parse} from './packet-review.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function check(ok){if(!ok)throw Error('MODEL_RESPONSE_REFUSED')}
function verified(packet,pin,purpose){
  const m=parse(packet.manifest);
  check(sha(packet.manifest)===pin.manifestSha256 && m.purpose===purpose &&
    ['projectId','kind','packageId','revision'].every(k=>pin[k]===m[k]) &&
    m.completeness==='complete' && m.synthetic===true && m.files.length===Object.keys(packet.files).length);
  for(const f of m.files){
    const b=packet.files[f.path];
    check(b && b.length===f.bytes && sha(b)===f.sha256);
  }
  return {m,p:parse(packet.files['data/payload.json'])};
}

export function recheckModelReturn(args){
  const {pins,model,current,agreed,fields,recheck,appendix}=args;
  const r=checkModelReturn(args),v=r.savedView,old=parse(args.evidence),a=parse(appendix),rc=parse(recheck);
  const project=r.projectCode,actor=project+'-R04';
  check(r.actor===project+'-R03' && r.requirement==='Confirm exact tag and placement' &&
    sha(appendix)===pins.appendix && sha(recheck)===pins.recheck && sha(fields)===a.binding.fieldsSha256 &&
    r.parent.manifestSha256!==pins.current.manifestSha256 && same(a.reference,pins.current) &&
    a.recipient==='Handover' && a.purpose==='E17' && same(a.binding.e04,a.e04) &&
    a.binding.localProjectId===old.binding.localProjectId && a.binding.ifcSha256===v.sourceSha256 &&
    ['projectCode','objectId','objectRevision','tag','classId','code','GlobalId','modelRevision',
     'snapshotSha256','ifcSha256'].every(k=>a[k]===old[k]) && a.installationStatus==='match');
  const {m,p}=verified(current,pins.current,'E17'),audit=verified(agreed,a.e16,'E16');
  const plan=parse(fields),decision=parse(agreed.files['data/review.json']);
  check(m.projectId===pins.projectId && m.revision===v.modelRevision && m.producer==='edwall-3d' &&
    m.scope===audit.m.scope && m.createdAt>=audit.m.createdAt && audit.m.createdAt>r.createdAt &&
    same(m.inputs,[a.e04,a.e16]) && m.inputs.every(x=>x.projectId===pins.projectId) &&
    same(audit.m.inputs,[a.e04,decision.observationsPin]) && decision.outcome==='publish' &&
    plan.projectCode===project && same(plan.reference,a.e04) && !same(old.e04,a.e04) &&
    same(rc.prior,old.e16) && same(rc.reference,a.e16) && rc.propertiesChecked===8 &&
    rc.releaseAllowed===false && rc.projectCode===project && rc.objectId===r.objectId &&
    rc.objectRevision===r.objectRevision && a.e16.revision==='03' && old.e16.revision==='02');
  const matches=model.rows.filter(x=>x.guid===v.elementId || x.record===r.objectId || x.tag===v.tag);
  const x=matches[0],entry=p.objects[0];
  check(model.project===project && model.source===v.sourceSha256 && same(model.reference,a.e04) &&
    matches.length===1 && x.record===r.objectId && x.classId===a.classId && x.code===a.code &&
    x.guid===v.elementId && x.tag===v.tag && same(x.position,v.position) && x.module===v.module &&
    x.discipline===v.discipline && !model.findings.some(item=>item.guid===x.guid) &&
    p.modelRevision===v.modelRevision && p.snapshot.modelRevision===v.modelRevision &&
    p.snapshot.snapshotSha256===r.snapshotSha256 && p.objects.length===1 && p.snapshot.elementCount===1 &&
    entry.elementId===x.guid && entry.objectId===x.record && entry.actorId===actor &&
    entry.status==='confirmed' && a.confirmation.actor===actor && entry.reason===a.confirmation.reason);
  const classes=plan.classes.filter(c=>c.classId===x.classId && c.code===x.code);
  check(classes.length===1 && classes[0].modelRequired && audit.p.values.length===8);
  const checks=[];
  for(let i=1;i<=8;i++){
    const slot='A'+i,f=classes[0].fields[slot],y=audit.p.values.find(t=>t.propertyId===f.propertyId);
    check(y && y.status==='agreed' && y.classId===x.classId && y.objectId===x.record &&
      y.decisionId===decision.id && y.unit===f.unit && x.props[slot]===y.value);
    checks.push({slot,propertyId:f.propertyId,matched:true});
  }
  check(new Set(checks.map(t=>t.propertyId)).size===8);
  const reason=`Повторно проверено ${x.record} по E04 A2 и E16 03. В IFC ${v.modelRevision} совпали ${x.tag}, GUID ${x.guid}, ${v.module}/${v.discipline}, положение [${x.position.join(', ')}] м и 8 из 8 свойств. Только ответ на E19.`;
  const route={purpose:'E19',requestSha256:pins.e19,parentSha256:pins.e17,
    currentSha256:pins.current.manifestSha256,result:'resolved',actor,reason};
  return {route,objectId:x.record,projectCode:project,savedView:v,checks,prior:old.e16,current:a.e16,
    standard:a.e04,decisionId:decision.id,snapshotSha256:r.snapshotSha256,issued:m.createdAt,
    attestation:reason+' '+sha(Buffer.from(JSON.stringify(route)))};
}

export function answerModelReturn(args,event,grant){
  const b=recheckModelReturn(args);
  check(grant.active===true && grant.actor===b.route.actor && grant.objectId===b.objectId &&
    grant.projectCode===b.projectCode && grant.purpose==='E19' && event.action==='confirm' &&
    event.actor===b.route.actor && event.reason===b.attestation && event.status==='confirmed' &&
    event.source===b.savedView.sourceSha256 && event.revision===b.savedView.modelRevision &&
    Number.isFinite(Date.parse(event.at)) && Date.parse(event.at)>=Date.parse(b.issued));
  return {routes:[{...b.route,at:event.at}]};
}
