import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile, statfs, rename, unlink } from 'node:fs/promises';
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
  // Exclusive creation also protects an existing empty project or symlink.
  await mkdir(folder);
  const temporary = join(folder,'incomplete.sqlite');
  async function save(path, target) {
    const { data } = entries.get(path);
    await writeFile(target,data,{flag:'wx'});
    const digest = await contentSha256(await readFile(target));
    if (digest !== manifest.files.find(f=>f.path===path).sha256)
      throw new Error('Checksum verification failed for ' + path);
    progress(path);
  }
  await save('tags.sqlite',temporary);
  const files = registeredFiles(temporary);
  const metadata = entries.has('project.json') ? 'project.json' : 'plant-room.ifc';
  files.set(metadata,0);
  for (const [path,size] of files) {
    const item = entries.get(path);
    if (!item || (size && size !== item.data.length)) throw new Error('Incomplete project archive. Check '+path);
  }
  const hasRolePolicy = entries.has('role-policy.json');
  if (hasRolePolicy) {
    let policy;
    try { policy = JSON.parse(Buffer.from(entries.get('role-policy.json').data).toString('utf8')); }
    catch { throw new Error('Invalid role-policy.json in backup archive.'); }
    const issue = collaborationRolePolicyIssue(policy);
    if (issue) throw new Error('Invalid role-policy.json in backup archive: ' + issue);
  }
  if (entries.size !== files.size+1+(hasRolePolicy?1:0)) throw new Error('Archive contains unregistered files.');
  for (const dir of ['custom-models','attachments','document-blobs']) await mkdir(join(folder,dir));
  for (const path of files.keys()) await save(path,join(folder,path));
  if (hasRolePolicy) await save('role-policy.json',join(folder,'role-policy.json'));
  for (const suffix of ['-wal','-shm']) await unlink(temporary+suffix).catch(()=>{});
  await rename(temporary,join(folder,'tags.sqlite'));
  return folder;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , archive, target] = process.argv;
  if (!archive || !target) throw new Error('Specify backup ZIP and target project folder.');
  console.log('Verifying archive…');
  const folder = await restoreDesktop(await readFile(archive),target,path=>console.log('Verified',path));
  console.log('Project restored:', folder);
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
