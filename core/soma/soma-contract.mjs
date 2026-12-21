import { formatTranslation } from '../../src/locale-core.js';
import schema from './soma-schema.json' with {type:'json'};
import { TagSetError } from '../catalog/tag-sets.mjs';

export const tables=Object.keys(schema.tables);
export const fields=name=>({...schema.common,...schema.tables[name].columns});
export const keyOf=(name,row)=>JSON.stringify(schema.tables[name].primary.map(k=>row[k]));
const sorted=v=>v && typeof v==='object' ? (Array.isArray(v) ? v.map(sorted) :
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])]))) : v;
const profileConstraints=name=>JSON.stringify({enum:['SQL',name]});
const legacyProfiles=['CadLink','Kladis','Synapse'];
export const packageText=language=>(key,vars)=>formatTranslation('somaValidation.'+key,language,vars);

export function check(test,message,status=400){
  if(!test) throw new TagSetError(status,message);
}
function decode(text,type,where,t){
  const base=type.replace(/\?$/,'');
  const invalid=()=>check(false,t('invalid',{where,type,value:JSON.stringify(text)?.slice(0,90)??'—'}));
  if(typeof text!=='string'||!text.length||text.includes('\0')) invalid();
  if(text==='\\N') return type.endsWith('?')?null:invalid();
  if(text==='\\E') return base==='text'?'':invalid();
  if(text.startsWith('\\')){
    if(!text.startsWith('\\\\')||!['text','key'].includes(base)) invalid();
    return text.slice(1);
  }
  if(base==='count'||base==='positive'){
    if(!/^(0|[1-9]\d*)$/.test(text)||!Number.isSafeInteger(+text)||(base==='positive'&&!+text)) invalid();
    return +text;
  }
  if(base==='boolean') return text==='true'?true:text==='false'?false:invalid();
  if(base==='decimal') return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(text)?text:invalid();
  if(base==='profile'&&legacyProfiles.includes(text)) return text; // legacy profile values are accepted on import only
  if(!['text','key'].includes(base)&&!schema.enums[base]?.includes(text)) invalid();
  return text;
}
function dictionary(id) {
  return tables.flatMap(name=>{
    const {columns,primary,...rest}=schema.tables[name];
    return Object.entries(fields(name)).map(([column_name,kind],i)=>{
      const type=kind.replace(/\?$/,'');
      const constraints=i?{}:{...rest};
      if(schema.enums[type]) constraints.enum=schema.enums[type];
      return {package_id:id,table_name:name,column_name,position:i+1,type,nullable:kind.endsWith('?'),
        key_position:primary.indexOf(column_name)+1||null,
        constraints:Object.keys(constraints).length?JSON.stringify(sorted(constraints)):null};
    });
  });
}

