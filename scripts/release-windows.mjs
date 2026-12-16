import '../server/env-compat.mjs';
import {root,notices,desktop,dependencies} from './notices.mjs';
import {readFileSync,readdirSync,writeFileSync,mkdirSync,lstatSync,mkdtempSync,existsSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {dirname,join,resolve,relative} from 'node:path';
import JSZip from 'jszip';
import { PUBLIC_VERSION as version, DESKTOP_EXE, PORTABLE_HTML, ARTIFACTS, ARTIFACT_BASENAME } from './release-identity.mjs';

if (execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim())
  throw Error('Package only a clean checkout');
if(process.platform!=='win32'||process.arch!=='x64'||Number(process.versions.node.split('.')[0])<24)throw Error('Use Node 24+ on Windows x64.');
const nodeLicense=process.env.NODE_DISTRIBUTION_LICENSE;
if(!nodeLicense||!readFileSync(nodeLicense,'utf8').includes('Node.js'))throw Error('Set NODE_DISTRIBUTION_LICENSE to the matching Node distribution LICENSE.');
const base=process.env.KLADIS_ARTIFACTS_DIR?resolve(process.env.KLADIS_ARTIFACTS_DIR):join(root,'release/artifacts');
mkdirSync(base,{recursive:true});
const destination=mkdtempSync(join(base,'Kladis-3D-'+version+'-'));
const name='Kladis-3D-'+version;
const read=path=>readFileSync(resolve(root,path));
const digest=b=>createHash('sha256').update(b).digest('hex');
const sums=[];
async function save(files,label) {
  const zip=new JSZip(), inventory={};
  for(const [path,data] of Object.entries(files).sort()){
    if(path.includes('..')||path.startsWith('/')||path.includes('\\')||path.includes(':'))throw Error(path);
    inventory[path]=digest(data);
    zip.file(path,data);
  }
  zip.file('SHA256.json',JSON.stringify(inventory,null,2));
  const data=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:5}});
  const output=name+'-'+label+'.zip';
  writeFileSync(join(destination,output),data,{flag:'wx'});
  sums.push(digest(data)+'  '+output);
}
function tree(files,path,target,skipNested=false,skipTests=false){
  for(const item of readdirSync(path,{withFileTypes:true})){
    if(skipNested && item.name==='node_modules')continue;
    if(skipTests && item.name==='test')continue;
    const p=join(path,item.name),out=target+'/'+item.name;
    if(item.isDirectory()) tree(files,p,out,skipNested,skipTests);
    else if(item.isFile())files[out]=readFileSync(p);
    else throw Error('No symlinks in release: '+p);
  }
}
const log=execFileSync(process.execPath,[join(root,'scripts/pack-portable.mjs'),'--stage-only','--json'],{cwd:root,encoding:'utf8'});
const { stageDir: stage } = JSON.parse(log.trim());
if(!stage||!relative(base,stage).startsWith('portable-'))throw Error('Invalid staging folder');
const portable={};
const manifest=JSON.parse(readFileSync(join(stage,'SHA256.json')));
const allowed=['LICENSE','START.md','THIRD-PARTY-NOTICES.txt','README.txt','Kladis3D.html',
  'Demo-Project/project.sqlite','Demo-Project/models/plant-room.ifc','Demo-Project/registry/registry.xlsx','Demo-Project/registry/register-en.xlsx','Demo-Project/registry/site-update.csv'];
