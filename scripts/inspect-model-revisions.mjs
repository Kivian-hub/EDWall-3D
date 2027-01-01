import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { IfcAPI } from 'web-ifc';
import { ifcGeometrySettings, readIfcModel } from '../core/ifc/ifc-model.mjs';
import { inspectPairs } from '../core/ifc/intersections.mjs';
import { modelIdentity } from '../core/exchange/model-facts.mjs';
import { changes } from '../core/ifc/revision-changes.mjs';

const [planFile,firstFile,nextFile,destination]=process.argv.slice(2);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const plan=readFileSync(planFile);
const {project,before,after,pairs}=JSON.parse(plan);
if(!project||before===after||!Array.isArray(pairs)||!pairs.length ||
  new Set(pairs.map(p=>p.id)).size!==pairs.length ||
  pairs.some(p=>!p.id||p.ids?.length!==2||p.ids[0]===p.ids[1]))throw Error('Check project, revisions and pairs');
const api=new IfcAPI();
await api.Init();
function inspect(file,pin){
  const bytes=readFileSync(file);
  if(sha(bytes)!==pin)throw Error('Source changed');
  const id=api.OpenModel(bytes,ifcGeometrySettings(bytes,16,true));
  try{
    const model=readIfcModel(api,id);
    const rows=model.elements.map(([key])=>{
      const el=model.extraMeta[key];
      if(modelIdentity(el)!==project)throw Error('Wrong project');
      return {guid:el.psets['IFC.GlobalId']||key,tag:el.tag,record:el.psets['EDWall.RecordId'],
        module:el.psets['EDWall.Module'],discipline:el.psets['EDWall.Discipline'],position:el.placement};
    });
    return {rows,results:inspectPairs(model,pairs)};
  } finally {api.CloseModel(id);}
}
const old=inspect(firstFile,before),current=inspect(nextFile,after);
const events=changes(old.rows,current.rows);
const reports=pairs.map(({id,ids},i)=>({id,ids,before:old.results[i].status,after:current.results[i].status}));
if(sha(readFileSync(firstFile))!==before||sha(readFileSync(nextFile))!==after||sha(readFileSync(planFile))!==sha(plan))throw Error('Source changed');
writeFileSync(destination,JSON.stringify({project,before,after,planSha256:sha(plan),reports,events},null,2),{flag:'wx'});
console.log(project,'pairs',reports.length,'changes',events.length);
