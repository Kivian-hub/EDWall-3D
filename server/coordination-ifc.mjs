import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { IfcAPI, IFCPROJECT } from 'web-ifc';
import { ifcGeometrySettings, readIfcModel } from '../core/ifc/ifc-model.mjs';
import { inspectPairs } from '../core/ifc/intersections.mjs';
import { physicalFacts } from '../core/exchange/model-facts.mjs';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = value => sha(JSON.stringify(value));
export function check(condition, status=403) {
  if (!condition) throw Object.assign(Error('Review refused'), {reviewStatus:status});
}
export const safe = s => typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(s);
export const guid = s => typeof s==='string' && /^[0-3][A-Za-z0-9_$]{21}$/.test(s);
export const hash = s => typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
export function pinned(dir, key, extension) {
  check(hash(key));
  const data=readFileSync(dir+'/'+key+'.'+extension);
  check(sha(data)===key);
  return data;
}
export function modelRef(plan, revision) {
  const refs=plan.models.filter(r=>r.revision===revision);
  check(refs.length===1 && safe(revision) && hash(refs[0].sha256) && safe(refs[0].phase));
  return refs[0];
}
export const binding = plan => digest([plan.project,plan.design,plan.map,plan.pairs]);
const cache = new Map();
let ready;
function engine(){
  if(!ready){
    const api=new IfcAPI();
    ready=api.Init().then(()=>api);
  }
  return ready;
}
// Cache immutable projections only. Every request rereads and hashes all of
// its input bytes before reuse. Never trust a client's geometry or verdict.
export async function readRevision(dir, plan, ref, upload) {
  const api=await engine();
  const bytes=upload??pinned(dir,ref.sha256,'ifc');
  if(upload)check(sha(bytes)===ref.sha256);
  const design=pinned(dir,plan.design,'json'), ids=pinned(dir,plan.map,'json');
  const key=digest([binding(plan),ref]);
  if(cache.has(key))return cache.get(key);
  const basis=JSON.parse(design), map=JSON.parse(ids);
  check(basis.project===plan.project && Array.isArray(basis.objects));
  const expected=new Map();
  for(const item of basis.objects){
    if(!item.physical)continue;
    const id=map[item.id];
    check(guid(id) && !expected.has(id) && safe(item.id) && safe(item.module) && safe(item.disc) && item.tag);
    expected.set(id,item);
  }
  check(expected.size && expected.size===Object.keys(map).length);
  const pairKeys=new Set();
  for(const pair of plan.pairs){
    check(safe(pair.id) && !pairKeys.has(pair.id) && pair.ids.length===2 && pair.ids[0]!==pair.ids[1] &&
      pair.ids.every(id=>guid(id) && expected.has(id)) && safe(pair.module) && safe(pair.discipline) &&
      expected.get(pair.ids[1]).disc===pair.discipline && expected.get(pair.ids[1]).module===pair.module);
    pairKeys.add(pair.id);
  }
  const id=api.OpenModel(bytes,ifcGeometrySettings(bytes,16,true));
  check(id>=0,422);
  try {
    const projects=api.GetLineIDsWithType(id,IFCPROJECT,false);
    check(projects.size()===1);
    const root=api.GetLine(id,projects.get(0));
    check(root.Name?.value===plan.project && root.Phase?.value===ref.phase);
    const model=readIfcModel(api,id);
    const facts=physicalFacts(model.elements.map(([guid])=>({...model.extraMeta[guid],guid})),plan.project);
    const records=new Map(),tags=new Map();
    for(const row of facts){
      const {elementId,tag,attributes:a}=row;
      check(guid(elementId) && safe(a.RecordId) && safe(a.Module) && safe(a.Discipline));
      records.set(elementId,{...row,placement:model.extraMeta[elementId].placement});
      tags.set(tag,(tags.get(tag)||0)+1);
    }
    const pairs=inspectPairs(model,plan.pairs);
    const result={ref,expected,records,pairs,tags,scene:{elements:model.elements,parts:model.parts,geometries:model.geometries}};
    if(cache.size>=3)cache.delete(cache.keys().next().value);
    cache.set(key,result);
    return result;
  } finally { api.CloseModel(id); }
}

