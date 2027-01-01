// Host-only entry point for pinned E03 packages. Pins come from the local
// approval record. A peer's binding is evidence, never authority to switch.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import readXlsxFile from 'read-excel-file/node';
import {validateSoma} from '../core/soma/soma-contract.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
function requireThat(ok,code='INVALID_PACKAGE'){
  if(!ok)throw Object.assign(Error(code),{code});
}
export async function inspectStandardE03({manifest,workbook,payload,binding},approved){
  const m=JSON.parse(manifest),link=JSON.parse(binding),projection=JSON.parse(payload);
  const {projectId,kind,packageId,revision}=m;
  const ref={projectId,kind,packageId,revision,manifestSha256:hash(manifest)};
  requireThat(m.purpose==='E03'&&kind==='standard'&&m.producer==='edwall-standard'&&
    m.synthetic===true&&m.completeness==='complete'&&m.inputs.length===0&&
    [m.profileVersion,m.payloadVersion,m.schemaVersion].every(v=>v==='0.1.0')&&
    m.files.length===2&&projection.format==='xlsx'&&projection.nativeVersion==='1.1.0'&&
    link.schema==='edwall.standard.binding/1'&&link.purpose==='E03'&&same(link.reference,ref));
  const valid=(path,b)=>m.files.some(item=>item.path===path&&item.bytes===b.length&&item.sha256===hash(b));
  requireThat(valid('data/native.xlsx',workbook)&&valid('data/payload.json',payload)&&
    hash(binding)===approved.bindingSha256&&hash(manifest)===approved.manifestSha256&&
    hash(workbook)===link.nativeSha256&&link.nativeSha256===approved.nativeSha256);
  requireThat(approved.active===true&&approved.projectCode===link.projectCode&&same(approved.e04,link.e04)&&
    approved.fieldsSha256===link.fieldsSha256&&approved.scope===m.scope,'PROJECT_MISMATCH');
  const tables=await readXlsxFile(workbook,{trim:false});
  const raw=Object.fromEntries(tables.map(({sheet,data})=>[sheet,data.map(row=>row.map(v=>v??''))]));
  requireThat(tables.length===Object.keys(raw).length&&tables.length===23);
  const data=validateSoma(raw);
  const head=data.Manifest[0],source=data.Sources.find(row=>row.id==='project');
  requireThat(projectId===head.project_id && projectId===approved.e04.projectId &&
    source.name===projectId,'PROJECT_MISMATCH');
  requireThat(head.revision===revision&&revision===approved.e04.revision&&head.schema_version===projection.nativeVersion&&
    projection.publicationSha256===source.checksum&&source.checksum===link.publicationSha256);
  return {input:{format:'XLSX',raw},reference:ref,nativeId:head.package_id};
}

export async function applyStandardE03(catalog,packet,approved){
  const {input,reference,nativeId}=await inspectStandardE03(packet,approved);
  const current=catalog.soma.state().data?.Manifest[0];
  requireThat(!current||current.project_id===reference.projectId,'PROJECT_MISMATCH');
  const preview=catalog.soma.preview(input);
  requireThat(!preview.switching&&preview.id===nativeId);
  const state=catalog.soma.apply({...input,token:preview.token});
  return {reference,active:state.active,duplicate:!!preview.skip};
}
