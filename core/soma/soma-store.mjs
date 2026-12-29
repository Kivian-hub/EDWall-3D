import { sha256Hex } from '../sha256.mjs';
import { reviewFor } from './evidence.mjs';
import { readableChanges } from './reading.mjs';
import { check, packageText, validateSoma, keyOf } from './soma-contract.mjs';

export const somaSchema = `
  CREATE TABLE IF NOT EXISTS soma_packages(
    id TEXT PRIMARY KEY, project TEXT NOT NULL, revision TEXT NOT NULL, digest TEXT NOT NULL,
    format TEXT NOT NULL, content TEXT NOT NULL CHECK(json_valid(content)), created TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS soma_history(
    seq INTEGER PRIMARY KEY, package_id TEXT NOT NULL REFERENCES soma_packages(id), activated TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS soma_choices(
    id INTEGER PRIMARY KEY, package_id TEXT NOT NULL REFERENCES soma_packages(id),
    code TEXT REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE, element TEXT,
    field TEXT NOT NULL, target TEXT NOT NULL, CHECK((code IS NULL) != (element IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS soma_by_tag ON soma_choices(package_id,code,field);
  CREATE UNIQUE INDEX IF NOT EXISTS soma_by_element ON soma_choices(package_id,element,field);
  CREATE VIEW IF NOT EXISTS soma_tables AS
    SELECT p.id AS package_id,t.key AS table_name,t.value AS records FROM soma_packages p,json_each(p.content) t;
`;
const digest=v=>sha256Hex(JSON.stringify(v));
const now=()=>new Date().toISOString();