export function validateSoma(raw,language='en') {
  const t=packageText(language);
  check(raw && typeof raw==='object'&&!Array.isArray(raw),t('select'));
  const extra=Object.keys(raw).filter(n=>!tables.includes(n));
  check(!extra.length,t('extra',{names:extra.join(', ')}));
  const data={}, indexes={}, locations=new Map();
  let count=0;
  for(const name of tables){
    const matrix=raw[name], spec=schema.tables[name];
    check(Array.isArray(matrix)&&matrix.length,t('missing',{name}));
    count+=matrix.length-1;
    check(count<=100000,t('limit'));
    const keys=Object.keys(fields(name)), header=matrix[0];
    check(Array.isArray(header)&&keys.length===header.length&&keys.every(k=>header.includes(k)),
      t('header',{name,fields:keys.join(', '),actual:String(header).slice(0,260)}));
    const positions=keys.map(k=>header.indexOf(k));
    const unique=[spec.primary,...(spec.unique||[])].map(cols=>({cols,seen:new Set()}));
    const index=indexes[name]=new Map();
    const types=Object.values(fields(name));
    data[name]=matrix.slice(1).map((values,i)=>{
      const loc=t('location',{name,row:i+2});
      check(Array.isArray(values)&&values.length===keys.length,t('width',{loc,count:keys.length,actual:values?.length??0}));
      const row=Object.fromEntries(keys.map((k,j)=>[k,decode(values[positions[j]],types[j],loc+' · '+k,t)]));
      for(const {cols,seen} of unique){
        const key=JSON.stringify(cols.map(k=>row[k]));
        check(!seen.has(key),t('duplicate',{loc,fields:cols.join(', '),key}));
        seen.add(key);
      }
      locations.set(row,loc);
      index.set(keyOf(name,row),row);
      return row;
    });
    data[name].sort((a,b)=>keyOf(name,a)<keyOf(name,b)?-1:1);
  }
  const head=data.Manifest[0];
  check(data.Manifest.length===tables.length,t('manifest',{count:data.Manifest.length}));
  check(head.schema_version===schema.version&&(head.profile==='Tectum'||legacyProfiles.includes(head.profile))&&head.profile_version==='1',
    t('version',{version:[head.schema_version,head.profile,head.profile_version].join(' / ')}));
  const byId=(name,id)=>indexes[name]?.get(JSON.stringify([id]));
  for(const name of tables){
    const entry=byId('Manifest',name);
    check(entry,t('entry',{name}));
    for(const key of ['project_id','revision','schema_version','profile','profile_version']){
      check(entry[key]===head[key],t('mixed',{loc:locations.get(entry),key}));
    }
    check(entry.row_count===data[name].length,t('count',{name,expected:entry.row_count,actual:data[name].length}));
    const spec=schema.tables[name];
    for(const r of data[name]){
      const at=locations.get(r)+' '+keyOf(name,r);
      check(r.package_id===head.package_id,t('packageId',{at,expected:head.package_id,actual:r.package_id}));
      for(const [field,ref] of Object.entries(spec.refs||{})){
        if(r[field]===null) continue;
        const target=byId(ref.split('.')[0],r[field]);
        check(target,t('ref',{at,field,ref,value:r[field]}));
        const role=spec.roles?.[field];
        if(role) check(target.role===(role.startsWith('@')?r[role.slice(1)]:role),t('role',{at,field,value:r[field]}));
      }
      if(spec.targets){
        check(spec.targets.includes(r.target_table)&&byId(r.target_table,r.target_id),t('target',{at,table:r.target_table,id:r.target_id}));
        if(name==='Overrides') check(Object.hasOwn(schema.tables[r.target_table].columns,r.field),t('unknown',{at,field:r.field}));
      }
      if(spec.exactly_one) check(spec.exactly_one.filter(k=>r[k]!=null).length===1,t('one',{at,fields:spec.exactly_one.join(', ')}));
    }
  }
  const expected=dictionary(head.package_id);
  check(data.Schema.length===expected.length,t('schema',{count:data.Schema.length}));
  for(const row of expected){
    const actual=indexes.Schema.get(keyOf('Schema',row));
    const standardProfile=row.table_name==='Manifest'&&row.column_name==='profile'&&
      legacyProfiles.includes(head.profile)&&(actual?.constraints===profileConstraints(head.profile)||
        (head.profile==='Synapse'&&actual?.constraints===profileConstraints('Kladis')));
    for(const k of Object.keys(row)){
      check(actual&&(row[k]===actual[k]||(k==='constraints'&&standardProfile)),
        t('mismatch',{key:keyOf('Schema',row),field:k}));
    }
    // Canonicalize only this dictionary entry in the decoded copy. Source cells stay intact.
    if(standardProfile) actual.constraints=row.constraints;
  }
  const positions=new Map(data.Rules.map(r=>[r.id,[]]));
  for(const block of data.RuleBlocks) positions.get(block.rule_id).push(block.position);
  for(const [id,seq] of positions) check(seq.length&&seq.sort((a,b)=>a-b).every((n,i)=>n===i+1),
    t('positions',{id}));
  for(const rule of data.ClassRules){
    check(rule.dialect==='ECMAScript'&&rule.match_mode==='full'&&rule.case_sensitive,
      t('dialect',{id:rule.id}));
    check(rule.expression.length<=2048,t('length',{id:rule.id}));
    try { new RegExp(rule.expression); } catch { check(false,t('expression',{id:rule.id})); }
  }
  return data;
}
