import schema from './soma-schema.json' with {type:'json'};
import { TagSetError } from '../catalog/tag-sets.mjs';

export const tables=Object.keys(schema.tables);
export const fields=name=>({...schema.common,...schema.tables[name].columns});
export const keyOf=(name,row)=>JSON.stringify(schema.tables[name].primary.map(k=>row[k]));
const sorted=v=>v && typeof v==='object' ? (Array.isArray(v) ? v.map(sorted) :
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])]))) : v;
const standardProfileConstraints='{"enum":["SQL","Synapse"]}';
export function check(test,message,status=400){
  if(!test) throw new TagSetError(status,message);
}
function decode(text,type,where){
  const base=type.replace(/\?$/,'');
  const invalid=()=>check(false,where+' — ожидается '+type+', получено '+JSON.stringify(text)?.slice(0,90)+'. Проверьте тип и заполнение ячейки.');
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
  if(base==='profile'&&['CadLink','Synapse'].includes(text)) return text; // legacy profile values are accepted on import only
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

export function validateSoma(raw) {
  check(raw && typeof raw==='object'&&!Array.isArray(raw),'Выберите комплект Soma.');
  const extra=Object.keys(raw).filter(n=>!tables.includes(n));
  check(!extra.length,'Удалите лишние таблицы — '+extra.join(', '));
  const data={}, indexes={}, locations=new Map();
  let count=0;
  for(const name of tables){
    const matrix=raw[name], spec=schema.tables[name];
    check(Array.isArray(matrix)&&matrix.length,'Не найдена таблица '+name+'. Выберите полный комплект из 22 таблиц.');
    count+=matrix.length-1;
    check(count<=100000,'Превышен предел 100 000 строк на пакет.');
    const keys=Object.keys(fields(name)), header=matrix[0];
    check(Array.isArray(header)&&keys.length===header.length&&keys.every(k=>header.includes(k)),
      name+' · строка 1. Ожидаются поля '+keys.join(', ')+'. Получено '+String(header).slice(0,260));
    const positions=keys.map(k=>header.indexOf(k));
    const unique=[spec.primary,...(spec.unique||[])].map(cols=>({cols,seen:new Set()}));
    const index=indexes[name]=new Map();
    const types=Object.values(fields(name));
    data[name]=matrix.slice(1).map((values,i)=>{
      const loc=name+' · строка '+(i+2);
      check(Array.isArray(values)&&values.length===keys.length,loc+' — проверьте число ячеек. Ожидается '+keys.length+', получено '+values?.length);
      const row=Object.fromEntries(keys.map((k,j)=>[k,decode(values[positions[j]],types[j],loc+' · '+k)]));
      for(const {cols,seen} of unique){
        const key=JSON.stringify(cols.map(k=>row[k]));
        check(!seen.has(key),loc+' — повтор ключа '+cols.join(', ')+' '+key+'. Устраните дубли.');
        seen.add(key);
      }
      locations.set(row,loc);
      index.set(keyOf(name,row),row);
      return row;
    });
    data[name].sort((a,b)=>keyOf(name,a)<keyOf(name,b)?-1:1);
  }
  const head=data.Manifest[0];
  check(data.Manifest.length===tables.length,'Manifest должен содержать 22 записи, получено '+data.Manifest.length);
  check(head.schema_version===schema.version&&['Tectum','CadLink','Synapse'].includes(head.profile)&&head.profile_version==='1',
    'Manifest — ожидается 1.0.0 / Tectum / 1, получено '+[head.schema_version,head.profile,head.profile_version].join(' / '));
  const byId=(name,id)=>indexes[name]?.get(JSON.stringify([id]));
  for(const name of tables){
    const entry=byId('Manifest',name);
    check(entry,'Manifest — добавьте строку '+name);
    for(const key of ['project_id','revision','schema_version','profile','profile_version']){
      check(entry[key]===head[key],locations.get(entry)+' · '+key+' — смешаны редакции или профили. Проверьте комплект.');
    }
    check(entry.row_count===data[name].length,name+' — заявлено '+entry.row_count+', прочитано '+data[name].length+'. Проверьте полноту.');
    const spec=schema.tables[name];
    for(const r of data[name]){
      const at=locations.get(r)+' '+keyOf(name,r);
      check(r.package_id===head.package_id,at+' · package_id — ожидался '+head.package_id+', получен '+r.package_id);
      for(const [field,ref] of Object.entries(spec.refs||{})){
        if(r[field]===null) continue;
        const target=byId(ref.split('.')[0],r[field]);
        check(target,at+' · '+field+' — отсутствует '+ref+' = '+r[field]+'. Исправьте ссылку.');
        const role=spec.roles?.[field];
        if(role) check(target.role===(role.startsWith('@')?r[role.slice(1)]:role),at+' · '+field+' — проверьте роль класса '+r[field]);
      }
      if(spec.targets){
        check(spec.targets.includes(r.target_table)&&byId(r.target_table,r.target_id),at+' — проверьте цель '+r.target_table+' / '+r.target_id);
        if(name==='Overrides') check(Object.hasOwn(schema.tables[r.target_table].columns,r.field),at+' — неизвестное поле '+r.field);
      }
      if(spec.exactly_one) check(spec.exactly_one.filter(k=>r[k]!=null).length===1,at+' — укажите ровно одно поле из '+spec.exactly_one.join(', '));
    }
  }
  const expected=dictionary(head.package_id);
  check(data.Schema.length===expected.length,'Schema — ожидается 164 строки, получено '+data.Schema.length);
  for(const row of expected){
    const actual=indexes.Schema.get(keyOf('Schema',row));
    const standardProfile=head.profile==='Synapse'&&row.table_name==='Manifest'&&row.column_name==='profile'&&
      actual?.constraints===standardProfileConstraints;
    for(const k of Object.keys(row)){
      check(actual&&(row[k]===actual[k]||(k==='constraints'&&standardProfile)),
        'Schema '+keyOf('Schema',row)+' · '+k+' — определение отличается от схемы 1.0.0. Восстановите словарь.');
    }
    // Use the stored 3D spelling so a previously saved edition keeps its content digest.
    if(standardProfile) actual.constraints=row.constraints;
  }
  const positions=new Map(data.Rules.map(r=>[r.id,[]]));
  for(const block of data.RuleBlocks) positions.get(block.rule_id).push(block.position);
  for(const [id,seq] of positions) check(seq.length&&seq.sort((a,b)=>a-b).every((n,i)=>n===i+1),
    'RuleBlocks · '+id+' — позиции должны идти от 1 без пропусков.');
  for(const rule of data.ClassRules){
    check(rule.dialect==='ECMAScript'&&rule.match_mode==='full'&&rule.case_sensitive,
      'ClassRules · '+rule.id+' — требуется ECMAScript full с учётом регистра.');
    check(rule.expression.length<=2048,'ClassRules · '+rule.id+' — предел маски 2048 символов.');
    try { new RegExp(rule.expression); } catch { check(false,'ClassRules · '+rule.id+' — исправьте выражение.'); }
  }
  return data;
}
