import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { startPortal } from '../server/server.mjs';
import { restoreDesktop } from '../scripts/restore-project.mjs';
import { copyProject } from '../scripts/copy-project.mjs';
import { COLLAB_ROLE_POLICY_SCHEMA_V2 } from '../server/collaboration.mjs';
import { buildArchive } from '../server/project-backup.mjs';

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), '3D Проект с пробелами '));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
function settings() {
  return { schema: COLLAB_ROLE_POLICY_SCHEMA_V2, actors: ['reader','editor','approver'].map(role =>
    ({id:role, role, projects:['*'], active:true, token:randomUUID()})) };
}
const credentials = actor => ({ Authorization: 'Bearer ' + actor.token });
async function archive(portal, actor, prefix = '') {
  const response = await fetch(portal.url + prefix + '/api/backup.zip', { headers: credentials(actor) });
  assert.equal(response.status,200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const zip = await JSZip.loadAsync(bytes, { checkCRC32:true });
  return { bytes, zip, manifest:JSON.parse(await zip.file('backup-info.json').async('text')) };
}
test('Server snapshots require current approval and project access, and never contain access settings', async t => {
  const dir = await sandbox(t);
  const policy = settings();
  const [reader, editor, approver] = policy.actors;
  const rolePolicyFile = join(dir, 'access.json');
  const save = () => writeFile(rolePolicyFile,JSON.stringify(policy));
  await save();
  const portal = await startPortal({port:0, dbPath:join(dir,'tags.sqlite'), rolePolicyFile});
  try {
    const added = await fetch(portal.url + '/api/projects',{method:'POST',headers:{...credentials(approver),'Content-Type':'application/json'},body:JSON.stringify({name:'Training area'})});
    assert.equal(added.status,201);
    const {path} = await added.json();
    for (const prefix of ['',path]) {
      const url = portal.url + prefix + '/api/backup.zip';
      assert.equal((await fetch(url)).status,401);
      for (const actor of [reader,editor]) {
        for (const method of ['GET','HEAD']) {
          const response = await fetch(url,{method,headers:credentials(actor)});
          assert.equal(response.status,403);
          assert.equal(response.headers.get('content-disposition'),null);
          if(method==='GET') assert.equal((await response.json()).code,'ROLE_FORBIDDEN');
        }
        for (const lang of ['en','ru']) {
          const response = await fetch(url,{headers:{...credentials(actor),Accept:'text/html','Accept-Language':lang}});
          assert.equal(response.status,403);
          assert.match(response.headers.get('content-type'),/^text\/plain/);
          const text=await response.text();
          assert.match(text,lang==='ru'?/копи/:/backup/i);
          assert.doesNotMatch(text,/ROLE_|[{}]|\.json|sqlite/);
        }
      }
      const {bytes,zip,manifest}=await archive(portal, approver, prefix);
      assert.equal(zip.file('role-policy.json'),null);
      assert.ok(policy.actors.every(a=>!bytes.includes(Buffer.from(a.token))));
      assert.equal(manifest.requiresRolePolicy,true);
      assert.equal(JSON.parse(await zip.file('project.json').async('text')).requiresRolePolicy,true);
      assert.equal((await archive(portal,approver,prefix)).manifest.generation.id,manifest.generation.id);
    }
    approver.projects=['primary'];
    await save();
    assert.equal((await fetch(portal.url+path+'/api/backup.zip',{headers:credentials(approver)})).status,403);
    const generate=JSZip.prototype.generateAsync;
    const hook=t.mock.method(JSZip.prototype,'generateAsync', async function (...args) {
      const bytes=await generate.apply(this,args);
      approver.active=false;
      await save();
      return bytes;
    });
    const expired = await fetch(portal.url+'/api/backup.zip',{headers:credentials(approver)});
    assert.equal(hook.mock.callCount(),1);
    hook.mock.restore();
    assert.equal(expired.status,403);
    assert.equal(expired.headers.get('content-disposition'),null);
    assert.equal((await expired.json()).code,'ACTOR_REVOKED');
    assert.equal((await fetch(portal.url+'/api/backup.zip',{headers:credentials(approver)})).status,403);
  } finally { await portal.close(); }
});

test('Unfinished restores leave no target or staging files, and protected copies require separate access settings', async t => {
  const dir=await sandbox(t), rolePolicyFile=join(dir,'access.json');
  const policy=settings();
  await writeFile(rolePolicyFile,JSON.stringify(policy));
  const source=await startPortal({port:0, dbPath:join(dir,'tags.sqlite'),rolePolicyFile});
  const {bytes,manifest,zip}=await archive(source,policy.actors[2]).finally(()=>source.close());
  const target=join(dir,'Восстановленный проект');
  const before=await readdir(dir);
  for(const step of ['tags.sqlite','plant-room.ifc','project.json']){
    await assert.rejects(restoreDesktop(bytes,target, name=>{if(name===step)throw new Error('Stop test');}),/Stop test/);
    assert.deepEqual(await readdir(dir),before);
  }
  await restoreDesktop(bytes,target);
  assert.equal((await readdir(target)).includes('role-policy.json'),false);
  await assert.rejects(restoreDesktop(bytes,target),{code:'EEXIST'});
  const fresh=settings();
  await writeFile(rolePolicyFile,JSON.stringify(fresh));
  const duplicate=join(dir,'Дополнительная копия');
  const expectedFolders=await readdir(dir);
  await assert.rejects(copyProject(target,duplicate,async()=>{throw new Error('Interrupted copy');}),/Interrupted copy/);
  assert.deepEqual(await readdir(dir),expectedFolders);
  await copyProject(target,duplicate);
  for (const folder of [target,duplicate]) {
    const dbPath=join(folder,'tags.sqlite');
    await assert.rejects(startPortal({port:0,dbPath}),{code:'ACCESS_SETTINGS_REQUIRED'});
    await assert.rejects(startPortal({port:0,dbPath,rolePolicyFile:join(dir,'missing.json')}),{code:'ACCESS_SETTINGS_REQUIRED'});
    await assert.rejects(startPortal({port:0,dbPath,rolePolicyFile:join(folder,'project.json')}),{code:'ACCESS_SETTINGS_REQUIRED'});
    const server=await startPortal({port:0,dbPath,rolePolicyFile});
    try {
      const query=async actor=>fetch(server.url+'/api/tags',{headers:credentials(actor)});
      assert.equal((await query(policy.actors[2])).status,401);
      assert.equal((await (await query(fresh.actors[0])).json()).tags.length,130);
      assert.equal((await archive(server,fresh.actors[2])).manifest.generation.id,manifest.generation.id);
    } finally {await server.close();}
  }
  // Previous editions included access settings. Do not reactivate or unpack those credentials.
  const entries=manifest.files.filter(x=>x.path!=='project.json').map(({path})=>({path,read:()=>zip.file(path).async('uint8array')}));
  entries.push({path:'role-policy.json',read:()=>Buffer.from(JSON.stringify(policy))});
  const legacy=await buildArchive(entries,{portable:false,projectName:'Training project'});
  const old=join(dir,'Предыдущая версия');
  await restoreDesktop(legacy,old);
  assert.equal((await readdir(old)).includes('role-policy.json'),false);
  await assert.rejects(startPortal({port:0,dbPath:join(old,'tags.sqlite')}),{code:'ACCESS_SETTINGS_REQUIRED'});
});

test('A port conflict cannot create or change a project, and initialization failure releases the listener',async t=>{
  const root=await sandbox(t);
  const holder=createServer();
  holder.listen({port:0,host:'127.0.0.1'});
  await once(holder,'listening');
  const {port}=holder.address();
  const folder=join(root,'Новое подключение');
  const dbPath=join(folder,'tags.sqlite');
  try {
    await assert.rejects(startPortal({port,dbPath}),{code:'EADDRINUSE'});
    assert.deepEqual(await readdir(root),[]);
    const proc=await promisify(execFile)(process.execPath,['server/server.mjs'],{windowsHide:true,timeout:10000,
      env:{...process.env,TECTUM_DATA_DIR:folder,KLADIS_DATA_DIR:folder,TECTUM_PORT:String(port)}}).catch(error=>error);
    assert.equal(proc.code,1);
    assert.match(proc.stderr,/port .*in use/i);
    assert.match(proc.stderr,/Порт .*занят/);
    assert.doesNotMatch(proc.stderr,/EADDRINUSE|\n\s+at |tags\.sqlite|scripts\/|[A-Z]:\\/);
    assert.deepEqual(await readdir(root),[]);
    await mkdir(folder);
    const existing=await startPortal({port:0,dbPath});
    await existing.close();
    const original=await readFile(dbPath);
    const names=await readdir(folder);
    await assert.rejects(startPortal({port,dbPath}),{code:'EADDRINUSE'});
    assert.deepEqual(await readdir(folder),names);
    assert.ok((await readFile(dbPath)).equals(original));
  }finally{await new Promise(resolve=>holder.close(resolve));}
  const unfinished=join(root,'Unfinished recovery');
  await mkdir(unfinished);
  await writeFile(join(unfinished,'incomplete.sqlite'),'Staged file');
  await assert.rejects(startPortal({port,dbPath:join(unfinished,'tags.sqlite')}),{code:'INCOMPLETE_RESTORE'});
  assert.deepEqual(await readdir(unfinished),['incomplete.sqlite']);
  const invalid=join(root,'not-a-folder');
  await writeFile(invalid,'reserved');
  await assert.rejects(startPortal({port,dbPath:join(invalid,'tags.sqlite')}));
  for(let i=0;i<2;i++){
    const server=await startPortal({port,dbPath});
    try{
      assert.equal((await fetch(server.url+'/api/health')).status,200);
      assert.equal((await (await fetch(server.url+'/api/tags')).json()).tags.length,130);
    }finally{await server.close();}
  }
});

test('Interrupted transfers keep diagnostics out of the operator console and leave the project intact', async t => {
  const { channel } = await import('node:diagnostics_channel');
  const { createConnection } = await import('node:net');
  const dir = await sandbox(t);
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  const log = [];
  const diagnostics = channel('edwall.3d.request');
  const record = event => log.push(event);
  const output = [];
  diagnostics.subscribe(record);
  t.mock.method(console, 'error', (...items) => { output.push(items.map(item => item.stack || item).join(' ')); });
  try {
    const projectList = async () => (await fetch(portal.url + '/api/projects')).json();
    const initial = await projectList();
    for (const path of ['/api/projects', '/api/audit/relink']) {
      const { host, port } = new URL(portal.url);
      const socket = createConnection({ host: '127.0.0.1', port: Number(port) });
      socket.resume();
      await once(socket, 'connect');
      const closed = once(socket, 'close');
      socket.end('POST ' + path + ' HTTP/1.1\r\nHost: ' + host +
        '\r\nContent-Type: application/json\r\nContent-Length: 150\r\n\r\n{"name":"Private sample');
      await closed;
      assert.deepEqual(await projectList(), initial);
    }
    assert.equal(output.length, 2);
    for (const line of output) {
      assert.match(line, /Check the project/);
      assert.match(line, /Проверьте проект/);
      assert.doesNotMatch(line, /ECONNRESET|Error:|node:|Private sample|\n\s+at |[A-Z]:\\/);
    }
    assert.deepEqual(log.map(event => event.code), ['ECONNRESET', 'ECONNRESET']);
    assert.deepEqual(log.map(event => event.stage), ['project','workspace']);
    assert.doesNotMatch(JSON.stringify(log), /Private sample|\.sqlite|127\.0\.0\.1/);
  } finally {
    diagnostics.unsubscribe(record);
    await portal.close();
  }
});
