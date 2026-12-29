// Immutable, project-local training transfers. Registering a package never
// activates a scene, authorises a release or changes the owner's decisions.
import {createHash, randomUUID} from 'node:crypto';
import { inspectTransfer } from '../core/exchange/packet-review.mjs';
import {WireAcceptanceError} from '../core/exchange/wire-acceptance.mjs';

const id = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(s);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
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
    check(object(body) && ['inbound','outbound'].includes(direction));
    const {previewId,expectedGeneration,...packet}=body;
    const {m,candidate,known}=inspectTransfer(packet,projectId,{
      byId:(pkg,revision)=>exists && lookup(db,pkg,revision),
      snapshot:sha=>{
        const row=exists && db.prepare("SELECT receipt FROM project_transfers WHERE purpose='E10' AND sha=?").get(sha);
        return row && JSON.parse(row.receipt);
      }
    },direction);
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
