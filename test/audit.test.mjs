import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createProjectStore } from '../src/project-store.js';
import { createMeshCacheManager } from '../core/ifc/ifc-mesh-cache.mjs';
import { exportAuditWorkbookBytes } from '../core/excel/excel-export.mjs';

test('A comparison over the workbook limit fails instead of omitting the last identifiers',async()=>{
  const rows=Array(20001).fill({code:'P-001',status:'Changed'});
  for(const lang of ['en','ru']){
    await assert.rejects(exportAuditWorkbookBytes(rows,lang),error=>
      error.status===413 && error.message.includes('20001') && error.message.includes('20000') &&
      (lang==='en'?/smaller/:/меньше/).test(error.message));
  }
});

function folder(name='Same') {
  const files = new Map();
  const lookup = (key, create, make) => {
    if (!files.has(key) && create) files.set(key, make());
    if (!files.has(key)) throw new DOMException('missing', 'NotFoundError');
    return files.get(key);
  };
  return {
    name, kind:'directory', files, entries:()=>files.entries(), queryPermission:async()=>'granted',
    async getDirectoryHandle(key,opts){return lookup(key,opts?.create,()=>folder(key))},
    async getFileHandle(key,opts){
      return lookup(key,opts?.create,()=>{
        let file=new File([],key);
        return {name:key,kind:'file',getFile:async()=>file,async createWritable(){
          let pending;
          return {write:async data=>{pending=data},close:async()=>{file=new File([pending],key)}};
        }};
      });
    }
  };
}
const value=async dir=>new Uint8Array(await (await dir.files.get('project.sqlite').getFile()).arrayBuffer())[0];
const bytes=n=>new Uint8Array([n]);

test('Portable waits for the old project and never redirects a save to a different same-name folder',async()=>{
  const s=createProjectStore(),a=folder(),b=folder();
  await s.openFolderHandle(a);
  const pending=s.saveDbBytes(bytes(1));
  await s.openFolderHandle(b); await pending;
  assert.equal(await value(a),1);
  assert.equal(b.files.size,0);
  assert.equal(s.getState().lastSavedAt,null);
  s.scheduleSave(()=>bytes(2));
  await s.openInMemory();
  assert.equal(await value(b),2);
  for(const dir of [a,b])assert(dir.files.has('project.bak1.sqlite'));
});
test('Portable serializes manual and scheduled writes and reports a disk failure',async()=>{
  const s=createProjectStore(),d=folder();
  await s.openFolderHandle(d);
  const h=await d.getFileHandle('project.sqlite',{create:true});
  const original=h.createWritable;
  let count=0;
  h.createWritable=async()=>{if(!count++)await wait(40);return original()};
  const older=s.saveDbBytes(bytes(1));
  s.scheduleSave(()=>bytes(2));
  await Promise.all([older,s.flushSave(()=>bytes(2))]);
  assert.equal(await value(d),2);
  h.createWritable=async()=>{throw new Error('disk full')};
  await assert.rejects(s.saveDbBytes(bytes(3)),/disk full/);
  assert(s.getState().dirty);
  await assert.rejects(s.openInMemory(),/disk full/);
  assert.equal(s.getState().hasFolder,true);
  h.createWritable=original;
  await s.flushSave(()=>bytes(3));
  assert.equal(await value(d),3);
});
test('Portable does not report a successful memory snapshot when IndexedDB is unavailable',async()=>{
  const s=createProjectStore();
  await s.openInMemory();
  await assert.rejects(s.saveDbBytes(bytes(1)),/IndexedDB/);
  assert(s.getState().dirty);assert.equal(s.getState().lastSavedAt,null);
});
test('Portable ZIP restores folder registry and refuses an incomplete directory scan',async()=>{
  const s=createProjectStore(),d=folder();
  await s.openFolderHandle(d);
  await s.saveRegistryFile(new File(['ID\n001'],'tags.csv'));
  await d.getFileHandle('other.csv',{create:true});
  const zip=await s.buildBackupZip(bytes(1));
  const copy=createProjectStore();
  await copy.restoreBackup(zip);
  const list=await copy.listRegistryFiles();
  assert.deepEqual(list.map(x=>x.name),['tags.csv']);
  assert.equal(await(await copy.readRegistryFile(list[0].path)).text(),'ID\n001');
  d.files.get('registry').entries=()=>{throw new Error('denied')};
  await assert.rejects(s.buildBackupZip(bytes(1)),/denied/);
});
test('Desktop resolves or cancels every job on replace and close',async t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'queue-'));
  t.after(()=>dir.remove());
  const queue=createMeshCacheManager();
  const job={key:'test',inputPath:resolve('data/plant-room.ifc'),outputPath:join(dir.path,'out.gz')};
  const jobs=[queue.enqueue(job),queue.enqueue({...job,force:true}),queue.enqueue({...job,force:true})];
  const done=Promise.allSettled(jobs);
  await jobs[2];
  const results=await Promise.race([done,wait(500,null,{ref:false})]);
  assert.deepEqual(results?.map(x=>x.status),['rejected','rejected','fulfilled']);
  assert(results.slice(0,2).every(r=>r.reason.name==='AbortError'));
  const pending=[queue.enqueue(job),queue.enqueue({...job,key:'next'})];
  queue.close();
  for(const promise of pending)await assert.rejects(promise,{name:'AbortError'});
  assert.equal(queue.isProcessing('next'),false);
});