if(Object.keys(manifest).length!==allowed.length)throw Error('Unexpected staged files');
for(const file of allowed){
  portable[file]=readFileSync(join(stage,file));
  if(digest(portable[file])!==manifest[file])throw Error('Bad digest for '+file);
}
const examples={
  'Examples/review.ifc':read('examples/review.ifc'),
  'Examples/review.csv':read('examples/review.csv'),
  'Examples/site-update.csv':read('examples/site-update.csv')
};
await save({...portable,...examples},'Portable');
const desktopReadme = `KLADIS — WINDOWS DESKTOP EDITION (LOCAL & OFFLINE)
===================================================

English
-------
1. Installed edition: run the Kladis-3D-<version>-Setup.exe from the release.
   It installs for the current user only (no administrator rights are required),
   adds a Start-menu shortcut and offers an optional desktop shortcut. At the end
   you can tick "Launch Kladis 3D". For the ZIP edition, verify SHA256SUMS.txt
   and extract the entire ZIP into a writable folder, then double-click Kladis3D.exe.
   (Unsigned beta: if Windows SmartScreen prompts, choose "More info -> Run anyway".)
2. Kladis 3D starts a local server on http://127.0.0.1:8775/ using the bundled Node.js runtime.
   English is the default language; switch to Russian (RU/EN) in the header or tray anytime — your choice is saved.
3. Follow START.md to inspect the demo pump station, import Demo-Project/registry/register-en.xlsx
   and Demo-Project/registry/site-update.csv, and try the exact-matching exercise in Examples/.
4. To stop the server cleanly, right-click the Kladis 3D tray icon and choose Exit.
5. The installed edition keeps projects, settings and backups in %LOCALAPPDATA%\\Kladis3D\\data.
   A newer Setup.exe replaces program files there without touching your data; uninstall keeps the data
   unless you explicitly confirm its deletion. Set KLADIS_DATA_DIR to use another folder.
   The ZIP edition keeps its data in the data folder next to Kladis3D.exe.
6. Multi-user servers (Windows RDS / Citrix / shared VDI): use Portable HTML (Kladis3D.html) only.

Русский
-------
1. Установленная версия: запустите Kladis-3D-<version>-Setup.exe из релиза.
   Она устанавливается только для текущего пользователя (права администратора не нужны),
   добавляет ярлык в меню «Пуск» и предлагает необязательный ярлык на рабочем столе.
   В конце можно отметить «Запустить Kladis 3D». Для ZIP-версии сверьте SHA256SUMS.txt,
   распакуйте архив целиком в доступную для записи папку и откройте Kladis3D.exe.
   (Неподписанная бета: при окне Windows SmartScreen выберите «Подробнее -> Выполнить в любом случае».)
2. Kladis 3D запускает локальный сервер на http://127.0.0.1:8775/ со встроенным Node.js.
   Основной язык — английский; переключить на русский (RU/EN) можно в шапке или трее — выбор сохраняется.
3. Откройте START.md для быстрого знакомства: демо насосной станции, импорт
   Demo-Project/registry/registry.xlsx и Demo-Project/registry/site-update.csv, а также
   проверка точного совпадения в Examples/.
4. Для корректной остановки сервера нажмите правой кнопкой на значок Kladis 3D в трее -> Выход.
5. Установленная версия хранит проекты, настройки и резервные копии в %LOCALAPPDATA%\\Kladis3D\\data.
   Новый Setup.exe заменяет файлы программы, не затрагивая эти данные; удаление сохраняет их,
   пока вы явно не подтвердите удаление. Каталог можно изменить переменной KLADIS_DATA_DIR.
   ZIP-версия хранит данные в папке data рядом с Kladis3D.exe.
6. На общих терминальных серверах (Windows RDS / Citrix / общий VDI) используйте только Portable HTML.
`;
const exePath='release/Kladis3D.exe';
const kit={'Kladis3D.exe':read(exePath),'runtime/node.exe':readFileSync(process.execPath),
  'runtime/LICENSE.txt':readFileSync(nodeLicense),'THIRD-PARTY-NOTICES.txt':notices(),
  'LICENSE':read('LICENSE'),'START.md':read('docs/QUICKSTART.md'),'README.txt':Buffer.from(desktopReadme,'utf8'),
  'Demo-Project/project.sqlite':portable['Demo-Project/project.sqlite'],
  'Demo-Project/models/plant-room.ifc':portable['Demo-Project/models/plant-room.ifc'],
  'Demo-Project/registry/registry.xlsx':read('test/fixtures/registry.xlsx'),
  'Demo-Project/registry/register-en.xlsx':read('examples/register-en.xlsx'),
  'Demo-Project/registry/site-update.csv':read('examples/site-update.csv')};
const tracked=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0');
for(const f of tracked.filter(f=>/^(?:server|core)\/.*\.(?:mjs|sql|json)$/.test(f))
 .concat(['package.json','src/nwd-content-hash.js','src/nwd-checked-ranges.js','scripts/copy-project.mjs','scripts/restore-project.mjs','scripts/migrate-data-dir.mjs','scripts/release-identity.mjs',
          'launcher/portal.ico','public/manifest.webmanifest','public/sw.js','public/icon-192.png','public/icon-512.png',
          'data/tags.csv','data/scan-properties.json','data/plant-room.ifc'])){
  if(!lstatSync(join(root,f)).isFile())throw Error(f);
  kit['Kladis 3D/'+f]=read(f);
}
if(!kit['Kladis 3D/server/server.mjs'])throw Error('Package from a clean Git checkout');
tree(kit,join(root,'dist'),'Kladis 3D/dist');
for(const path of dependencies(desktop))tree(kit,join(root,path),'Kladis 3D/'+path,true);
for(const pkgName of ['nwd-parser','rvm-parser']){
  tree(kit,join(root,'packages',pkgName),'Kladis 3D/node_modules/@kladis/'+pkgName,true,true);
}
await save({...kit,...examples},'Windows-x64');
// Stage exactly the same payload for Inno Setup, with Kladis3D.exe at the app root.
// The installed launcher resolves server/ below itself and keeps user data in
// %LOCALAPPDATA%\\Kladis3D\\data, outside this tree.
const installerStage=join(root,'.local','installer-stage');
rmSync(installerStage,{recursive:true,force:true});
mkdirSync(installerStage,{recursive:true});
for(const [path,data] of Object.entries({...kit,...examples}).sort()){
  const relativePath=path.startsWith('Kladis 3D/')?path.slice('Kladis 3D/'.length):path;
  if(!relativePath||relativePath.includes('..')||relativePath.startsWith('/')||relativePath.includes('\\')||relativePath.includes(':'))throw Error('Invalid installer path: '+path);
  const out=join(installerStage,...relativePath.split('/'));
  mkdirSync(dirname(out),{recursive:true});
  writeFileSync(out,data);
}
execFileSync(process.execPath,[join(root,'scripts/build-installer.mjs'),'--stage',installerStage,'--output',destination],{cwd:root,stdio:'inherit'});
sums.push(digest(readFileSync(join(destination,ARTIFACTS.setup)))+'  '+ARTIFACTS.setup);
writeFileSync(join(destination,'SHA256SUMS.txt'),sums.join('\n')+'\n');
console.log(destination);
