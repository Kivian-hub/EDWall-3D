// File and network transfers share the same checks. The caller supplies
// prior receipts from its own project and controls all writes separately.
import { sha256Hex as digest } from '../sha256.mjs';
import { WireAcceptanceError, WireReceiptLedger } from './wire-acceptance.mjs';

const text = s => typeof s === 'string' && !!s.trim();
const id = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(s);
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const utc = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s.slice(0,-1)+'.000Z';
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v,keys) => object(v) && Object.keys(v).length === keys.length && keys.every(k=>Object.hasOwn(v,k));
const packetFields = ['schemaVersion','payloadVersion','profileVersion','projectId','packageId','revision','scope',
  'createdAt','purpose','producer','kind','files','inputs','synthetic','limitations','completeness'];
const inbound = new Set(['E11','E12','E13','E19']);
const outbound = new Set(['E10','E14','E15']);
const profiles = {
  E11:['observations','edwall-audit'], E03:['standard','edwall-standard'], 'local-baseline':['baseline','edwall-handover'],
  E20:['handover-set','edwall-handover'], E17:['model-release','edwall-3d'],
  'training-return-model':['return-model','edwall-handover']
};
function check(ok,code='INVALID_PACKAGE'){
  if(!ok)throw new WireAcceptanceError(code,'package','valid transfer');
}
function binary(value){
  check(typeof value==='string' && value.length>0 && value.length%4===0);
  let raw;
  try { raw=atob(value); } catch { check(false); }
  check(btoa(raw)===value);
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
function parse(raw){
  try{
    const source=new TextDecoder('utf-8',{fatal:true}).decode(raw);
    const value=JSON.parse(source);
    // JSON.parse normally keeps only the final value for a repeated key.
    // Compare its field count with the original object tokens, including escapes.
    let count=0;
    JSON.stringify(value,(_k,v)=>{ if(object(v))count+=Object.keys(v).length;return v; });
    const syntax=source.replace(/"(?:[^"\\]|\\.)*"/g,'');
    check((syntax.match(/:/g)||[]).length===count);
    return value;
  }catch{check(false);}
}
function unpack(packet,projectId){
  const bytes=binary(packet.manifest), m=parse(bytes);
  check(exact(m,packetFields) && m.synthetic===true && m.completeness==='complete' &&
    [m.schemaVersion,m.payloadVersion,m.profileVersion].every(s=>s==='0.1.0') &&
    [m.projectId,m.packageId,m.revision,m.kind,m.purpose,m.producer].every(id) && utc(m.createdAt) &&
    text(m.scope) && Array.isArray(m.inputs) && Array.isArray(m.limitations) && m.limitations.every(text));
  check(m.projectId===projectId,'PROJECT_MISMATCH');
  check(Array.isArray(m.files) && object(packet.files) && Object.keys(packet.files).length===m.files.length);
  const files=new Map(),seen=new Set();
  for(const f of m.files){
    check(exact(f,['path','bytes','sha256']) && typeof f.path==='string' &&
      /^data\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(f.path) && !seen.has(f.path.toLowerCase()) &&
      Object.hasOwn(packet.files,f.path));
    const raw=binary(packet.files[f.path]);
    check(f.bytes===raw.length && f.sha256===digest(raw));
    files.set(f.path,raw);seen.add(f.path.toLowerCase());
  }
  check(files.has('data/payload.json'));
  const payload=parse(files.get('data/payload.json'));
  check(object(payload));
  const ref={projectId,packageId:m.packageId,revision:m.revision,kind:m.kind,manifestSha256:digest(bytes)};
  for(const v of m.inputs)check(exact(v,Object.keys(ref)) && v.projectId===projectId &&
    [v.packageId,v.revision,v.kind].every(id) && hash(v.manifestSha256));
  return {bytes,m,files,payload,ref};
}
function paired(ref,input){
  return input && Object.keys(ref).every(k=>ref[k]===input[k]);
}
function parentCheck(item,scope){
  const {m}=item;
  const p=Object.hasOwn(profiles,m.purpose) && profiles[m.purpose];
  check(p && m.kind===p[0] && m.producer===p[1] && m.scope===scope);
}
function returnModel(data,parents){
  const {m,payload:p,ref,files}=data;
  parentCheck(data,m.scope);
  check(m.files.length===1 && m.purpose==='training-return-model' && m.inputs.length===3 && parents.size===3);
  const baseline=parents.get('baseline'),release=parents.get('handover-set'),model=parents.get('model-release');
  check(baseline && release && model && release.m.inputs.length===1 &&
    paired(baseline.ref,release.m.inputs[0]) && !baseline.m.inputs.length && !model.m.inputs.length &&
    Array.isArray(baseline.payload.decisions) && baseline.payload.decisions.length>0 &&
    text(release.payload.recipientId) && release.files.has(release.payload.entrypoint),'REVISION_UNAVAILABLE');
  const keys=['releaseId','releaseRevision','baselineId','baselineRevision','snapshotId','modelRevision',
    'elementId','savedViewId','responsibleId'];
  check(exact(p,[...keys,'status','requirement','reason','dueAt','evidence']) && keys.every(k=>id(p[k])) &&
    p.status==='open' && text(p.requirement) && text(p.reason) && utc(p.dueAt) &&
    Array.isArray(p.evidence) && p.evidence.length>0 && p.evidence.every(text));
  check(p.baselineId===baseline.m.packageId && p.baselineRevision===baseline.m.revision &&
    p.releaseId===release.m.packageId && p.releaseRevision===release.m.revision &&
    p.snapshotId===model.payload.snapshot?.snapshotId && p.modelRevision===model.payload.modelRevision &&
    Array.isArray(model.payload.objects) && model.payload.objects.filter(r=>r?.elementId===p.elementId).length===1 &&
    p.evidence.some(v=>v.endsWith('#/view/'+p.savedViewId)));
  return {...ref,purpose:'E19',sha256:ref.manifestSha256,payloadSha256:digest(files.get('data/payload.json')),
    closure:'complete',inputs:m.inputs,summary:{snapshotId:p.snapshotId,elementId:p.elementId,savedViewId:p.savedViewId,
      releaseId:p.releaseId,releaseRevision:p.releaseRevision,modelRevision:p.modelRevision,
      requirement:p.requirement,reason:p.reason,responsibleId:p.responsibleId,dueAt:p.dueAt,status:p.status}};
}
function validateRows(kind,p){
  if(kind==='E11'){
    if(p.sourceRevisions.every(id)){
      // Earlier training observations identify records only. Their missing values
      // must never be used as evidence for a checked projection.
      check(new Set(p.sourceRevisions).size===p.sourceRevisions.length && p.observations.length>0 &&
        p.observations.every(row=>exact(row,['id']) && id(row.id)) &&
        new Set(p.observations.map(row=>row.id)).size===p.observations.length);
      return;
    }
    const sources=new Set(p.sourceRevisions.map(x=>x?.revision));
    check(sources.size===p.sourceRevisions.length && p.sourceRevisions.every(x=>id(x?.revision)&&text(x.kind)) &&
      p.observations.length>0);
    for(const row of p.observations){
      const ev=row?.evidence;
      check(id(row?.objectId)&&id(row.classId) && ['checked','agreed','disputed','observed','candidate','rejected'].includes(row.status) &&
        (row.status==='agreed'?id(row.decisionId):row.decisionId===null) &&
        id(ev?.inputId) && sources.has(ev.inputRevision) && hash(ev.fileSha256) && text(ev.locator) &&
        (row.kind==='value'?id(row.propertyId) && typeof row.raw==='string' && typeof row.value==='string' &&
          (row.unit===null || text(row.unit)):row.kind==='link' && id(row.relationId)&&id(row.targetId)));
      const source=p.sourceRevisions.find(s=>s.revision===ev.inputRevision);
      if(source.sha256!==undefined)check(source.sha256===ev.fileSha256);
    }
  }else if(kind==='E12'){
    for(const row of [...p.values,...p.links])check(/^data\/payload\.json#\/observations\/(0|[1-9]\d*)$/.test(row.evidence.locator));
  }else if(kind==='E13'){
    check(Number.isSafeInteger(p.coverage.total)&&Number.isSafeInteger(p.coverage.blocking));
    const cases=new Set();
    for(const row of p.findings){
      check(id(row?.caseId) && !cases.has(row.caseId) && id(row.objectId) && id(row.ruleFamily) &&
        id(row.propertyId) && typeof row.blocking==='boolean' && typeof row.reviewRequired==='boolean' &&
        Number.isSafeInteger(row.episode)&&row.episode>0 &&
        ['persisting','new','retired','resolved','reopened','changed'].includes(row.state));
      cases.add(row.caseId);
    }
  }else if(kind==='E10'){
    // A record ID is a valid identity for a fact, never a substitute for
    // elementId. Only actual element IDs enter the link index in the ledger.
    const keys=new Set();
    for(const row of p.objects){
      check(object(row) && (!Object.hasOwn(row,'id') || id(row.id)));
      const key=Object.hasOwn(row,'elementId')?row.elementId:row.id;
      // IFC compressed GlobalId includes '$' and '_' at any non-leading position.
      const ifc = Object.hasOwn(row,'elementId') && typeof key==='string' && /^[0-3][0-9A-Za-z_$]{21}$/.test(key);
      check((id(key) || ifc) && !keys.has(key));
      keys.add(key);
      if(['tag','property','value'].some(name=>Object.hasOwn(row,name))){
        check(text(row.tag)&&text(row.property)&&typeof row.value==='string');
      }
    }
    check(keys.size>0);
  }else if(kind==='E14'){
    check(p.links.length>0 && new Set(p.links.map(x=>JSON.stringify([x.objectId,x.elementId]))).size===p.links.length);
  }else if(kind==='E15'){
    check(['candidate','open'].includes(p.status));
  }
}

function validate(sources,packet,projectId,known){
  const {kind}=packet,data=unpack(packet,projectId),{m,bytes,files,payload,ref}=data;
  check(m.purpose===(kind==='E19'?'training-return-model':kind));
  if(known && known.manifestSha256!==ref.manifestSha256)check(false,'IDENTITY_CONFLICT');
  const parents=new Map();
  check(packet.parents===undefined || Array.isArray(packet.parents));
  for(const entry of packet.parents??[]){
    check(exact(entry,['manifest','files']));
    const parent=unpack(entry,projectId);
    parentCheck(parent,m.scope);
    check(!parents.has(parent.m.kind) && m.inputs.some(input=>paired(parent.ref,input)),'REVISION_UNAVAILABLE');
    parents.set(parent.m.kind,parent);
  }
  if(kind==='E19')return returnModel(data,parents);
  check(m.files.length===1);
  const receipts={};
  if(kind==='E12'||kind==='E13'){
    const standard=parents.get('standard'),observations=m.inputs.find(r=>r.kind==='observations');
    check(parents.size===1 && standard && observations && m.inputs.length===2,'REVISION_UNAVAILABLE');
    check(standard.m.files.length===2 && standard.m.inputs.length===0 && hash(standard.payload.publicationSha256) &&
      standard.payload.format==='xlsx' && standard.files.has('data/native.xlsx') && Array.isArray(standard.payload.rules));
    const source=sources.byId(observations.packageId,observations.revision);
    check(source?.purpose==='E11' && source.sha256===observations.manifestSha256 && source.scope===m.scope,'REVISION_UNAVAILABLE');
    receipts[[projectId,source.packageId,source.revision].join('/')]=source;
  }else if(kind==='E15' && m.inputs.length){
    const [pin]=m.inputs, supplied=parents.get('observations');
    check(m.inputs.length===1 && pin.kind==='observations' && parents.size===(supplied?1:0));
    const source=sources.byId(pin.packageId,pin.revision);
    if(source){
      check(source.purpose==='E11' && source.sha256===pin.manifestSha256 && source.scope===m.scope,'REVISION_UNAVAILABLE');
      receipts[[projectId,source.packageId,source.revision].join('/')]=source;
    }else{
      check(supplied && supplied.m.inputs.length===0,'REVISION_UNAVAILABLE');
      validate(sources,{kind:'E11',...packet.parents[0]},projectId,null);
    }
  }else{
    check(!parents.size && !m.inputs.length);
  }
  if(kind==='E14'){
    check(hash(payload.snapshot?.snapshotSha256));
    const source=sources.snapshot(payload.snapshot.snapshotSha256);
    check(source,'REVISION_UNAVAILABLE');
    check(source.scope===m.scope,'REVISION_UNAVAILABLE');
    receipts[[projectId,source.packageId,source.revision].join('/')]=source;
  }
  const ledger=new WireReceiptLedger({receipts});
  const result=ledger.accept(bytes,files,{projectId,purpose:kind,training:true,resolvedReferences:[...parents.values()].map(p=>p.ref)});
  check(result.receipt.closure==='complete','REVISION_UNAVAILABLE');
  validateRows(kind,payload);
  if(kind==='E10')result.receipt.summary.withoutElement=payload.objects.filter(row=>!Object.hasOwn(row,'elementId')).length;
  return result.receipt;
}

export function inspectTransfer(packet,projectId,sources,direction) {
  check(object(packet));
  const side=inbound.has(packet.kind)?'inbound':outbound.has(packet.kind)?'outbound':null;
  check(side && (!direction || direction===side));
  check(exact(packet,packet.parents===undefined?['kind','manifest','files']:['kind','manifest','files','parents']));
  const m=parse(binary(packet.manifest));
  check(object(m)&&id(m.packageId)&&id(m.revision));
  check(m.projectId===projectId,'PROJECT_MISMATCH');
  const known=sources.byId(m.packageId,m.revision);
  const candidate=validate(sources,packet,projectId,known);
  return {m,candidate,known,direction:side};
}

export function parseTransferFile(bytes) {
  check(bytes instanceof Uint8Array && bytes.length>0 && bytes.length<=16*1024*1024);
  return parse(bytes);
}
