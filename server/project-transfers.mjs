// Immutable, project-local training transfers. Registering a package never
// activates a scene, authorises a release or changes the owner's decisions.
import {createHash, randomUUID} from 'node:crypto';
import {WireAcceptanceError, WireReceiptLedger} from '../core/exchange/wire-acceptance.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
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
const errorMessages = {
  INVALID_PACKAGE:'Check the package and its contents. Проверьте комплект и его содержимое.',
  PROJECT_MISMATCH:'Select the matching project. Выберите соответствующий проект.',
  REVISION_UNAVAILABLE:'Check the source revisions first. Сначала проверьте исходные редакции.',
  IDENTITY_CONFLICT:'This revision already has different contents. Request a new revision. Для этой редакции уже сохранены другие данные. Запросите новую редакцию.',
  PREVIEW_REQUIRED:'Review the current package again. Повторите проверку комплекта.',
  STALE_REVISION:'Project data changed. Repeat the review. Данные проекта изменились. Повторите проверку.',
  NOT_FOUND:'No matching record. Запись не найдена.',
  ACCESS_DENIED:'Check your access to the project. Проверьте права на проект.',
  METHOD_NOT_ALLOWED:'Use the documented transfer method. Проверьте способ передачи.'
};
function check(ok,code='INVALID_PACKAGE'){
  if(!ok)throw new WireAcceptanceError(code,'package','valid transfer');
}
function binary(value){
  check(typeof value==='string' && value.length>0 && value.length%4===0);
  const raw=Buffer.from(value,'base64');
  check(raw.toString('base64')===value);
  return raw;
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
      check(id(key) && !keys.has(key));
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

function validate(db,packet,projectId,known,exists){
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
    const source=lookup(db,observations.packageId,observations.revision);
    check(source?.purpose==='E11' && source.sha256===observations.manifestSha256 && source.scope===m.scope,'REVISION_UNAVAILABLE');
    receipts[[projectId,source.packageId,source.revision].join('/')]=source;
  }else if(kind==='E15' && m.inputs.length){
    const [pin]=m.inputs, supplied=parents.get('observations');
    check(m.inputs.length===1 && pin.kind==='observations' && parents.size===(supplied?1:0));
    const source=exists && lookup(db,pin.packageId,pin.revision);
    if(source){
      check(source.purpose==='E11' && source.sha256===pin.manifestSha256 && source.scope===m.scope,'REVISION_UNAVAILABLE');
      receipts[[projectId,source.packageId,source.revision].join('/')]=source;
    }else{
      check(supplied && supplied.m.inputs.length===0,'REVISION_UNAVAILABLE');
      validate(db,{kind:'E11',...packet.parents[0]},projectId,null,false);
    }
  }else{
    check(!parents.size && !m.inputs.length);
  }
  if(kind==='E14'){
    check(hash(payload.snapshot?.snapshotSha256));
    const row=db.prepare("SELECT receipt FROM project_transfers WHERE purpose='E10' AND sha=?").get(payload.snapshot?.snapshotSha256??'');
    check(row,'REVISION_UNAVAILABLE');
    const source=JSON.parse(row.receipt);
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
function lookup(db,packageId,revision){
  const row=db.prepare('SELECT receipt FROM project_transfers WHERE package=? AND revision=?').get(packageId,revision);
  return row?JSON.parse(row.receipt):null;
}
function publicReceipt(record){
  const {observationKeys,elementIds,...visible}=record;
  return visible;
}
function list(db,direction){
  return db.prepare('SELECT receipt FROM project_transfers WHERE direction=? ORDER BY generation DESC').all(direction)
    .map(row=>publicReceipt(JSON.parse(row.receipt)));
}
function ensureTable(db){
  db.exec('CREATE TABLE IF NOT EXISTS project_transfers ('+
    'package TEXT NOT NULL,revision TEXT NOT NULL,purpose TEXT NOT NULL,direction TEXT NOT NULL,'+
    'sha TEXT NOT NULL, generation INTEGER NOT NULL UNIQUE, receipt TEXT NOT NULL, packet TEXT NOT NULL,'+
    'preview TEXT NOT NULL, PRIMARY KEY(package,revision))');
}

// Proofs before the first commit are short-lived. The accepted proof and
// receipt share the same SQLite transaction, so retries work across restarts.
export function projectTransfers(db,projectId,workspace){
  const previews=new Map();
  function process({actor,method,direction,preview,body,query}){
    check(actor && workspace,'ACCESS_DENIED');
    check(method==='POST'||(method==='GET'&&!preview),'METHOD_NOT_ALLOWED');
    const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_transfers'").get();
    const generation=exists?db.prepare('SELECT MAX(generation) AS n FROM project_transfers').get().n??0:0;
    if(method==='GET'){
      if(!query.size)return {status:200,json:{generation,receipts:exists?list(db,direction):[]}};
      check(query.size===3 && ['kind','packageId','revision'].every(k=>id(query.get(k))));
      const row=exists && db.prepare('SELECT packet FROM project_transfers WHERE package=? AND revision=? AND purpose=? AND direction=?')
        .get(query.get('packageId'),query.get('revision'),query.get('kind'),direction);
      check(row,'NOT_FOUND');
      return {status:200,json:JSON.parse(row.packet)};
    }
    check(['editor','approver'].includes(actor.role),'ACCESS_DENIED');
    check(object(body));
    const {previewId,expectedGeneration,...packet}=body;
    check((direction==='inbound'?inbound:outbound).has(packet.kind));
    check(exact(packet,packet.parents===undefined?['kind','manifest','files']:['kind','manifest','files','parents']));
    const m=parse(binary(packet.manifest));
    check(object(m)&&id(m.packageId)&&id(m.revision));
    check(m.projectId===projectId,'PROJECT_MISMATCH');
    const known=exists&&lookup(db,m.packageId,m.revision);
    if(!exists && ['E12','E13','E14'].includes(packet.kind))check(false,'REVISION_UNAVAILABLE');
    const candidate=validate(db,packet,projectId,known,exists);
    if(exists && generation){
      const first=db.prepare('SELECT receipt FROM project_transfers ORDER BY generation LIMIT 1').get();
      check(JSON.parse(first.receipt).scope===m.scope,'PROJECT_MISMATCH');
    }
    const signature=digest(JSON.stringify([workspace,direction,actor.id,packet.kind,candidate.manifestSha256]));
    if(preview){
      check(previewId===undefined && expectedGeneration===undefined);
      const key=randomUUID();
      if(previews.size>=256)previews.delete(previews.keys().next().value);
      previews.set(key,{signature,generation,until:Date.now()+15*60*1000});
      return {status:200,json:{expectedGeneration:generation,previewId:key,duplicate:!!known,
        summary:candidate.summary,projectId,packageId:m.packageId,revision:m.revision,manifestSha256:candidate.manifestSha256}};
    }
    check(id(previewId) && Number.isSafeInteger(expectedGeneration),'PREVIEW_REQUIRED');
    const ticket=previews.get(previewId);
    const matches=ticket && ticket.signature===signature && ticket.generation===expectedGeneration && ticket.until>=Date.now();
    if(known){
      const proof=db.prepare('SELECT preview FROM project_transfers WHERE package=? AND revision=?').get(m.packageId,m.revision);
      check(matches || proof.preview===digest(JSON.stringify([signature,expectedGeneration,previewId])),'PREVIEW_REQUIRED');
      return {status:200,json:{accepted:false,duplicate:true,generation:known.generation,receipt:publicReceipt(known)}};
    }
    check(matches,'PREVIEW_REQUIRED');
    check(expectedGeneration===generation,'STALE_REVISION');
    const record={...candidate,receiptId:randomUUID(),direction,actorId:actor.id,scope:m.scope,
      recipient:direction==='inbound'?'3D':'Audit',recipientId:direction==='inbound'?'EDWall-3D':'EDWall-Audit',
      protocolVersion:m.schemaVersion,profileVersion:m.profileVersion,sha:candidate.manifestSha256,
      recordedAt:new Date().toISOString(),generation:generation+1,training:true,synthetic:true,
      result:direction==='inbound'?'registered':'prepared',activated:false};
    const proof=digest(JSON.stringify([signature,expectedGeneration,previewId]));
    db.prepare('INSERT INTO project_transfers(package,revision,purpose,direction,sha,generation,receipt,packet,preview) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(m.packageId,m.revision,packet.kind,direction,record.sha256,record.generation,JSON.stringify(record),JSON.stringify(packet),proof);
    return {status:201,json:{accepted:true,duplicate:false,generation:record.generation,receipt:publicReceipt(record)}};
  }
  return options=>{
    const writing=options.method==='POST'&&!options.preview;
    try{
      if(writing){db.exec('BEGIN IMMEDIATE');ensureTable(db);}
      const result=process(options);
      if(writing)db.exec('COMMIT');
      return result;
    }catch(error){
      if(writing && db.isTransaction)db.exec('ROLLBACK');
      if(!(error instanceof WireAcceptanceError))throw error;
      const status=({ACCESS_DENIED:403,NOT_FOUND:404,METHOD_NOT_ALLOWED:405,PROJECT_MISMATCH:409,
        IDENTITY_CONFLICT:409,REVISION_UNAVAILABLE:409,STALE_REVISION:409,PREVIEW_REQUIRED:409})[error.code]??422;
      return {status,json:{code:error.code,error:errorMessages[error.code]??errorMessages.INVALID_PACKAGE}};
    }
  };
}
