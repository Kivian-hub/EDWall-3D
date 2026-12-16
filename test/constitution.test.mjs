import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import initSqlJs from 'sql.js';
import {createProjectStore} from '../src/project-store.js';
import {openNodeDatabase} from '../core/db/node-db.mjs';
import {openSqlJsDatabase} from '../core/db/sqljs-db.mjs';
import {createCatalog} from '../core/catalog/catalog-core.mjs';
import {autoLinkTagsToElements} from '../core/catalog/tag-linker.mjs';
import {evaluateDataset} from '../core/dataset/dataset-engine.mjs';
import {createDatasetMart} from '../core/dataset/dataset-mart.mjs';
const SQL=await initSqlJs();
const sheet=(rows,more={})=>({name:'Pumps',source:'p.xlsx',sheet:'Работы',headerRow:1,headers:['Тег','Статус'],tagColumn:0,rows,...more});
for(const [mode,open] of [['Desktop',()=>openNodeDatabase(':memory:')],['Portable',()=>openSqlJsDatabase(SQL)]]){
 function run(name,check){test(mode+' '+name,t=>{const db=open(),c=createCatalog(db);t.after(()=>c.close());return check(c,db)})}
 run('К2: case-distinct codes retain independent cells, including companion sheets',(c,db)=>{
   c.importExcel(sheet([['PV-001',11],['pv-001',22]],{tagIdentity:'exact'}));
   assert.deepEqual(c.tags().map(t=>t.code),['PV-001','pv-001']);
   assert.deepEqual(['PV-001','pv-001'].map(code=>c.tag(code).excelAttributes[0].value),[11,22]);
 });
 run('К2: table-only import cannot assign a near tag',(c,db)=>{
   c.importExcel(sheet([['PV-001',11]]));
   c.importExcel(sheet([['pv-001',22]],{kind:'table-source',tagIdentity:'exact'}));
   assert.equal(db.prepare('select tag_code from excel_table_rows where table_id=2').get().tag_code,null);
 });
 run('К7: conflicting statuses require explicit choice regardless of order',(c)=>{
   c.importExcel(sheet([['P-01','Готов']]));
   c.importExcel(sheet([['P-01','Задержан']],{name:'Другой',source:'second.xlsx'}));
   assert.equal(c.tags()[0].status,'');
   const field=c.valueOrigins('P-01').fields.find(f=>f.label==='Статус');
   assert.equal(field.origin,'conflict');
   c.chooseValue('P-01',{key:field.key,tableId:1,row:2});
   assert.equal(c.tags()[0].status,'Готов');
 });
 run('К8: table replay keeps its table and rows',(c)=>{
   const input=sheet([['P-01',0]],{kind:'table-source'});
   assert.equal(c.importExcel(input).tableId,c.importExcel(input).tableId);
   assert.equal(c.datasets.sources().length,1);
 });
 run('К8: secondary sheet must obey the same bound',(c)=>{
   assert.throws(()=>c.importExcel(sheet([['P-01',0]],{otherSheets:[{sheet:'large',headerRow:1,headers:['Тег'],rows:Array(100001).fill(['P-01'])}]})),/100.000|лист/i);
   assert.equal(c.datasets.sources().length,0);
 });
}
test('К1: fuzzy IFC names and multiple literal objects are not confirmed',()=>{
 const elements=['PV-001','A-01','A-01','V-103','Outlet V-102'].map((name,i)=>({name,guid:String(i).repeat(22)}));
 const tags=['pv001','A-01','V-103','V-102'].map(code=>({code}));
 assert.deepEqual(autoLinkTagsToElements({tags,elements}).links.map(l=>l.code),['V-103']);
});
test('Portable backup includes paired model bytes, attachment, checksum and refuses missing data',async()=>{
 const store=createProjectStore();
 const m=await store.addModelFile('plant.rvm',new File(['model'],'plant.rvm'));
 await store.setModelAttFile(m.filename,new File(['properties'],'plant.att'));
 await store.saveAttachment('doc.txt',new TextEncoder().encode('doc'),'text/plain');
 const zip=await JSZip.loadAsync(await store.buildBackupZip(new Uint8Array([5]),[{filename:'doc.txt'}]));
 assert.ok(zip.file('models/plant.rvm'));
 assert.equal(await zip.file('models/plant.att').async('string'),'properties');
 const manifest=JSON.parse(await zip.file('backup-info.json').async('string'));
 assert.equal(manifest.files.length,4);
 await assert.rejects(store.buildBackupZip(new Uint8Array([5]),[{filename:'missing.txt'}]));
});
const table=(tableId,rows)=>({tableId,source:'test.xlsx',sheet:'Sheet'+tableId,columns:['A','B','C'].map(letter=>({letter,label:letter,isTag:letter==='A'})),rows:rows.map((values,i)=>({values,rowNumber:i+2,code:values[0]}))});
const recipe={leftTableId:1,rightTableId:2,join:{left:'L:A',right:'R:A',mode:'exact-tag'},groupBy:'L:B',metric:{op:'sum',field:'R:C',factKey:'R:B'}};
const mart=(result,r=recipe)=>new SQL.Database(createDatasetMart(SQL,{id:1,name:'test',revision:1,createdAt:'2026-12-14',result,recipe:r,sourceVersions:[]},'http://127.0.0.1/projects/test/'));
for(const [label,works,total] of [['К4 two jobs',[['A','T1',100],['A','T2',200]],300],['К5 missing assignment',[['A','T1',243],['B','М-011',80]],323]]){
 test(label+' survives on the right and in the mart',()=>{
  const result=evaluateDataset(recipe,[table(1,[['A','X']]),table(2,works)]);
  assert.equal(result.totals.value,total);
  const db=mart(result);
  assert.deepEqual(db.exec('select count(*),sum(metric_value) from dataset_facts')[0].values,[[2,total]]);
  db.close();
 });
}
test('reject equal-value substitution before publishing',()=>{
 const result=evaluateDataset(recipe,[table(1,[['A','X']]),table(2,[['A','T1',100]])]);
 result.rows[0].values['R:B']='T2';
 assert.throws(()=>mart(result),/сверк|работ|исходн/i);
});
test('К10: mart only includes the explicit field list',()=>{
 const result=evaluateDataset(recipe,[table(1,[['A','X','SECRET']]),table(2,[['A','T1',100]])]);
 const db=mart(result,{...recipe,publishFields:['L:B','R:B','R:C']});
 assert.deepEqual(db.exec('select field_ref from dataset_fields order by field_ref')[0].values,[['L:B'],['R:B'],['R:C']]);
 db.close();
});
test('Desktop includes the registered model only, without network settings',async t=>{
 const {startPortal}=await import('../server/server.mjs');
 const {mkdtemp,readFile,rm,writeFile}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'portal-backup-'));
 const dbFile=process.platform==='win32'&&/^[A-Z]:/.test(folder)
  ? folder[0].toLowerCase()+folder.slice(1)+'\\tags.sqlite'
  : join(folder,'tags.sqlite');
 const server=await startPortal({port:0,dbPath:dbFile});
 t.after(async()=>{await server.close();await rm(folder,{recursive:true,force:true})});
 const raw=await readFile(new URL('./fixtures/native-sample.nwc',import.meta.url));
 const post=await fetch(server.url+'/api/models',{method:'POST',headers:{'x-model-name':'audit.nwd'},body:raw});
 assert.equal(post.status,201);
 await writeFile(join(folder,'custom-models','neighbour.nwd'),'not part of project');
 const zip=await JSZip.loadAsync(await(await fetch(server.url+'/api/backup.zip')).arrayBuffer());
 assert.equal(zip.file(/custom-models\/.+\.nwd$/).length,1);
 assert.equal(zip.file('custom-models/neighbour.nwd'),null);
 assert.equal(zip.file('home-network.json'),null);
 assert.deepEqual(await zip.file(/custom-models\/.+\.nwd$/)[0].async('nodebuffer'),raw);
 const {restoreDesktop}=await import('../scripts/restore-project.mjs');
 const target=join(folder,'new-project');
 const archive=await zip.generateAsync({type:'uint8array'});
 await restoreDesktop(archive,target);
 const filename=zip.file(/custom-models\/.+\.nwd$/)[0].name;
 assert.deepEqual(await readFile(join(target,filename)),raw);
 await assert.rejects(restoreDesktop(archive,target),{code:'EEXIST'});
 const manifest=JSON.parse(await zip.file('backup-info.json').async('string'));
 manifest.files=manifest.files.filter(e=>e.path!==filename);
 zip.file('backup-info.json',JSON.stringify(manifest));zip.remove(filename);
 await assert.rejects(restoreDesktop(await zip.generateAsync({type:'uint8array'}),join(folder,'incomplete')),/Incomplete project archive/i);
});
test('Portable can restore a complete ZIP in a fresh session and detect a damaged model',async()=>{
 const store=createProjectStore();
 await store.addModelFile('demo.ifc',new File(['model'],'demo.ifc'));
 const bytes=await store.buildBackupZip(new Uint8Array([5]));
 const other=createProjectStore();
 assert.equal(typeof other.restoreBackup,'function');
 await other.restoreBackup(bytes);
 assert.equal(await (await other.readModelFile('mem/demo.ifc')).text(),'model');
 const zip=await JSZip.loadAsync(bytes);
 zip.file('models/demo.ifc','corrupt');
 await assert.rejects(other.restoreBackup(await zip.generateAsync({type:'uint8array'})));
 assert.equal(await (await other.readModelFile('mem/demo.ifc')).text(),'model');
});
test('schema 20 migration preserves evidence and isolates a stale folded link',()=>{
 const db=openNodeDatabase(':memory:');const c=createCatalog(db);
 c.importExcel(sheet([['V-01',1]]));
 db.exec(`UPDATE excel_table_rows SET cells_json='["v-01",1]';PRAGMA user_version=20`);
 const upgraded=createCatalog(db);
 assert.equal(db.prepare('select tag_code from excel_table_rows').get().tag_code,null);
 assert.equal(db.prepare('select count(*) n from identity_review').get().n,1);
 assert.equal(upgraded.tags()[0].status,'');
 assert.equal(upgraded.valueOrigins('V-01').review[0].sourceCode,'v-01');
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 upgraded.close();
});
test('document loaded before its tag gets a new exact mention without a second document',()=>{
 const c=createCatalog(openNodeDatabase(':memory:'));
 const doc={name:'demo.pdf',content:btoa('%PDF-1.7 demo'),locations:[{label:'p.1',text:'A-01'}]};
 c.documents.add(doc);c.importExcel(sheet([['A-01',0]]));
 assert.equal(c.documents.mentions('A-01').length,1);
 c.documents.add(doc);
 assert.equal(c.documents.mentions('A-01').length,1);
 c.close();
});
test('removing chosen source cannot leave its value in the active field',()=>{
 const c=createCatalog(openNodeDatabase(':memory:'));
 c.importExcel(sheet([['P-1','A']]));
 c.importExcel(sheet([['P-1','B']],{name:'B',source:'b.xlsx'}));
 c.excelTables.removeWorkbook({source:'b.xlsx'});
 assert.notEqual(c.tags()[0].status,'B');
 c.close();
});
test('К10: reject incorrect facts on disk and another project writing to the same target',async t=>{
 const {createDatasetPublisher}=await import('../core/dataset/dataset-publisher.mjs');
 const {mkdtemp,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'publish-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const pub=createDatasetPublisher(folder);
 const result=evaluateDataset(recipe,[table(1,[['A','X','SECRET']]),table(2,[['A','T1',100]])]);
 const db=mart(result);
 const push=revision=>pub.publish({id:1,revision,bytes:db.export(),expectedFacts:result.sourceFacts});
 await push(1);
 db.run("update dataset_metadata set snapshot_revision=2; update dataset_facts set metric_value=99");
 await assert.rejects(push(2),/сверк/i);
 db.run("update dataset_facts set metric_value=100; update dataset_metadata set portal_url='http://127.0.0.1/projects/another/'");
 await assert.rejects(push(2),/проект/i);
 assert.equal((await pub.status(1)).revision,1);
 db.close();
});
test('К10: private filters cannot leak into published metadata',()=>{
 const result=evaluateDataset(recipe,[table(1,[['A','X','SECRET']]),table(2,[['A','T1',100]])]);
 const db=mart(result,{...recipe,filters:[{field:'L:C',value:'SECRET'}],publishFields:['L:B','R:B','R:C']});
 assert.equal(Buffer.from(db.export()).includes('SECRET'),false);
 db.close();
});
test('Desktop makes a verified database copy before migrating an old project',async t=>{
 const {openCatalog}=await import('../core/catalog/catalog.mjs');
 const {mkdtemp,rm,readdir}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'before-schema-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const path=join(folder,'tags.sqlite');
 const old=openCatalog(path,{seedDemo:false});
 old.importExcel(sheet([['P-1','A']]));
 old.db.exec('PRAGMA user_version=20');
 old.close();
 for(let i=0;i<2;i++)openCatalog(path,{seedDemo:false}).close();
 const copies=(await readdir(folder)).filter(f=>f.startsWith('tags.sqlite.pre-v20-'));
 assert.equal(copies.length,1);
 const copy=openNodeDatabase(join(folder,copies[0]));
 assert.equal(copy.prepare('PRAGMA user_version').get().user_version,20);
 assert.equal(copy.prepare('select code from tags').get().code,'P-1');
 copy.close();
});
test('Portable protects the original folder database before a schema upgrade and refuses unreadable projects',async()=>{
 const files=new Map();
 const original=new SQL.Database();
 original.run('PRAGMA user_version=20');
 files.set('project.sqlite',original.export());original.close();
 const handle={name:'project',queryPermission:async()=>'granted',async getFileHandle(name,{create}={}){
   if(!create && !files.has(name)) throw new DOMException('missing','NotFoundError');
   return {getFile:async()=>new File([files.get(name)],name),createWritable:async()=>({
     async write(data){files.set(name,data)},async close(){}
   })};
 }};
 const store=createProjectStore();
 const {dbBytes}=await store.openFolderHandle(handle);
 assert.equal([...files.keys()].filter(n=>n.startsWith('project.pre-v20-')).length,1);
 assert.deepEqual([...files.values()][1],dbBytes);
 await assert.rejects(store.openFolderHandle({...handle,getFileHandle:async()=>{throw new Error('denied')}}),/denied/);
});
test('automatic links never take an object owned by another tag',()=>{
 const c=createCatalog(openNodeDatabase(':memory:'));
 c.importExcel(sheet([['A','one'],['B','two']]));
 const guid='0'.repeat(22);
 c.linkGeometry('A',guid);
 const assignment=c.applyGeometryLinks([{code:'B',globalIds:[guid]}],{replaceExisting:false});
 assert.equal(assignment.skipped,1);
 assert.deepEqual(c.tag('A').geometryIds,[guid]);
 c.close();
});