const groups=[['attrs','EDWall_Properties.','position'],['eqattrs','EDWall_Equipment.','product']];
export function measureModel(plan, model, visible) {
  const {expected,records,ref,tags,pairs}=model;
  const issues=[],quality=new Map(), checks=[];
  const totals={objects:0,expected:0,fields:0,filled:0,valid:0};
  const add=(item,id,kind,field,actual,expectedValue,suffix)=>{
    const record=item.id;
    const key=record.startsWith(plan.project+'-')?record.slice(plan.project.length+1):record;
    issues.push({id:plan.project+'-'+suffix.replace('{id}',key),kind,guid:id,record,module:item.module,
      discipline:item.disc,field,actual,expected:expectedValue});
  };
  for(const [id,item] of expected){
    if(!visible(item.module,item.disc))continue;
    const row=records.get(id);
    if(row)check(row.attributes.Module===item.module && row.attributes.Discipline===item.disc);
    const zone=item.module+'-'+item.disc;
    if(!quality.has(zone))quality.set(zone,{module:item.module,discipline:item.disc,objects:0,expected:0,fields:0,filled:0,valid:0});
    const q=quality.get(zone);
    q.expected++;
    if(!row)add(item,id,'missing','GlobalId',null,item.tag,'ADD-{id}');
    else{
      q.objects++;
      if(row.tag!==item.tag){
        const kind=tags.get(row.tag)>1?'duplicate':/[\u0400-\u04ff]/u.test(row.tag)?'cyrillic':'tag';
        add(item,id,kind,'Tag',row.tag,item.tag,'TAG-{id}');
      }
      for(const [field,val] of [['RecordId',item.id],['Equipment',item.eq]]){
        if(row.attributes[field]!==val)add(item,id,'identity',field,row.attributes[field]??null,val,'LINK-{id}-'+field);
      }
    }
    for(const [group,prefix,kind] of groups){
      let n=0;
      for(const [key,want] of Object.entries(item[group])){
        n++;
        const field=prefix+key,value=row?.attributes[field]??null;
        q.fields++;
        if(value?.trim())q.filled++;
        if(value?.trim() && value===want)q.valid++;
        if(row && value!==want)add(item,id,kind,field,value,want,'FIELD-{id}-'+group+n);
      }
    }
  }
  for(const q of quality.values())for(const k of Object.keys(totals))totals[k]+=q[k];
  for(const [id,row] of records){
    const {Module:module,Discipline:disc,RecordId:record}=row.attributes;
    if(expected.has(id)||!visible(module,disc))continue;
    totals.objects++;
    add({id:record,module,disc},id,'extra','GlobalId',row.tag,null,'EXTRA-{id}');
  }
  for(const [i,pair] of plan.pairs.entries()){
    const {module,discipline,id,ids}=pair;
    if(!visible(module,discipline))continue;
    const match=pairs[i];
    const points=ids.map(g=>records.get(g)?.placement??null);
    checks.push({...match,module,discipline,points});
    if(pair.revisions.includes(ref.revision) || match.status!=='clear'){
      issues.push({id,module,discipline,kind:match.status==='clear'?'false-positive':'clash',pair:ids,
        field:'geometry',actual:match.status,expected:'clear',points,record:expected.get(ids[1]).id});
    }
  }
  check(new Set(issues.map(i=>i.id)).size===issues.length);
  return {ref,totals,quality:[...quality.values()],checks,issues};
}

export function reassess(issue, model) {
  const {records,expected}=model;
  if(issue.pair){
    const test=model.pairs.find(p=>p.id===issue.id);
    check(test && digest(test.ids)===digest(issue.pair));
    const points=issue.pair.map(g=>records.get(g)?.placement??null);
    const same=issue.pair.every(g=>records.get(g)?.attributes.RecordId===expected.get(g)?.id);
    const status=!same?'unresolved':test.status;
    return {status,points,parts:test.parts,pass:status==='clear'};
  }
  const row=records.get(issue.guid);
  if(issue.kind==='extra'){
    const found=!!row || [...records.values()].some(r=>r.attributes.RecordId===issue.record);
    return {status:found?'extra':'removed',pass:!found};
  }
  const item=expected.get(issue.guid);
  check(item?.id===issue.record);
  if(!row)return {status:'missing',pass:false,value:null};
  const a=row.attributes;
  const linked=a.RecordId===item.id && a.Module===item.module && a.Discipline===item.disc && a.Equipment===item.eq;
  const tag=issue.kind==='missing'||issue.field==='Tag';
  const value=tag?row.tag:a[issue.field]??null;
  const properties=issue.kind!=='missing'||groups.every(([group,prefix])=>
    Object.entries(item[group]).every(([k,v])=>a[prefix+k]===v));
  const pass=linked && properties && value===issue.expected && (!tag||model.tags.get(row.tag)===1);
  return {status:pass?(issue.kind==='missing'?'restored':'matched'):'mismatch',value,linked,properties,pass};
}
