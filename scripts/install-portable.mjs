import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, constants, lstatSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const portableName = 'EDWall-3D.html';
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');

function inventory(stage) {
  const files = Object.create(null);
  for (const name of readdirSync(stage, {recursive:true}).sort()) {
    const path = join(stage,name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) continue;
    if (!stat.isFile()) throw new Error('Недопустимый файл в поставке');
    if (name !== 'SHA256.json') files[name.replaceAll('\\','/')] = hash(path);
  }
  return files;
}

export function sealPortable(stage, builtHtml) {
  const files = inventory(stage);
  if (files[portableName] !== hash(builtHtml) || !files['Demo-Project/project.sqlite'] || !files['README.txt'])
    throw new Error('Неполная поставка Portable');
  writeFileSync(join(stage,'SHA256.json'), JSON.stringify(files,null,2), {flag:'wx'});
}

export function installPortable(stage, target, previousRoot) {
  const files=JSON.parse(readFileSync(join(stage,'SHA256.json'),'utf8'));
  const candidate=join(stage,portableName);
  if (!files[portableName] || !files['Demo-Project/project.sqlite'] || !files['README.txt'])
    throw new Error('Нет манифеста поставки');
  const actual = inventory(stage);
  if (Object.keys(actual).length !== Object.keys(files).length) throw new Error('Изменился состав поставки');
  for (const [name,digest] of Object.entries(files)) {
    const file = join(stage,name);
    if (relative(stage,file).startsWith('..') || actual[name]!==digest) throw new Error('Не совпадает SHA-256: '+name);
  }
  mkdirSync(dirname(target),{recursive:true});
  if (!existsSync(target)) {
    // First installation gets the complete demonstration kit.
    const temporary = target+'.new-'+randomUUID();
    cpSync(stage,temporary,{recursive:true,force:false,errorOnExist:true,
      filter: file=>file!==join(stage,'SHA256.json')});
    if (hash(join(temporary,portableName))!==files[portableName]) throw new Error('Ошибка установки');
    renameSync(temporary,target);
    return;
  }
  const live=join(target,portableName);
  if (!lstatSync(target).isDirectory()) throw new Error('Неверная папка поставки');
  if (existsSync(live)) {
    if (!lstatSync(live).isFile()) throw new Error('Неверный файл запуска');
    const old=hash(live);
    if (old===files[portableName]) return;
    mkdirSync(previousRoot,{recursive:true});
    const backup=join(previousRoot,old+'.html');
    if (!existsSync(backup)) copyFileSync(live,backup,constants.COPYFILE_EXCL);
    if (hash(backup)!==old) throw new Error('Ошибка проверки предыдущего HTML');
  }
  // Keep user data and companion files in the existing release intact.
  const pending=join(target,'.portable-'+randomUUID()+'.tmp');
  copyFileSync(candidate,pending,constants.COPYFILE_EXCL);
  if (hash(pending)!==files[portableName]) throw new Error('Ошибка проверки нового HTML');
  renameSync(pending,live);
}