export function somaStore(db){
  const editions=db.prepare('SELECT id,project,revision,digest,format,created FROM soma_packages ORDER BY rowid DESC');
  const history=db.prepare('SELECT seq,package_id AS id,activated FROM soma_history ORDER BY seq DESC');
  const packageById=db.prepare('SELECT * FROM soma_packages WHERE id=?');
  const choices=db.prepare('SELECT code,element,field,target FROM soma_choices WHERE package_id=? ORDER BY id');
  function state(){
    const log=history.all(), id=log[0]?.id;
    const saved=id && packageById.get(id);
    const selected=id ? choices.all(id) : [];
    return {active:id||null, editions:editions.all(), history:log, choices:selected,
      data:saved ? JSON.parse(saved.content) : null, version:digest([log[0],selected])};
  }
  function prepare(input,current){
    const reading=input.reading===true;
    const t=packageText(input.language,reading);
    let data, format;
    const restore=input.restore!=null;
    if(restore){
      const saved=packageById.get(input.restore);
      check(saved,t('notFound'),404);
      data=JSON.parse(saved.content);
      format=saved.format;
    }else{
      check(['CSV','XLSX'].includes(input.format),t('format'));
      format=input.format;
      data=validateSoma(input.raw,input.language,reading);
    }
    const {package_id:id,project_id:project,revision,schema_version:schemaVersion,profile,profile_version:profileVersion}=data.Manifest[0];
    const existing=packageById.get(id);
    let hash=digest(data);
    // Older catalogs stored the same validated profile dictionary under its former name.
    // Keep the original bytes and digest. Every other decoded field must still match.
    if(!restore&&existing&&hash!==existing.digest&&data.Manifest[0].schema_version==='1.0.0'&&data.Manifest[0].profile!=='Tectum'){
      const profile=data.Schema.find(r=>r.table_name==='Manifest'&&r.column_name==='profile');
      profile.constraints='{"enum":["SQL","Kladis"]}';
      hash=digest(data);
    }
    check(!existing||hash===existing.digest,t('conflict',{id}),409);
    const details=[];
    const describe=reading&&readableChanges(input.language,current.data,data);
    const changes=Object.keys(data).map(name=>{
      const old=new Map((current.data?.[name]||[]).map(r=>[keyOf(name,r),r]));
      let added=0,changed=0;
      for(const row of data[name]){
        const key=keyOf(name,row), prev=old.get(key);
        if(!prev) added++;
        else {
          const diff=Object.keys(row).filter(k=>k!=='package_id'&&prev[k]!==row[k]);
          if(diff.length){
            changed++;
            if(details.length<80 && name!=='Manifest'&&name!=='StandardSnapshot'){
              const entry={name,key,fields:diff.map(k=>
                k+' · '+JSON.stringify(prev[k]).slice(0,160)+' → '+JSON.stringify(row[k]).slice(0,160))};
              if(describe)entry.reading=describe(name,prev,row,diff);
              details.push(entry);
            }
          }
        }
        old.delete(key);
      }
      return {name,actual:data[name].length,expected:data.Manifest.find(r=>r.table_name===name).row_count,
        added,changed,removed:old.size};
    });
    const skip=Boolean(existing&&(!restore||id===current.active));
    const targets=new Map();
    for(const m of data.Mappings.filter(m=>m.target_table==='Classes'))
      targets.set(m.external_name,targets.has(m.external_name)?null:m.target_id);
    const carry=[];
    if(!existing&&current.data?.Manifest[0].project_id===project){
      for(const choice of current.choices){
        const table=choice.field?'Attributes':'Classes';
        const before=current.data[table].find(r=>r.id===choice.target);
        const after=data[table].find(r=>r.id===choice.target);
        if(after?.status==='active'&&before&&['role','data_type','unit_id','list_id','code'].every(k=>before[k]===after[k]))carry.push(choice);
      }
    }
    const known=new Set(data.Classes.filter(c=>c.status==='active'&&c.role!=='document').map(c=>c.id));
    const manual=new Map([...choices.all(id),...carry].filter(r=>r.code&&r.field==='').map(r=>[r.code,r.target]));
    const tags=db.prepare('SELECT code,category FROM tags ORDER BY code').all();
    const unresolved=tags.filter(t=>!known.has(manual.get(t.code)||targets.get(t.category))).length;
    const token=digest([current.version,hash,format,restore,tags,input.raw??null]);
    return {data,carry,preview:{id,project,revision,format,schemaVersion,profile,profileVersion,changes,details,hash,skip,token,unresolved,total:tags.length,carried:carry.length,
      ...reviewFor(data),
      mappingReview:current.active!==id?current.choices.length-carry.length:0,
      switching:!!current.data&&current.data.Manifest[0].project_id!==project}};
  }
  function transact(fn){
    db.exec('BEGIN IMMEDIATE');
    try{fn();db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
    return state();
  }
  function apply(input){
    const t=packageText(input.language);
    return transact(()=>{
      const {data,carry,preview:p}=prepare(input,state());
      check(p.token===input.token,t('stale'),409);
      if(p.skip) return;
      if(!input.restore) db.prepare('INSERT INTO soma_packages VALUES(?,?,?,?,?,?,?)')
        .run(p.id,p.project,p.revision,p.hash,p.format,JSON.stringify(data),now());
      const save=db.prepare('INSERT INTO soma_choices(package_id,code,element,field,target) VALUES(?,?,?,?,?)');
      for(const item of carry)save.run(p.id,item.code,item.element,item.field,item.target);
      db.prepare('INSERT INTO soma_history(package_id,activated) VALUES(?,?)').run(p.id,now());
    });
  }
  function choose(input){
    const t=packageText(input.language);
    return transact(()=>{
      const current=state();
      const {code=null,element=null,target,field}=input;
      check(current.active&&current.version===input.version,t('revision'),409);
      check((code==null)!==(element==null)&& (code==null ? typeof element==='string'&&element.length>0 :
        typeof code==='string'&&db.prepare('SELECT 1 FROM tags WHERE code=?').get(code)),t('object'));
      check(typeof field==='string'&&field.length<=8192&&typeof target==='string',t('field'));
      const allowed=field?current.data.Attributes:current.data.Classes;
      check(!target||allowed.some(t=>t.id===target&&t.status==='active'&&t.role!=='document'),t('unavailable'));
      db.prepare('DELETE FROM soma_choices WHERE package_id=? AND code IS ? AND element IS ? AND field=?')
        .run(current.active,code,element,field);
      if(target) db.prepare('INSERT INTO soma_choices(package_id,code,element,field,target) VALUES(?,?,?,?,?)')
        .run(current.active,code,element,field,target);
    });
  }
  function cells(code){
    const result=[];
    for(const r of db.prepare(`SELECT t.id,t.source_file AS source,t.sheet_name AS sheet,t.columns_json,
        r.row_number AS n,r.cells_json FROM excel_table_rows r JOIN excel_tables t ON t.id=r.table_id
        WHERE r.tag_code=? ORDER BY t.id,r.row_number`).all(code)){
      const meta=JSON.parse(r.columns_json), columns=meta.columns||meta;
      const values=JSON.parse(r.cells_json);
      columns.forEach((col,i)=>{
        if(!col.isTag) result.push({name:col.label,value:values[i],table:r.id,row:r.n,
          key:JSON.stringify([r.source,r.sheet,col.label,columns.slice(0,i).filter(c=>c.label===col.label).length]),
          origin:r.source+' · '+r.sheet+' · '+col.letter+r.n});
      });
    }
    return result;
  }
  // Compare the exact original field as well as the registry key, without altering tag identity.
  function spellings(included){
    if(!db.prepare('SELECT 1 FROM soma_history LIMIT 1').get())return [];
    const variants=[];
    const query=db.prepare(`SELECT DISTINCT tag_code AS code, json_extract(cells_json,?) AS raw ${included?', row_number AS n':''}
      FROM excel_table_rows WHERE table_id=? AND tag_code IS NOT NULL
      AND typeof(json_extract(cells_json,?))='text' AND tag_code<>json_extract(cells_json,?)`);
    for(const table of db.prepare('SELECT id,columns_json FROM excel_tables').all()){
      if(included&&!included.has(table.id))continue;
      const meta=JSON.parse(table.columns_json),columns=meta.columns||meta;
      const idx=columns.findIndex(c=>c.isTag);
      if(idx<0)continue;
      const path='$['+idx+']';
      for(const variant of query.all(path,table.id,path,path)){
        if(included&&!included.get(table.id).has(variant.n))continue;
        if(variant.raw.trim().normalize('NFC')===variant.code) variants.push(variant);
      }
    }
    return variants;
  }
  return {state,preview:input=>prepare(input,state()).preview,apply,choose,cells,spellings};
}
