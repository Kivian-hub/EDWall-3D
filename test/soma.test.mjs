import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import {createCatalog} from '../core/catalog/catalog-core.mjs';
import {openNodeDatabase} from '../core/db/node-db.mjs';
import {openSqlJsDatabase} from '../core/db/sqljs-db.mjs';
import {tables,validateSoma} from '../core/soma/soma-contract.mjs';
import {somaCsv,readSomaFiles,checkXmlSize} from '../src/soma-input.js';
import {reviewFor} from '../core/soma/evidence.mjs';
import {somaModel,fullPattern,checkDesignations} from '../core/soma/soma-model.mjs';
import {checkSnapshot} from '../core/soma/soma-snapshot.mjs';
import {evaluateSoma} from '../core/soma/soma-mask-node.mjs';
import {createDatasetMart} from '../core/dataset/dataset-mart.mjs';
import {activeRevisionProjection} from '../server/api-routes.mjs';

const SQL=await initSqlJs();
const kit=await JSZip.loadAsync(readFileSync(new URL('./fixtures/soma-demo.zip',import.meta.url)));
const expected=JSON.parse(await kit.file('expected.json').async('string'));
async function load(rev){
  return {format:'CSV',raw:Object.fromEntries(await Promise.all(tables.map(async name=>
    [name,somaCsv(await kit.file(rev+'/CSV/'+name+'.csv').async('string'),name)])))};
}
const r1=await load('R1'),r2=await load('R2');
const confirmed=(store,p)=>store.apply({...p,token:store.preview(p).token});
const code='1140-UP-001';
test('Soma source contract, exact codes and all 68 mask outcomes',()=>{
  for(const input of [r1,r2]){
    const data=validateSoma(input.raw);
    assert.equal(data.Hierarchy.length,0);
    assert.equal(data.Schema.length,164);
    assert.equal(Object.values(data).flat().length,237);
    assert.equal(data.Translations[0].definition,' Pump, "A"\nLine 2 ');
    assert.deepEqual(data.ListValues.map(v=>v.code),['001','002']);
    for(const r of data.ClassRules){
      const pattern=fullPattern(r.expression);
      for(const [id,wanted] of Object.entries(expected.tagCases))
        assert.equal(pattern.test(id),wanted?.[0]===data.Manifest[0].revision&&wanted?.[1]===r.class_id);
    }
  }
  assert.throws(()=>somaCsv('bad,"unclosed','x'));
});
test('unreadable package files identify the affected input',async()=>{
  for(const name of ['Manifest.csv','package.xlsx']){
    const file=new File([Uint8Array.of(255,255,255)],name);
    await assert.rejects(readSomaFiles([file]),e=>e.status===400&&e.message.includes(name));
  }
});
test('Synapse 2.0.0 is identified by the manifest before reading other tables',async()=>{
  const correctRefusal=error=>error.status===400 && !/Synapse/i.test(error.message) &&
    /2\.0\.0.*EDWall-3D 1\.1\.0/.test(error.message);
  const manifest=new File(['profile,schema_version,profile_version\r\nSynapse,2.0.0,2'],'Manifest.csv');
  const extra=new File(['"unfinished'],'ClassProperties.csv');
  for(const files of [[manifest,extra],[extra,manifest],[manifest]]){
    await assert.rejects(readSomaFiles(files),error=>
      correctRefusal(error) &&
      error.message.includes(files.length===1?'Manifest.csv':extra.name));
  }
  const raw={Manifest:somaCsv(await manifest.text(),manifest.name)};
  for(const language of ['en','ru']){
    assert.throws(()=>validateSoma(raw,language,true),correctRefusal);
  }
});
test('Supported inputs distinguish a duplicate file from an unknown name',async()=>{
  const manifest=new File(['schema_version,profile\r\n1.1.0,EDWall-3D'],'Manifest.csv');
  const table=new File(['tag'],'Classes.csv');
  await assert.rejects(readSomaFiles([table,manifest,table]),/Classes\.csv.*appears more than once/);
  await assert.rejects(readSomaFiles([manifest,manifest]),/Manifest\.csv.*appears more than once/);
  await assert.rejects(readSomaFiles([manifest,new File(['tag'],'Other.csv')]),/Unknown file.*Other\.csv/);
});
test('Soma accepts only the known 1.0.0 profile dictionaries and preserves saved package identity',()=>{
  const legacy=structuredClone(r1.raw);
  const manifestProfile=legacy.Manifest[0].indexOf('profile');
  for(const row of legacy.Manifest.slice(1)) row[manifestProfile]='Synapse';
  const [header,...definitions]=legacy.Schema;
  const table=header.indexOf('table_name'), column=header.indexOf('column_name');
  const constraints=header.indexOf('constraints'), nullable=header.indexOf('nullable');
  const profile=definitions.findIndex(row=>row[table]==='Manifest'&&row[column]==='profile')+1;
  assert.equal(legacy.Schema[profile][constraints],'{"enum":["SQL","Tectum"]}');

  const standard=structuredClone(legacy);
  standard.Schema[profile][constraints]='{"enum":["SQL","Synapse"]}';
  assert.deepEqual(validateSoma(standard),validateSoma(legacy));
  assert.equal(standard.Schema[profile][constraints],'{"enum":["SQL","Synapse"]}');

  const catalog=createCatalog(openNodeDatabase(':memory:'));
  try{
    const store=catalog.soma;
    confirmed(store,{...r1,raw:legacy});
    const saved=store.state();
    const repeat={format:'XLSX',raw:standard};
    assert.equal(store.preview(repeat).skip,true);
    confirmed(store,repeat);
    assert.deepEqual(store.state(),saved);
  }finally{
    catalog.close();
  }

  for(const invalid of ['{"enum":["SQL","Unknown"]}','{"enum":["SQL","Tectum","Synapse"]}']){
    const damaged=structuredClone(standard);
    damaged.Schema[profile][constraints]=invalid;
    assert.throws(()=>validateSoma(damaged),/Schema.*Manifest.*profile.*constraints/);
  }
  const damaged=structuredClone(standard);
  damaged.Schema[profile][nullable]='true';
  assert.throws(()=>validateSoma(damaged),/Schema.*Manifest.*profile.*nullable/);
  const wrongProfile=structuredClone(r1.raw);
  wrongProfile.Schema[profile][constraints]=standard.Schema[profile][constraints];
  assert.throws(()=>validateSoma(wrongProfile),/Schema.*Manifest.*profile.*constraints/);
});
test('Soma field resolution leaves conflicts, source data and exceptions accessible',()=>{
  const data=validateSoma(r1.raw);
  const obj={code,category:'Tectum-T-PUMP'};
  data.Attributes.find(a=>a.id==='FLOW').maximum='120';
  const m=somaModel({data,choices:[]});
  const fields=[125,0,'',null].map((value,i)=>({name:'Tectum-FLOW',value,origin:String(i),key:String(i)}));
  fields.push({name:'Зона монтажа',value:'Север',key:'x'},{name:'Tectum-FLOW',value:30,unit:'кг',key:'y'});
  const a=m.classify(obj,fields,'RD','TECH');
  assert.equal(a.groups[0].row.state,'required');
  assert.equal(a.groups[0].overrides.length,1);
  assert.deepEqual(a.groups[0].fields.map(f=>f.value),[125,0,'',null]);
  assert.match(a.groups[0].fields[0].issue,/range/);
  assert.match(m.classify(obj,fields,'RD','TECH','ru').groups[0].fields[0].issue,/диапазона/);
  assert.equal(a.others.length,2);
  assert.equal(m.classify(obj,fields,'FEED','TECH').groups[0].row.state,'optional');
  assert.equal(m.classify(obj,fields,'SUPPLY','TECH').documents[0].document.id,'D-PASS');
  assert.equal(m.resolveClass({category:'PUMP'}),null);
  assert.equal(m.classify({category:'PUMP'},fields,'RD','TECH').others.length,fields.length);
  for(const [id,attr,stage,status,layer] of expected.effective){
    const manual=somaModel({data,choices:[{code,element:null,field:'',target:id}]});
    const discipline=id==='E-PUMP'?'MECH':'TECH';
    const group=manual.classify({code},[],stage,discipline).groups.find(g=>g.attr.id===attr);
    assert.equal(group.row.state,status);assert.equal(group.row.layer_id,layer);
    if(id==='T-TANK')assert.deepEqual(manual.rulesFor({code}),[]);
  }
});
for(const [name,open] of [['Desktop',()=>openNodeDatabase(':memory:')],['Portable',()=>openSqlJsDatabase(SQL)]]){
  test(name+' replays Synapse 1.0.0 and Kladis packages against historical and current dictionaries',t=>{
    const db=open(),catalog=createCatalog(db),s=catalog.soma;
    t.after(()=>catalog.close());
    function original(source,profile){
      const input=structuredClone(source);
      const {Manifest,Schema}=input.raw;
      for(const row of Manifest.slice(1))row[Manifest[0].indexOf('profile')]=profile;
      const entry=Schema.find(r=>r[1]==='Manifest'&&r[2]==='profile');
      entry[Schema[0].indexOf('constraints')]=JSON.stringify({enum:['SQL',profile]});
      return input;
    }
    const standard=original(r1,'Synapse'),legacy=original(r2,'Kladis');
    const first=confirmed(s,standard);
    const second=confirmed(s,legacy);
    const rawBefore=structuredClone(standard);
    for(const input of [standard,legacy]){
      assert.deepEqual(confirmed(s,{...input,format:'XLSX'}),second);
    }
    for(const input of [standard,legacy]){
      const snapshot=validateSoma(input.raw);
      snapshot.Schema.find(r=>r.table_name==='Manifest'&&r.column_name==='profile').constraints='{"enum":["SQL","Kladis"]}';
      const content=JSON.stringify(snapshot);
      const digest=createHash('sha256').update(content).digest('hex');
      const id=snapshot.Manifest[0].package_id;
      db.prepare('UPDATE soma_packages SET content=?,digest=? WHERE id=?').run(content,digest,id);
    }
    const saved=s.state();
    for(const input of [standard,legacy]){
      const preview=s.preview(input);
      assert.equal(preview.hash,saved.editions.find(r=>r.id===preview.id).digest);
      assert.equal(preview.skip,true);
      assert.deepEqual(confirmed(s,{...input,format:'XLSX'}),saved);
      const changed=structuredClone(input);
      changed.raw.Translations[1][5]+='!';
      assert.throws(()=>s.preview(changed),{status:409,message:/Package conflict/});
      assert.throws(()=>s.apply({...changed,token:preview.token,language:'ru'}),{status:409,message:/Конфликт пакета/});
      assert.deepEqual(s.state(),saved);
    }
    assert.deepEqual(standard,rawBefore);
    assert.equal(confirmed(s,{restore:first.active}).active,first.active);
    assert.equal(confirmed(s,{restore:second.active}).active,second.active);
    assert.deepEqual(s.state().editions,saved.editions);
    const missing=structuredClone(standard);
    delete missing.raw.ClassRules;
    assert.throws(()=>s.preview(missing),{status:400,message:/Table ClassRules is missing/});
    assert.throws(()=>s.preview({...missing,language:'ru'}),{status:400,message:/Не найдена таблица ClassRules/});
  });
  test(name+' Soma upgrades only the opened catalog and checks original spellings',async t=>{
    const first=open(),second=open(),a=createCatalog(first),b=createCatalog(second);
    t.after(()=>{a.close();b.close();});
    const source={name:'Данные',source:'Реестр.csv',sheet:'CSV',tagColumn:0,headerRow:1,
      headers:['Тег','Класс','Tectum-FLOW'],mapping:{1:'category',2:'extra'},
      rows:[[code,'Tectum-T-PUMP',125]]};
    const id=a.importExcel(source).tableId;
    b.importExcel(source);
    // Reproduce v23 links that stored a trimmed tag next to the original source cell.
    first.prepare("UPDATE excel_table_rows SET cells_json=json_set(cells_json, '$[0]', ?) WHERE table_id=?").run(' '+code,id);
    const oldTags=a.tags(),before=b.soma.state();
    assert.ok(oldTags.some(tag=>tag.code===code));
    first.exec('DROP VIEW soma_tables; DROP TABLE soma_choices; DROP TABLE soma_history; DROP TABLE soma_packages; PRAGMA user_version=23;');
    const migrated=createCatalog(first);
    assert.equal(first.prepare('PRAGMA user_version').get().user_version,26);
    assert.deepEqual(migrated.tags(),oldTags);
    const one=confirmed(migrated.soma,r1);
    assert.deepEqual(migrated.soma.spellings().map(v=>[v.code,v.raw]),[[code,' '+code]]);
    const record=migrated.datasets.save({name:'Исходное обозначение',mode:'live',
      recipe:{leftTableId:id,grain:'row',fields:[{ref:'L:C',type:'number'}],metric:{op:'sum',field:'L:C'}}});
    const snap=migrated.datasets.snapshot(record.id);
    await checkSnapshot(snap,evaluateSoma);
    assert.equal(snap.result.soma.tags[0].matches,false);
    const stale={version:one.version,code,field:'',target:'T-PUMP',language:'ru'};
    migrated.soma.choose(stale);
    confirmed(migrated.soma,r2);
    assert.throws(()=>migrated.soma.choose(stale),/изменилась/);
    assert.deepEqual(b.soma.state(),before);
    assert.deepEqual(b.tags(),oldTags);
    assert.deepEqual(b.soma.spellings(),[]);
    await assert.rejects(readSomaFiles([{size:32*1024*1024+1}]),/32 (?:MiB|МиБ)/);
  });
  test(name+' Soma totals preserve two works with and without three linked objects',async t=>{
    const c=createCatalog(open());
    t.after(()=>c.close());
    const source={name:'Работы',source:'Работы.csv',sheet:'CSV',tagColumn:0,headerRow:1,
      headers:['Тег','Класс','Сумма','Зона монтажа'],mapping:{1:'category'},
      rows:[[code,'Tectum-T-PUMP',100,'Север'],[code,'Tectum-T-PUMP',200,'Юг']]};
    c.importExcel({name:'Оборудование',source:'equipment.xlsx',sheet:'Лист',headerRow:1,
      headers:['Тег','Класс'],tagColumn:0,mapping:{1:'category'},rows:[[code,'Tectum-T-PUMP']]});
    const id=c.importExcel({...source,kind:'table-source',source:'PostgreSQL / works'}).tableId;
    const links=['1','2','3'].map(n=>n.repeat(22));
    const recipe={leftTableId:id,grain:'row',fields:[{ref:'L:C',type:'number'}],metric:{op:'sum',field:'L:C'}};
    for(const [edition,count] of [[r1,3],[r2,3],[r2,0]]){
      if(count===0)for(const guid of links)c.unlinkGeometry(guid);
      else if(edition===r1)for(const guid of links)c.linkGeometry(code,guid);
      const state=confirmed(c.soma,edition);
      assert.equal(c.tags().find(tag=>tag.code===code).geometryIds.length,count);
      const ds=c.datasets.save({name:'Работы '+state.active+' '+count,mode:'live',recipe});
      const saved=c.datasets.snapshot(ds.id);
      await checkSnapshot(saved,evaluateSoma);
      const db=new SQL.Database(createDatasetMart(SQL,saved,'http://127.0.0.1:8775'));
      const scalar=query=>db.exec(query)[0].values[0][0];
      assert.equal(scalar('SELECT count(*) FROM soma_tags'),1);
      assert.equal(scalar('SELECT count(*) FROM dataset_facts'),2);
      assert.equal(scalar('SELECT metric_value FROM dataset_totals'),300);
      assert.equal(scalar('SELECT package_sha256 FROM soma_standard'),state.editions.find(e=>e.id===state.active).digest);
      assert.equal(saved.result.rows[0].values['L:D'],'Север');
      db.close();
    }
  });
  test(name+' Soma rejects damaged packages and rolls back activation',t=>{
    const db=open(),catalog=createCatalog(db),s=catalog.soma;
    t.after(()=>catalog.close());
    const before=confirmed(s,r1);
    for(const damage of [
      raw=>delete raw.ClassRules,raw=>raw.Manifest.forEach(r=>{if(r[3]==='R2')r[4]='2.0';}),
      raw=>raw.Manifest[1][5]='SQL',raw=>raw.Attributes.push(raw.Attributes[1]),
      raw=>raw.Requirements[1][4]='UNKNOWN',raw=>raw.Requirements[2][0]='R1',
      raw=>raw.Schema[1][4]='text',raw=>raw.Mappings[1][3]='unknown',raw=>raw.Classes[1][2]='document',
      raw=>raw.RuleBlocks[2][3]='67',raw=>raw.Blocks[1][4]='-',raw=>raw.ClassRules[1][6]='(',
      raw=>raw.ListValues[1][3]='',raw=>raw.Attributes[0][1]='package_id'
    ]){
      const input=structuredClone(r2);damage(input.raw);
      assert.throws(()=>s.preview(input),String(damage));assert.deepEqual(s.state(),before);
    }
    const token=s.preview(r2).token;
    const changed=structuredClone(r2);changed.raw.Translations[1][5]='Changed';
    assert.throws(()=>s.apply({...changed,token,language:'ru'}),/изменились/);
    db.exec("CREATE TRIGGER fail_soma BEFORE INSERT ON soma_history BEGIN SELECT RAISE(ABORT,'no space'); END;");
    assert.throws(()=>s.apply({...r2,token}),/no space/);
    assert.deepEqual(s.state(),before);
    db.exec('DROP TRIGGER fail_soma');
    const after=confirmed(s,r2);
    assert.equal(after.history.length,2);
    assert.equal(db.prepare('SELECT count(*) AS n FROM soma_tables').get().n,44);
    assert.equal(confirmed(s,{...r1,format:'XLSX'}).active,after.active);
    assert.throws(()=>s.preview({...changed,language:'ru'}),/Конфликт/);
    assert.equal(confirmed(s,{restore:before.active}).active,before.active);
  });
  test(name+' Soma preserves tags, disconnected fields and frozen marts',async t=>{
    const db=open(),c=createCatalog(db);
    t.after(()=>c.close());
    const sample={name:'Замер А',source:'A.xlsx',sheet:'Факт',headerRow:1,tagColumn:0,
      headers:['Тег','Класс','Tectum-FLOW','Зона монтажа'],mapping:{1:'category',2:'extra',3:'extra'},
      rows:[[code,'Tectum-T-PUMP',125,'Север'],['1140-UX-001','Tectum-T-PUMP',175,'Юг']]};
    const id=c.importExcel(sample).tableId;
    c.linkGeometry(code,'1'.repeat(22));c.linkGeometry('1140-UX-001','2'.repeat(22));
    const tags=c.tags();
    const recipe={leftTableId:id,grain:'row',fields:[{ref:'L:C',type:'number'}],metric:{op:'sum',field:'L:C'}};
    const ds=c.datasets.save({name:'Контроль',mode:'live',recipe});
    const plain=c.datasets.snapshot(ds.id);
    assert.equal(plain.result.soma,undefined);
    const first=confirmed(c.soma,r1);
    const cell=c.soma.cells(code).find(f=>f.name==='Зона монтажа');
    assert.equal(cell.value,'Север');
    const saved=c.soma.choose({code,field:cell.key,target:'DESIGN',version:first.version});
    assert.equal(saved.choices.length,1);
    const one=c.datasets.snapshot(ds.id);
    confirmed(c.soma,r2);
    const two=c.datasets.snapshot(ds.id);
    assert.notEqual(one.revision,two.revision);
    for(const saved of [one,two]){
      const snapshot=c.datasets.get(ds.id,saved.revision);
      await checkSnapshot(snapshot,evaluateSoma);
      const bytes=createDatasetMart(SQL,snapshot,'http://127.0.0.1:8775');
      const mart=new SQL.Database(bytes);
      const query=sql=>mart.exec(sql)[0].values[0][0];
      assert.equal(query('SELECT revision FROM soma_standard'),saved===one?'R1':'R2');
      assert.equal(query("SELECT mask_status FROM soma_tags WHERE tag='1140-UP-001'"),saved===one?'Соответствует':'В работе');
      assert.equal(query("SELECT mask_status FROM soma_tags WHERE tag='1140-UX-001'"),'В работе');
      assert.equal(query('SELECT metric_value FROM dataset_totals'),300);
      assert.equal(query("SELECT count(*) FROM soma_requirements WHERE attribute_id='FLOW'"),2);
      mart.close();
    }
    assert.deepEqual(c.tags(),tags);
    assert.equal(c.soma.state().choices[0].target,'DESIGN');
    assert.equal(confirmed(c.soma,{restore:first.active}).choices[0].target,'DESIGN');
  });
}