test('An IFC cache binds the decoded geometry to the original bytes across restart and replacement',async t=>{
  const {writeFileSync,statSync,utimesSync}=await import('node:fs');
  const {createHash}=await import('node:crypto');
  const {twoPumps}=await import('./scene-register.mjs');
  const dir=mkdtempDisposableSync(join(tmpdir(),'revision-'));
  t.after(()=>dir.remove());
  const input=join(dir.path,'sample.ifc'),mesh=join(dir.path,'geometry.gz');
  const job={key:'sample',inputPath:input,outputPath:mesh};
  const original=twoPumps.buffer;
  const replacement=Buffer.from(original.toString().replace('(2.,0.,0.)','(3.,0.,0.)'));
  assert.equal(original.length,replacement.length);
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  assert.notEqual(digest(original),digest(replacement));
  const queue=createMeshCacheManager();
  writeFileSync(input,original);
  const previous=statSync(input);
  await queue.enqueue(job);
  assert(queue.isFresh(input,mesh));
  await queue.close();
  const resumed=createMeshCacheManager();
  t.after(()=>resumed.close());
  assert.equal(resumed.ifcRevision(input,mesh),digest(original));
  writeFileSync(input,replacement);
  utimesSync(input,previous.atime,previous.mtime);
  assert(!resumed.isFresh(input,mesh));
  assert.equal(resumed.ifcRevision(input,mesh),null);
  await resumed.enqueue(job);
  assert.equal(resumed.ifcRevision(input,mesh),digest(replacement));
  writeFileSync(mesh,Buffer.alloc(128));
  assert(!resumed.isFresh(input,mesh));
});

test('Portable installer retains previous files and rejects a damaged release before switching', async t=>{
  const { installPortable, sealPortable, portableName }=await import('../scripts/install-portable.mjs');
  const {readFileSync,writeFileSync,mkdirSync,readdirSync}=await import('node:fs');
  const dir=mkdtempDisposableSync(join(tmpdir(),'install-'));
  t.after(()=>dir.remove());
  const stage=join(dir.path,'stage'),live=join(dir.path,'live'),backups=join(dir.path,'backups');
  mkdirSync(join(stage,'Demo-Project'),{recursive:true});
  writeFileSync(join(stage,'Demo-Project','project.sqlite'),'db');
  writeFileSync(join(stage,'README.txt'),'readme');
  const file=join(stage,portableName);
  writeFileSync(file,'old');
  sealPortable(stage,file);
  installPortable(stage,live,backups);
  writeFileSync(join(live,'user.txt'),'keep');
  writeFileSync(file,'new');
  assert.throws(()=>installPortable(stage,live,backups),/SHA-256/);
  assert.equal(readFileSync(join(live,portableName),'utf8'),'old');
  const stage2=join(dir.path,'next');
  mkdirSync(join(stage2,'Demo-Project'),{recursive:true});
  writeFileSync(join(stage2,'Demo-Project','project.sqlite'),'db2');
  writeFileSync(join(stage2,'README.txt'),'readme');
  writeFileSync(join(stage2,portableName),'new');
  sealPortable(stage2,file);
  installPortable(stage2,live,backups);
  assert.equal(readFileSync(join(live,portableName),'utf8'),'new');
  assert.equal(readFileSync(join(live,'user.txt'),'utf8'),'keep');
  assert.equal(readFileSync(join(live,'Demo-Project','project.sqlite'),'utf8'),'db');
  assert.equal(readFileSync(join(backups,readdirSync(backups)[0]),'utf8'),'old');
  writeFileSync(join(stage2,'unlisted.txt'),'do not ship');
  assert.throws(()=>installPortable(stage2,join(dir.path,'another'),backups),/состав/);
});

test('Desktop folder copy verifies the SQLite snapshot, ATT and attachments without copying unrelated files', async t => {
  const { copyProject } = await import('../scripts/copy-project.mjs');
  const { mkdirSync, writeFileSync, existsSync, readFileSync } = await import('node:fs');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempDisposableSync(join(tmpdir(),'copy-'));
  t.after(()=>dir.remove());
  const root = dir.path, target = join(root,'copy');
  const db = new DatabaseSync(join(root,'tags.sqlite'));
  try {
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE custom_models(filename,size_bytes,att_filename,att_size_bytes);"+
      "INSERT INTO custom_models VALUES('a.rvm',3,'a.att',3); CREATE TABLE attachments(filename,size_bytes);"+
      "INSERT INTO attachments VALUES('b.pdf',3)");
    for (const name of ['custom-models','attachments']) mkdirSync(join(root,name));
    writeFileSync(join(root,'project.json'), JSON.stringify({name:'Project',unrelated:'ignore'}));
    for (const name of ['custom-models/a.rvm','custom-models/a.att','attachments/b.pdf','custom-models/other.ifc','home-network.json']) {
      writeFileSync(join(root,name),'abc');
    }
    const copied = await copyProject(root,target);
    assert.equal(copied.length,5);
    assert.deepEqual(JSON.parse(readFileSync(join(target,'project.json'),'utf8')),{name:'Project'});
    for (const item of copied) assert(existsSync(join(target,item.name)));
    assert(!existsSync(join(target,'custom-models/other.ifc')));
    assert(!existsSync(join(target,'home-network.json')));
    assert.equal(readFileSync(join(target,'custom-models/a.att'),'utf8'),'abc');
    await assert.rejects(copyProject(root,target),{code:'EEXIST'});
    const failed = join(root,'failed');
    await assert.rejects(copyProject(root,failed,()=>{
      db.exec("UPDATE custom_models SET size_bytes=1");
    }),/changed during copy/);
    assert(!existsSync(join(failed,'tags.sqlite')));
    assert(!existsSync(join(failed,'project.json')));
    await assert.rejects(copyProject(root,join(root,'wrong-size')),/Unexpected file size/);
    db.exec("UPDATE custom_models SET filename='../other'");
    await assert.rejects(copyProject(root,join(root,'invalid')),/Invalid file name/);
  } finally { db.close(); }
});
