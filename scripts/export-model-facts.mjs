import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { IfcAPI } from 'web-ifc';
import { ifcGeometrySettings, readIfcModel } from '../core/ifc/ifc-model.mjs';
import { physicalFacts, projectFacts, workbookRows } from '../core/exchange/model-facts.mjs';
import { exportTagsWorkbookBytes } from '../core/excel/excel-export.mjs';
import { inspectTransfer } from '../core/exchange/packet-review.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const [input, planFile, destination] = process.argv.slice(2);
const planBytes = readFileSync(planFile);
const {projectId, revision, createdAt, sourceSha256, exports: requests} = JSON.parse(planBytes);
const bytes = readFileSync(input);
if (sha(bytes) !== sourceSha256 || !requests.length || existsSync(destination)) throw Error('Check source and choose an unused destination');
const api = new IfcAPI();
await api.Init();
const id = api.OpenModel(bytes, ifcGeometrySettings(bytes,16,true));
let facts;
try {
  const model = readIfcModel(api,id);
  facts = physicalFacts(model.elements.map(([guid])=>({...model.extraMeta[guid],guid})),projectId);
} finally { api.CloseModel(id); }
const outputs=[];
for (const {packageId,selection,fields} of requests) {
  if(typeof packageId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(packageId)||packageId.endsWith('.'))throw Error('Invalid package name');
  const chosen = projectFacts(facts,projectId,selection,fields);
  const payload = Buffer.from(JSON.stringify({modelRevision:revision,
    snapshot:{modelRevision:revision,elementCount:chosen.length,sourceSha256,fields},
    objects:chosen.map(row=>({...row,property:fields[0],value:row.attributes[fields[0]]}))}));
  const path='data/payload.json';
  const manifest=Buffer.from(JSON.stringify({schemaVersion:'0.1.0',payloadVersion:'0.1.0',profileVersion:'0.1.0',
    projectId,revision,packageId,createdAt,purpose:'E10',kind:'model-facts',producer:'edwall-3d',
    scope:projectId+'-IFC',files:[{path,bytes:payload.length,sha256:sha(payload)}],inputs:[],
    completeness:'complete',synthetic:true,limitations:['Selected IFC properties for review only']}));
  const packet={kind:'E10',manifest:manifest.toString('base64'),files:{[path]:payload.toString('base64')}};
  const {candidate}=inspectTransfer(packet,projectId,{byId:()=>null},'outbound');
  if(candidate.summary.elements!==chosen.length || outputs.some(x=>x.packageId===packageId)) throw Error('Invalid export');
  const workbook=await exportTagsWorkbookBytes(workbookRows(chosen),'en',projectId);
  outputs.push({packageId,files:{'manifest.json':manifest,'files/data/payload.json':payload,
    'transfer.json':Buffer.from(JSON.stringify(packet)),'model.xlsx':workbook}});
  console.log(projectId,packageId,chosen.length,sha(manifest));
}
if (sha(readFileSync(planFile))!==sha(planBytes) || sha(readFileSync(input))!==sourceSha256) throw Error('Source changed');
mkdirSync(destination);
for (const {packageId,files} of outputs) {
  const dir=join(destination,packageId);
  mkdirSync(join(dir,'files/data'),{recursive:true});
  for (const [name,data] of Object.entries(files)) writeFileSync(join(dir,name),data,{flag:'wx'});
}