const publishedKit=await JSZip.loadAsync(readFileSync(new URL('./fixtures/published-standard.zip',import.meta.url)));
async function publishedCsv(name){
  const zip=await JSZip.loadAsync(await publishedKit.file(name+'-CSV.zip').async('nodebuffer'));
  const raw=Object.fromEntries(await Promise.all(Object.values(zip.files).filter(f=>!f.dir).map(async f=>[
    f.name.split('/').at(-1).slice(0,-4),somaCsv((await f.async('string')).replace(/^\uFEFF/,''),f.name),
  ])));
  return {format:'CSV',raw};
}

test('EDWall-3D 1.1.0 preserves the full snapshot and mask order across revisions',async t=>{
  const fixture=JSON.parse(await publishedKit.file('expected.json').async('string'));
  const catalog=createCatalog(openNodeDatabase(':memory:'));
  t.after(()=>catalog.close());
  const store=catalog.soma;
  const inputs=await Promise.all(['EDWall-3D-R1-1.1.0','EDWall-3D-R2-1.1.0','Synapse-R1-1.0.0'].map(publishedCsv));
  const digest=revision=>fixture.packages['EDWall-3D-'+revision+'-1.1.0'].packageId;
  for(const [i,revision] of ['R1','R2'].entries()){
    const state=confirmed(store,inputs[i]);
    assert.equal(state.active,digest(revision));
    assert.equal(Object.keys(state.data).length,23);
    const childSelection={code:'child-test',field:'',target:fixture.child};
    const model=somaModel({...state,choices:[childSelection]});
    for(const object of [{category:fixture.pumpMapping},{code:childSelection.code}]){
      const rules=model.rulesFor(object);
      assert.equal(rules.length,i+1);
      assert.deepEqual(rules.map(r=>r.position),i===0?[1]:[1,2]);
      assert.ok(rules.every(r=>r.assigned_at_id===fixture.pump));
      const cases=Object.entries(fixture.samples[revision]);
      assert.deepEqual(await checkDesignations(cases.map(([code])=>({rules,codes:[code]})),evaluateSoma),
        cases.map(([,matches])=>matches));
    }
  }
  const saved=store.state();
  const snapshot=saved.data.StandardSnapshot.map(row=>row.payload).join('');
  assert.equal(snapshot,await publishedKit.file('EDWall-3D-R2-1.1.0-snapshot.json').async('string'));
  assert.deepEqual(confirmed(store,inputs[1]),saved);
  const edit=mutate=>{
    const raw=structuredClone(inputs[1].raw);
    mutate(raw);
    return {...inputs[1],raw};
  };
  const negatives=[
    [edit(raw=>raw.StandardSnapshot.pop()), /StandardSnapshot.*declared/i],
    [edit(raw=>{raw.StandardSnapshot.at(-1)[2]+=' ';}), /publication checksum/i],
    [edit(raw=>{raw.Classes[1][4]+='!';}), /content checksum/i],
    [edit(raw=>{
      const header=raw.ClassRules[0];
      const classAt=header.indexOf('class_id'), position=header.indexOf('position');
      raw.ClassRules.find(row=>row[classAt]===fixture.pump&&row[position]==='2')[position]='1';
    }), /duplicate/i],
    [edit(raw=>{raw.ClassRules[1]=inputs[0].raw.ClassRules[1];}), /ClassRules.*package/i],
  ];
  for(const [input,reason] of negatives){
    assert.throws(()=>store.preview(input),reason);
    assert.throws(()=>store.apply({...input,token:'invalid'}),reason);
    assert.deepEqual(store.state(),saved);
  }
  assert.equal(confirmed(store,{restore:digest('R1')}).active,digest('R1'));
  const legacy=confirmed(store,inputs[2]);
  assert.equal(legacy.active,fixture.packages['Synapse-R1-1.0.0'].packageId);
  assert.equal(Object.keys(legacy.data).length,22);
  assert.equal(confirmed(store,{restore:digest('R2')}).data.StandardSnapshot.map(row=>row.payload).join(''),snapshot);
});

