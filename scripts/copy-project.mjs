// Copy a Desktop project without constructing an in-memory archive.
import { DatabaseSync, backup } from 'node:sqlite';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { registeredFiles, stageDesktopProject } from './restore-project.mjs';

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function checkedFile(root, name) {
  const file = join(root, name);
  const stat = await lstat(file);
  if (!stat.isFile() || await realpath(file) !== file)
    throw new Error('Expected a regular project file: '+name);
  return stat;
}

export async function copyProject(source, destination, progress = () => {}) {
  const root = await realpath(source);
  return stageDesktopProject(resolve(destination), target => copyInto(root,target,progress));
}

async function copyInto(root,target,progress) {
  const original = join(root,'tags.sqlite');
  const initial = await checkedFile(root,'tags.sqlite');
  const db = new DatabaseSync(original,{ readOnly:true });
  try {
    const version = () => db.prepare('PRAGMA data_version').get().data_version;
    const start = version();
    const temp = join(target,'incomplete.sqlite');
    await backup(db, temp);
    const files = registeredFiles(temp);
    const inventory = [];
    const seen = new Set();
    let metadata;
    try {
      await checkedFile(root,'project.json');
      const { name, requiresRolePolicy } = JSON.parse(await readFile(join(root,'project.json'),'utf8'));
      if (typeof name !== 'string' || !name.trim()) throw new Error('Missing project name.');
      metadata = JSON.stringify({name,...(requiresRolePolicy ? {requiresRolePolicy:true} : {})});
      if (requiresRolePolicy) {
        try { await checkedFile(root,'plant-room.ifc'); files.set('plant-room.ifc',0); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      files.set('plant-room.ifc',0);
    }
    for (const dir of ['custom-models','attachments','document-blobs']) await mkdir(join(target,dir));
    for (const [name,size] of files) {
      if (!/^(plant-room\.ifc|document-blobs\/[a-f0-9]{64}|(?:custom-models|attachments)\/[^\\/:*\0?"<>|]+)$/.test(name) ||
          /[. ]$/.test(name) || seen.has(name.toLowerCase())) throw new Error('Invalid file name in database.');
      seen.add(name.toLowerCase());
      const input = join(root,name), output = join(target,name);
      const before = await checkedFile(root,name);
      if (size && before.size !== size) throw new Error('Unexpected file size: '+name);
      const hash = createHash('sha256');
      const stream = createReadStream(input);
      stream.on('data',chunk=>hash.update(chunk));
      await pipeline(stream,createWriteStream(output,{flag:'wx'}));
      const after = await checkedFile(root,name);
      const sha256 = hash.digest('hex');
      if (before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.size !== after.size ||
          await digest(output) !== sha256) throw new Error('File verification failed: '+name);
      inventory.push({name, size:before.size, sha256});
      await progress(name);
    }
    if (metadata) {
      const file = join(target,'incomplete.json');
      await writeFile(file,metadata,{flag:'wx'});
      if (await readFile(file,'utf8') !== metadata) throw new Error('Failed to write project metadata.');
      inventory.push({name:'project.json',size:Buffer.byteLength(metadata),sha256:await digest(file)});
    }
    inventory.push({name:'tags.sqlite',size:(await lstat(temp)).size,sha256:await digest(temp)});
    if (version() !== start || initial.ino !== (await checkedFile(root,'tags.sqlite')).ino)
      throw new Error('Project changed during copy. Retry into a new folder.');
    await writeFile(join(target,'SHA256.json'),JSON.stringify(inventory,null,2),{flag:'wx'});
    await rename(temp,join(target,'tags.sqlite'));
    if (metadata) await rename(join(target,'incomplete.json'),join(target,'project.json'));
    return inventory;
  } finally {
    db.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , source, destination] = process.argv;
  if (!source || !destination) {
    console.error('Specify the source and a new project folder. Укажите исходную и новую папки проекта.');
    process.exitCode = 1;
  } else {
    try {
      const inventory = await copyProject(source,destination);
      console.log('Project files copied / Скопировано файлов проекта',inventory.length);
    } catch (error) {
      console.error(error.code === 'EEXIST'
        ? 'Choose a new folder. Выберите новую папку проекта.'
        : 'Copy failed. Check the project files, free space and permissions. Не удалось скопировать проект. Проверьте файлы проекта, свободное место и права доступа.');
      process.exitCode = 1;
    }
  }
}
