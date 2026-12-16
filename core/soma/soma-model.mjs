export const states={required:'Обязательно',optional:'Необязательно',notApplicable:'Не применяется',undetermined:'Не определено'};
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
  const rules=new Map(d.ClassRules.map(r=>[r.class_id,r]));
  const ruleFor=obj=>rules.get(resolveClass(obj)?.id);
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
  function classify(obj,cells,stage,discipline){
    const cls=resolveClass(obj), groups=new Map(),others=[];
    function group(attr){
      if(!groups.has(attr.id))groups.set(attr.id,{attr,...requirement(cls,attr,stage,discipline),fields:[]});
      return groups.get(attr.id);
    }
    if(cls)for(const row of d.Requirements)if(row.class_id===cls.id&&row.stage_id===stage&&row.discipline_id===discipline)
      group(byId.Attributes.get(row.attribute_id));
    for(const cell of cells){
      const other=reason=>others.push({...cell,reason});
      if(!cls){other('Класс не определён');continue;}
      const exact=mapping('Attributes',cell.name);
      const property=cell.origin?.startsWith('3D · ') ? cell.name.split('.').at(-1) : null;
      const id=target(obj,cell.key)||exact||(property&&mapping('Attributes',property));
      const attr=byId.Attributes.get(id);
      if(!attr||attr.status!=='active'){other('Нет однозначного сопоставления');continue;}
      const {unit,effective,values,fields}=group(attr);
      if(cell.unit&&(!unit||cell.unit!==unit.symbol&&mapping('Units',cell.unit)!==unit.id)){
        other('Несовместимая единица — '+cell.unit);continue;
      }
      const v=norm(cell.value);
      let issue='';
      if(v!==''){
        if(['decimal','integer'].includes(attr.data_type)){
          if(!/^-?\d+(?:\.\d+)?$/.test(v)||v.length>256||attr.data_type==='integer'&&v.includes('.')){
            other('Несовместимый тип — '+attr.data_type);continue;
          }
          if((effective.minimum!=null&&decimalCompare(v,effective.minimum)<0)||
            (effective.maximum!=null&&decimalCompare(v,effective.maximum)>0))issue='Вне допустимого диапазона';
        }
        if(effective.list_id&&!values.some(item=>item.code===v||item.id===mapping('ListValues',v)))issue='Значения нет в справочнике';
        if(effective.fixed_value!=null&&v!==effective.fixed_value)issue='Отличается от заданного значения';
        if(effective.length&&[...v].length!==effective.length)issue='Требуемая длина — '+effective.length;
      }
      fields.push({...cell,issue});
    }
    return {cls,groups:[...groups.values()],others,documents:d.DocumentRequirements.filter(r=>r.class_id===cls?.id&&r.stage_id===stage)
      .map(r=>({...r,document:byId.Classes.get(r.document_id)}))};
  }
  return {resolveClass,ruleFor,classify,target,mapping};
}
export function fullPattern(expression){
  return new RegExp('^(?:'+expression+')(?![\\s\\S])');
}