test('Edition review lists unavailable masks by class and name and keeps document checks separate',()=>{
  const core={
    Classes:[{id:'c',code:'PUMP'}],Rules:[{id:'r1',name:'Pump series'},{id:'r2',name:'Pump alternative'}],
    ClassRules:[{class_id:'c',rule_id:'r1',limitation:'length'},{class_id:'c',rule_id:'r2',limitation:'dialect'},
      {class_id:'c',rule_id:'r3',limitation:null}],
  };
  const review=reviewFor(core);
  assert.deepEqual(review.masks,[{object:'PUMP',name:'Pump series',reason:'length'},
    {object:'PUMP',name:'Pump alternative',reason:'dialect'}]);
  assert.equal(review.separate,true);
  const simple={...core,ClassRules:[]};
  assert.equal(reviewFor(simple).separate,false);
  assert.equal(reviewFor(null).separate,false);
  const requirement={state:'required',evidencePolicy:{evidence:'certificate',criticality:'blocking'}};
  const data={...simple,Attributes:[{id:'a',name:'Flow'}],Stages:[{id:'s',name:'FEED'}],
    Requirements:[{id:'need',class_id:'c',attribute_id:'a',stage_id:'s',state:'required'}],
    StandardSnapshot:[{payload:JSON.stringify({standard:{requirements:{'c/a/s':requirement}}})}]};
  assert.equal(reviewFor(data).separate,true);
  assert.equal(reviewFor(data).evidence.rows[0].criticality,'blocking');
  const missing=reviewFor({...data,Requirements:[]});
  assert.equal(missing.evidence.unresolved,1);
  assert.equal(missing.separate,true);
});

