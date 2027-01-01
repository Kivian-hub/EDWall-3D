import { check, digest, safe, guid } from './coordination-ifc.mjs';

// Return just the triangles and instance transforms visible in this grant.
// No IFC file, hidden mesh, local catalog or document data enters the scene.
export function sceneData(model, visible, module, selected){
  const selection=Array.isArray(selected)?selected:[selected];
  check(safe(module) && (selected===undefined || (selection.length && selection.every(guid))));
  const include=selected===undefined?null:new Set(selection);
  const {elements,parts,geometries}=model.scene;
  const meshes=[],instances=[],indices=new Map(),ids=new Set();
  for(const part of parts){
    const id=elements[part.elemIdx][0];
    if(include && !include.has(id))continue;
    const {Module,Discipline}=model.records.get(id).attributes;
    if(Module!==module || !visible(Module,Discipline))continue;
    const mesh=geometries[part.gIdx];
    if(!mesh.triangles || mesh.mode)continue;
    if(!indices.has(part.gIdx)){
      indices.set(part.gIdx,meshes.length);
      meshes.push({vertices:Array.from(mesh.verts),indices:Array.from(mesh.inds)});
    }
    ids.add(id);
    instances.push({mesh:indices.get(part.gIdx),matrix:Array.from(part.matrix),discipline:Discipline,guid:id});
  }
  check(ids.size && (!include || ids.size===include.size));
  return {source:model.ref,module,objects:ids.size,meshes,instances};
}

export function panelMetrics(analysis,series){
  const overdue=new Map(),collisions=new Map();
  for(const q of analysis.quality)collisions.set(q.module+'/'+q.discipline,0);
  for(const row of analysis.checks){
    if(row.status!=='intersection')continue;
    const key=row.module+'/'+row.discipline;
    collisions.set(key,(collisions.get(key)??0)+1);
  }
  for(const {events} of analysis.rows){
    const assignment=events.findLast(e=>e.action==='assign_issues');
    if(!assignment)continue;
    const {responsible,due}=assignment;
    const days=events.at(-1).status==='verified'?0:Math.max(0,(Date.parse(analysis.asOf)-Date.parse(due))/86400000);
    overdue.set(responsible,Math.max(days,overdue.get(responsible)??0));
  }
  const quality=analysis.quality.map(q=>({...q,validPercent:q.fields?100*q.valid/q.fields:null,
    completePercent:q.fields?100*q.filled/q.fields:null}));
  const rows=analysis.rows.map(({issue,events})=>({id:issue.id,kind:issue.kind,guid:issue.guid,pair:issue.pair,
    status:events.at(-1)?.status??'observed',author:events.findLast(e=>e.responsible)?.responsible}));
  const trend=[];
  let previous=new Set();
  for(const scan of series){
    const current=new Set(scan.checks.filter(c=>c.status==='intersection').map(c=>c.id));
    const resolved=[...previous].filter(id=>scan.checks.some(c=>c.id===id && c.status==='clear'));
    trend.push({ref:scan.ref,open:current.size,resolved:resolved.length,added:[...current].filter(id=>!previous.has(id)).length});
    previous=current;
  }
  return {source:analysis.source,asOf:analysis.asOf,quality,trend,rows,totals:analysis.totals,
    collisions:[...collisions].map(([zone,count])=>({zone,count})),
    overdue:[...overdue].map(([responsible,days])=>({responsible,days}))};
}

export function panelView({actor,plan,ref,input,visible,analysis,series,log,append}){
  const {action,name}=input;
  const result=panelMetrics(analysis,series);
  if(action==='model_panel')return result;
  check(safe(name));
  const key=['panel',plan.project,ref.revision,actor.id,name];
  const saved=log(key).at(-1);
  const scope=digest([actor.epoch,analysis.basis,[...visible].sort(),series.map(s=>s.ref)]);
  if(action==='save_panel'){
    check(!saved,409);
    append(key,{version:1,actor:actor.id,at:new Date().toISOString(),scope,body:result});
    return {saved:name,sha256:digest(result)};
  }
  check(['open_panel','export_panel'].includes(action) && saved?.scope===scope && saved.actor===actor.id);
  if(action==='export_panel'){
    const registry=['panel-export',...key.slice(1)];
    append(registry,{version:log(registry).length+1,actor:actor.id,at:new Date().toISOString(),scope,sha256:digest(saved.body)});
  }
  return {...saved.body,savedAt:saved.at,sha256:digest(saved.body)};
}
