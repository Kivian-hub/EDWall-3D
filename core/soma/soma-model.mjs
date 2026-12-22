import { formatTranslation } from '../../src/locale-core.js';

const one=rows=>rows.length===1?rows[0]:null;
export const activeRows=rows=>rows.filter(r=>r.status==='active');
const norm=n=>String(n??'');
function decimalCompare(a,b){
  const parts=v=>{
    const [,s,n,f]=/^(-?)(\d+)(?:\.(\d+))?$/.exec(v);
    return [s?-1n:1n,n,f||''];
  };
  const [sa,na,fa]=parts(a),[sb,nb,fb]=parts(b);
  const len=Math.max(fa.length,fb.length);
  return sa*BigInt(na+fa.padEnd(len,'0'))-sb*BigInt(nb+fb.padEnd(len,'0'));
}
export function somaModel({data:d,choices}){
  const byId=Object.fromEntries(Object.keys(d).map(k=>[k,new Map(d[k].map(r=>[r.id,r]))]));
  const index=new Map();
  for(const m of d.Mappings){
    const k=JSON.stringify([m.target_table,m.external_name]);
    if(!index.has(k))index.set(k,new Set());
    index.get(k).add(m.target_id);
  }
  const manual=new Map(choices.map(r=>[JSON.stringify([r.code,r.element,r.field]),r.target]));
  const target=(obj,key)=>manual.get(JSON.stringify([obj.code??null,obj.element??null,key]));
  const mapping=(table,name)=>one([...(index.get(JSON.stringify([table,name]))||[])]);
  const resolveClass=obj=>{
    const id=target(obj,'')||mapping('Classes',obj.category);
    const cls=byId.Classes.get(id);
    return cls?.status==='active'&&cls.role!=='document'?cls:null;
  };
  const rules=classRules(d.ClassRules);
  const rulesFor=obj=>rules.get(resolveClass(obj)?.id)||[];
  function requirement(cls,attr,stage,discipline){
    const row=d.Requirements.find(r=>r.class_id===cls?.id&&r.role===cls?.role&&r.attribute_id===attr.id&&
      r.stage_id===stage&&r.discipline_id===discipline);
    const effective={...attr};
    if(row)for(const k of ['unit_id','list_id','minimum','maximum','format','fixed_value'])if(row[k]!=null)effective[k]=row[k];
    const unit=byId.Units.get(effective.unit_id);
    const values=effective.list_id?d.ListValues.filter(v=>v.list_id===effective.list_id&&v.status==='active'):[];
    const origin=byId.Layers.get(row?.layer_id);
    return {row,effective,unit,values,source:byId.Sources.get(origin?.source_id),
      overrides:d.Overrides.filter(o=>o.target_table==='Requirements'&&o.target_id===row?.id)};
  }
  function classify(obj,cells,stage,discipline,language='en'){
    const t=(key,vars)=>formatTranslation('somaCard.'+key,language,vars);
    const cls=resolveClass(obj), groups=new Map(),others=[];
    function group(attr){
      if(!groups.has(attr.id))groups.set(attr.id,{attr,...requirement(cls,attr,stage,discipline),fields:[]});
      return groups.get(attr.id);
    }
    if(cls)for(const row of d.Requirements)if(row.class_id===cls.id&&row.stage_id===stage&&row.discipline_id===discipline)
      group(byId.Attributes.get(row.attribute_id));
    for(const cell of cells){
      const other=reason=>others.push({...cell,reason});
      if(!cls){other(t('classUndefined'));continue;}
      const exact=mapping('Attributes',cell.name);
      const property=cell.origin?.startsWith('3D · ') ? cell.name.split('.').at(-1) : null;
      const id=target(obj,cell.key)||exact||(property&&mapping('Attributes',property));
      const attr=byId.Attributes.get(id);
      if(!attr||attr.status!=='active'){other(t('ambiguousMapping'));continue;}
      const {unit,effective,values,fields}=group(attr);
      if(cell.unit&&(!unit||cell.unit!==unit.symbol&&mapping('Units',cell.unit)!==unit.id)){
        other(t('wrongUnit',{unit:cell.unit}));continue;
      }
      const v=norm(cell.value);
      let issue='';
      if(v!==''){
        if(['decimal','integer'].includes(attr.data_type)){
          if(!/^-?\d+(?:\.\d+)?$/.test(v)||v.length>256||attr.data_type==='integer'&&v.includes('.')){
            other(t('wrongType',{type:attr.data_type}));continue;
          }
          if((effective.minimum!=null&&decimalCompare(v,effective.minimum)<0)||
            (effective.maximum!=null&&decimalCompare(v,effective.maximum)>0))issue=t('rangeIssue');
        }
        if(effective.list_id&&!values.some(item=>item.code===v||item.id===mapping('ListValues',v)))issue=t('listIssue');
        if(effective.fixed_value!=null&&v!==effective.fixed_value)issue=t('fixedIssue');
        if(effective.length&&[...v].length!==effective.length)issue=t('lengthIssue',{length:effective.length});
      }
      fields.push({...cell,issue});
    }
    return {cls,groups:[...groups.values()],others,documents:d.DocumentRequirements.filter(r=>r.class_id===cls?.id&&r.stage_id===stage)
      .map(r=>({...r,document:byId.Classes.get(r.document_id)}))};
  }
  return {resolveClass,rulesFor,classify,target,mapping};
}
export function fullPattern(expression){
  return new RegExp('^(?:'+expression+')(?![\\s\\S])');
}

export function classRules(rows){
  const grouped=new Map();
  for(const row of rows){
    if(!grouped.has(row.class_id)) grouped.set(row.class_id,[]);
    grouped.get(row.class_id).push(row);
  }
  for(const rules of grouped.values()) rules.sort((a,b)=>(a.position??1)-(b.position??1));
  return grouped;
}

// Each original spelling is checked separately. A match overrides an unavailable alternative.
export async function checkDesignations(entries,evaluate){
  const batches=new Map();
  const statuses=entries.map(({rules,codes})=>{
    const unavailable=rules.some(rule=>rule.limitation);
    const results=codes.map(()=>unavailable?null:false);
    for(const {expression} of rules){
      if(expression==null) continue;
      if(!batches.has(expression)) batches.set(expression,[]);
      const batch=batches.get(expression);
      codes.forEach((code,i)=>batch.push({code,i,results}));
    }
    return results;
  });
  for(const [expression,batch] of batches){
    let values;
    try { values=await evaluate(expression,batch.map(item=>item.code)); }
    catch { values=[]; }
    batch.forEach(({i,results},n)=>{
      if(values[n]===true) results[i]=true;
      else if(values[n]!==false&&results[i]!==true) results[i]=null;
    });
  }
  return statuses.map(results=>results.includes(false)?false:results.includes(null)?null:true);
}
