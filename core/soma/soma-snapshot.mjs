import {somaModel} from './soma-model.mjs';

// Only freeze the published subset. Never copy the entire project or standard into a mart.
export function somaSnapshot(db,store,recipe,result){
  if(!db.prepare('SELECT 1 FROM soma_history LIMIT 1').get())return;
  const selected=recipe.publishFields;
  if(selected&&result.columns.some(c=>c.isTag&&!selected.includes(c.ref)))return;
  const state=store.state(),d=state.data,model=somaModel(state);
  const head=d.Manifest[0];
  const find=db.prepare('SELECT code,category FROM tags WHERE code=?');
  const columns=result.columns.filter(c=>!c.isTag&&(!selected||selected.includes(c.ref)));
  const codes=[...new Set(result.rows.flatMap(r=>r.tags))];
  const tags=[],attributes=new Set(),classes=new Set();
  // Dataset conversion trims text. Check original cells of published rows only.
  const raw=new Map(),included=new Map();
  for(const row of result.rows)for(const origin of row.origins){
    if(!included.has(origin.tableId))included.set(origin.tableId,new Set());
    included.get(origin.tableId).add(origin.rowNumber);
  }
  for(const {code,raw:text} of store.spellings(included)){
    if(!raw.has(code))raw.set(code,new Set());
    raw.get(code).add(text);
  }
  for(const code of codes){
    const tag=find.get(code);
    if(!tag)continue;
    const cls=model.resolveClass(tag);
    const rule=model.ruleFor(tag);
    const fields=[];
    if(cls){
      classes.add(cls.id);
      for(const c of columns){
        const occurrence=result.columns.filter(x=>x.tableId===c.tableId&&x.label===c.label&&x.index<c.index).length;
        const key=JSON.stringify([c.source,c.sheet,c.label,occurrence]);
        const attr=model.target(tag,key)||model.mapping('Attributes',c.label);
        if(!attr||!d.Attributes.some(a=>a.id===attr&&a.status==='active'))continue;
        fields.push([c.ref,attr]);attributes.add(attr);
      }
    }
    tags.push({code,variants:[...(raw.get(code)||[])],cls:cls?.id,role:cls?.role,rule:rule?.id,fields});
  }
  const rules=d.ClassRules.filter(r=>classes.has(r.class_id));
  const requirements=d.Requirements.filter(r=>classes.has(r.class_id)&&attributes.has(r.attribute_id)).map(r=>{
    const attr=d.Attributes.find(a=>a.id===r.attribute_id);
    return {...r,attribute:attr.name,unit:d.Units.find(u=>u.id===(r.unit_id??attr.unit_id))?.symbol,
      minimum:r.minimum??attr.minimum,maximum:r.maximum??attr.maximum,
      reasons:d.Overrides.filter(o=>o.target_table==='Requirements'&&o.target_id===r.id).map(o=>o.reason)};
  });
  const digest=state.editions.find(e=>e.id===state.active).digest;
  return {head,digest,rules,tags,requirements};
}

export async function checkSnapshot(snapshot,evaluate){
  const soma=snapshot.result.soma;
  if(!soma||!evaluate)return;
  for(const rule of soma.rules){
    const tags=soma.tags.filter(t=>t.rule===rule.id);
    const results=await evaluate(rule.expression,tags.flatMap(t=>[t.code,...t.variants])).catch(()=>[]);
    let i=0;
    for(const t of tags){
      const length=t.variants.length+1;
      const values=results.slice(i,i+length);
      t.matches=values.includes(false)?false:values.length!==length||values.includes(null)?null:true;
      i+=length;
    }
  }
}
export function writeSomaMart(db,insert,soma){
  if(!soma)return;
  db.run(`CREATE TABLE soma_standard(package_id TEXT,project_id TEXT,revision TEXT,schema_version TEXT,profile TEXT,profile_version TEXT,package_sha256 TEXT);
    CREATE TABLE soma_tags(tag TEXT PRIMARY KEY,class_id TEXT,role TEXT,rule_id TEXT,mask_status TEXT);
    CREATE TABLE soma_fields(tag TEXT,field_ref TEXT,attribute_id TEXT,PRIMARY KEY(tag,field_ref));
    CREATE TABLE soma_requirements(class_id TEXT,attribute_id TEXT,attribute TEXT,stage_id TEXT,discipline_id TEXT,
      state TEXT,unit TEXT,minimum TEXT,maximum TEXT,layer TEXT,source TEXT,reasons TEXT);`);
  const h=soma.head;
  insert('soma_standard',7)([h.package_id,h.project_id,h.revision,h.schema_version,h.profile,h.profile_version,soma.digest??null]);
  const tag=insert('soma_tags',5),field=insert('soma_fields',3),require=insert('soma_requirements',12);
  for(const t of soma.tags){
    const status=!t.cls?'Класс не определён':!t.rule?'Правило не назначено':t.matches==null?'Проверка недоступна':t.matches?'Соответствует':'В работе';
    tag([t.code,t.cls,t.role,t.rule,status]);
    for(const [ref,attr] of t.fields)field([t.code,ref,attr]);
  }
  for(const r of soma.requirements)require([r.class_id,r.attribute_id,r.attribute,r.stage_id,r.discipline_id,
    r.state,r.unit,r.minimum,r.maximum,r.layer_id,r.data_source,r.reasons.join(' · ')]);
}
