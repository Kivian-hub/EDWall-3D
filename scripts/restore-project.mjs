import { DatabaseSync } from 'node:sqlite';
import { lstat, mkdir, mkdtemp, readFile, writeFile, statfs, rename, rm, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readArchive } from '../server/project-backup.mjs';
import { contentSha256 } from '../src/nwd-content-hash.js';
import { collaborationRolePolicyIssue } from '../server/collaboration.mjs';

export async function restoreDesktop(bytes, destination, progress = () => {}) {
  const { manifest, entries } = await readArchive(bytes, false);
  const folder = resolve(destination);
  const free = await statfs(dirname(folder), { bigint:true });
  const size = manifest.files.reduce((sum,f)=>sum + BigInt(f.size),0n);
  if (free.bavail * free.bsize < size) throw new Error('Insufficient disk space to restore.');
  // Prior Desktop backups included an access file. Validate the old format but
  // never extract its credentials. The administrator supplies access separately.
  const legacy = entries.get('role-policy.json');
  if (legacy) {
    let policy;
    try { policy = JSON.parse(Buffer.from(legacy.data).toString('utf8')); }
    catch { throw new Error('Invalid role-policy.json in backup archive.'); }
    if (collaborationRolePolicyIssue(policy)) throw new Error('Invalid role-policy.json in backup archive.');
  }
  const metadata = entries.get('project.json');
  const project = metadata ? JSON.parse(Buffer.from(metadata.data).toString('utf8')) : null;
  if (metadata && (typeof project?.name !== 'string' || !project.name.trim())) throw new Error('Project name is missing.');
  if (manifest.requiresRolePolicy && project?.requiresRolePolicy !== true)
    throw new Error('Incomplete project archive. Access requirements are missing.');
  return stageDesktopProject(folder, async stage => {
    const temporary = join(stage,'incomplete.sqlite');
    async function save(path, target) {
      const { data } = entries.get(path);
      await writeFile(target,data,{flag:'wx'});
      const digest = await contentSha256(await readFile(target));
      if (digest !== manifest.files.find(f=>f.path===path).sha256)
        throw new Error('Checksum verification failed for ' + path);
      await progress(path);
    }
    await save('tags.sqlite',temporary);
    const files = registeredFiles(temporary);
    if (!metadata || entries.has('plant-room.ifc')) files.set('plant-room.ifc',0);
    if (metadata) files.set('project.json',0);
    for (const [path,size] of files) {
      const item = entries.get(path);
      if (!item || (size && size !== item.data.length)) throw new Error('Incomplete project archive. Check '+path);
    }
    if (entries.size !== files.size+1+(legacy?1:0)) throw new Error('Archive contains unregistered files.');
    for (const dir of ['custom-models','attachments','document-blobs']) await mkdir(join(stage,dir));
    for (const path of files.keys()) {
      if (path !== 'project.json') await save(path,join(stage,path));
    }
    if (legacy) {
      const name = project?.name || manifest.projectName || 'Restored project';
      await writeFile(join(stage,'project.json'),JSON.stringify({name,requiresRolePolicy:true}),{flag:'wx'});
      await progress('project.json');
    } else if (metadata) await save('project.json',join(stage,'project.json'));
    for (const suffix of ['-wal','-shm']) {
      await unlink(temporary+suffix).catch(error=>{if(error.code!=='ENOENT') throw error;});
    }
    await rename(temporary,join(stage,'tags.sqlite'));
    return folder;
  });
}

// Copy and restore use identical publication rules. A failed attempt can be retried
// without clearing or overwriting an existing project.
export async function stageDesktopProject(folder, build) {
  async function requireUnusedTarget() {
    try { await lstat(folder); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    throw Object.assign(new Error('Choose a new folder for the restored project.'),{code:'EEXIST'});
  }
  await requireUnusedTarget();
  // Build on the same volume. The project picker ignores these private, dot-prefixed
  // directories. Never expose a partial database or overwrite an existing project.
  const stage = await mkdtemp(join(dirname(folder),'.restore-'));
  try {
    const result = await build(stage);
    await requireUnusedTarget();
    await rename(stage,folder);
    return result;
  } catch (error) {
    await rm(stage,{recursive:true,force:true,maxRetries:3});
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , archive, target] = process.argv;
  if (!archive || !target) {
    console.error('Specify a backup ZIP and a new project folder. Укажите архив ZIP и новую папку проекта.');
    process.exitCode = 1;
  } else {
    try {
      await restoreDesktop(await readFile(archive),target);
      console.log('Project restored. Проект восстановлен.');
      console.log('For a protected project, connect trusted access settings before starting the server.');
      console.log('Для защищённого проекта подключите настройки доступа перед запуском сервера.');
    } catch (error) {
      console.error(error.code === 'EEXIST'
        ? 'Choose a new folder. Выберите новую папку проекта.'
        : 'Recovery failed. Check the backup, available space and folder permissions. Не удалось восстановить проект. Проверьте архив, свободное место и доступ к папке.');
      process.exitCode = 1;
    }
  }
}

export function registeredFiles(path) {
  const db = new DatabaseSync(path,{readOnly:true});
  const files = new Map();
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Database failed integrity check.');
    for (const row of db.prepare('SELECT filename,size_bytes,att_filename,att_size_bytes FROM custom_models').all()) {
      files.set('custom-models/'+row.filename,row.size_bytes);
      if (row.att_filename) files.set('custom-models/'+row.att_filename,row.att_size_bytes);
    }
    for (const row of db.prepare('SELECT filename,size_bytes FROM attachments').all())
      files.set('attachments/'+row.filename,row.size_bytes);
    if (db.prepare("SELECT 1 AS found FROM sqlite_master WHERE type='table' AND name='project_documents'").get())
      for (const row of db.prepare('SELECT DISTINCT checksum FROM project_documents').all())
        if (/^[0-9a-f]{64}$/.test(row.checksum)) files.set('document-blobs/'+row.checksum,0);
  } finally { db.close(); }
  return files;
}