test('A known match wins over an unavailable alternative in the card and BI',async()=>{
  const rules=[
    {id:'a',class_id:'PUMP',position:1,expression:'ALT-00[1-9]'},
    {id:'b',class_id:'PUMP',position:2,expression:null,limitation:'dialect'},
  ];
  const tags=['ALT-001','alt-001','ALT-01','ALT-001'+String.fromCharCode(10)]
    .map(code=>({code,variants:[],rule:'a',cls:'PUMP'}));
  const snapshot={result:{soma:{rules,tags}}};
  await checkSnapshot(snapshot,evaluateSoma);
  assert.deepEqual(tags.map(tag=>tag.matches),[true,null,null,null]);
  assert.deepEqual(await checkDesignations([{rules,codes:['ALT-001','ALT-001\n']}],evaluateSoma),[null]);
  assert.deepEqual(await checkDesignations([{rules:rules.slice(0,1),codes:['ALT-001']}],()=>[]),[null]);
});
test('active-revision projection exposes the live active identity in the Hub verification field names', () => {
  const state = { active: 'pkg-R1', data: { Manifest: [{ revision: 'R1', project_id: 'PRJ', profile: 'EDWall-3D', profile_version: '1', schema_version: '1.1.0' }] },
    editions: [{ id: 'pkg-R1', revision: 'R1', digest: 'a'.repeat(64), format: 'XLSX' }], history: [{ seq: 3, id: 'pkg-R1' }], version: 'state-v' };
  assert.deepEqual(activeRevisionProjection(state), { active: true, activeRevision: 'R1', activePackageId: 'pkg-R1',
    activeDataDigest: 'a'.repeat(64), activeProjectId: 'PRJ', activeProfile: 'EDWall-3D', activeProfileVersion: '1',
    activeSchemaVersion: '1.1.0', activeFormat: 'XLSX', stateVersion: 'state-v', historyLength: 1, historyHead: 'pkg-R1' });
  const empty = activeRevisionProjection({ active: null, data: null, editions: [], history: [], version: 'empty-v' });
  assert.equal(empty.active, false); assert.equal(empty.activeRevision, null); assert.equal(empty.activePackageId, null); assert.equal(empty.activeDataDigest, null);
});

test('large Standard XLSX allows XML overhead but bounds individual parts and the aggregate', () => {
  const MiB = 1024 * 1024;
  checkXmlSize(13156141, 34057654);
  checkXmlSize(32 * MiB, 64 * MiB);
  assert.throws(() => checkXmlSize(32 * MiB + 1, 40 * MiB), /32.*64/);
  assert.throws(() => checkXmlSize(1, 64 * MiB + 1), /32.*64/);
});
