import '../server/env-compat.mjs';
import { runtimeManifest } from './runtime-manifest.mjs';
import { runtimeDependency } from './windows-dependencies.mjs';
import {root,notices,desktop,dependencies,pdfAssets} from './notices.mjs';
import {readFileSync,readdirSync,writeFileSync,mkdirSync,lstatSync,mkdtempSync,existsSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {dirname,join,resolve,relative} from 'node:path';
import JSZip from 'jszip';
import { buildViewerExample } from './viewer-example.mjs';
import { DISPLAY_NAME, DESKTOP_EXE, PORTABLE_HTML, ARTIFACTS, ARTIFACT_BASENAME } from './release-identity.mjs';

if (execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim())
  throw Error('Package only a clean checkout');
if(process.platform!=='win32'||process.arch!=='x64'||Number(process.versions.node.split('.')[0])<24)throw Error('Use Node 24+ on Windows x64.');
const nodeLicense=process.env.NODE_DISTRIBUTION_LICENSE;
if(!nodeLicense||!readFileSync(nodeLicense,'utf8').includes('Node.js'))throw Error('Set NODE_DISTRIBUTION_LICENSE to the matching Node distribution LICENSE.');
const base=process.env.TECTUM_ARTIFACTS_DIR?resolve(process.env.TECTUM_ARTIFACTS_DIR):join(root,'release/artifacts');
mkdirSync(base,{recursive:true});
const destination=mkdtempSync(join(base,ARTIFACT_BASENAME+'-'));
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
  const output=ARTIFACT_BASENAME+'-'+label+'.zip';
  writeFileSync(join(destination,output),data,{flag:'wx'});
  sums.push(digest(data)+'  '+output);
}
function tree(files,path,target,skipNested=false,skipTests=false){
  for(const item of readdirSync(path,{withFileTypes:true})){
    if(skipNested && item.name==='node_modules')continue;
    if(skipTests && item.name==='test')continue;
    const p=join(path,item.name),out=target+'/'+item.name;
    if(item.isDirectory()) tree(files,p,out,skipNested,skipTests);
    else if(item.isFile()){
      const data=readFileSync(p);
      const payload=out.startsWith('EDWall-3D/node_modules/') ? runtimeDependency(out.slice('EDWall-3D/'.length),data) : data;
      if(payload)files[out]=payload;
    }
    else throw Error('No symlinks in release: '+p);
  }
}
const log=execFileSync(process.execPath,[join(root,'scripts/pack-portable.mjs'),'--stage-only','--json'],{cwd:root,encoding:'utf8'});
const { stageDir: stage } = JSON.parse(log.trim());
if(!stage||!relative(base,stage).startsWith('portable-'))throw Error('Invalid staging folder');
const portable={};
const manifest=JSON.parse(readFileSync(join(stage,'SHA256.json')));
const practiceFiles = ['valve.nwd', 'unit-02.rvm', 'unit-02.att', 'review.ifc', 'review.csv', 'site-update.csv']
  .map(name => 'Examples/' + name);
const allowed=[...practiceFiles,'LICENSE','START.md','THIRD-PARTY-NOTICES.txt','README.txt',PORTABLE_HTML,
  'Demo-Project/documents/pump-station-valve-passport.pdf',
  'Demo-Project/project.sqlite','Demo-Project/models/plant-room.ifc','Demo-Project/registry/registry.xlsx','Demo-Project/registry/register-en.xlsx','Demo-Project/registry/site-update.csv'];
if(Object.keys(manifest).length!==allowed.length)throw Error('Unexpected staged files');
for(const file of allowed){
  portable[file]=readFileSync(join(stage,file));
  if(digest(portable[file])!==manifest[file])throw Error('Bad digest for '+file);
}
const examples = Object.fromEntries(practiceFiles.map(name => [name, portable[name]]));
await save(portable,'Portable');
const desktopReadme = `EDWall-3D — WINDOWS DESKTOP EDITION (LOCAL & OFFLINE)
===================================================

English
-------
1. Installed edition: run the ${ARTIFACTS.setup} from the release.
   It installs for the current user by default (no administrator rights are required),
   adds a Start-menu shortcut and offers an optional desktop shortcut. At the end
   you can tick "Launch ${DISPLAY_NAME}". For the ZIP edition, verify SHA256SUMS.txt
   and extract the entire ZIP into a writable folder, then double-click EDWall-3D.exe.
   This installer has no Authenticode signature.
2. ${DISPLAY_NAME} starts a local server on http://127.0.0.1:8775/ using the bundled Node.js runtime.
   English is the default language; switch to Russian (RU/EN) in the header or tray anytime — your choice is saved.
3. Follow START.md for the demo walkthrough. The model, prepared database, Excel, CSV and valve
   passport are under Demo-Project/. An exact-matching exercise is available under Examples/.
4. To stop the server cleanly, right-click the ${DISPLAY_NAME} tray icon and choose Exit.
5. The installed edition keeps projects, settings and backups in %LOCALAPPDATA%\\Tectum3D\\data.
   Back up the entire folder before upgrading. Uninstall keeps data
   unless you explicitly confirm its deletion. Set TECTUM_DATA_DIR to use another folder.
   The ZIP edition keeps its data in the data folder next to EDWall-3D.exe.
6. Multi-user servers (Windows RDS / Citrix / shared VDI): use Portable HTML (EDWall-3D.html) only.

Русский
-------
1. Установленная версия: запустите ${ARTIFACTS.setup} из релиза.
   По умолчанию она устанавливается для текущего пользователя (права администратора не нужны),
   добавляет ярлык в меню «Пуск» и предлагает необязательный ярлык на рабочем столе.
   В конце можно отметить «Запустить ${DISPLAY_NAME}». Для ZIP-версии сверьте SHA256SUMS.txt,
   распакуйте архив целиком в доступную для записи папку и откройте EDWall-3D.exe.
   Установщик без подписи Authenticode.
2. ${DISPLAY_NAME} запускает локальный сервер на http://127.0.0.1:8775/ со встроенным Node.js.
   Основной язык — английский; переключить на русский (RU/EN) можно в шапке или трее — выбор сохраняется.
3. Откройте START.md для знакомства с демо. Модель, готовая база, Excel, CSV и паспорт
   клапана находятся в Demo-Project/. В Examples/ есть пример для проверки точного совпадения.
4. Для корректной остановки сервера нажмите правой кнопкой на значок ${DISPLAY_NAME} в трее -> Выход.
5. Установленная версия хранит проекты, настройки и резервные копии в %LOCALAPPDATA%\\Tectum3D\\data.
   Сохраните всю папку до обновления. При удалении программы данные сохраняются,
   пока вы явно не подтвердите удаление. Каталог можно изменить переменной TECTUM_DATA_DIR.
   ZIP-версия хранит данные в папке data рядом с EDWall-3D.exe.
6. На общих терминальных серверах (Windows RDS / Citrix / общий VDI) используйте только Portable HTML.
`;
const exePath=join('release',DESKTOP_EXE);
const kit={[DESKTOP_EXE]:read(exePath),'runtime/node.exe':readFileSync(process.execPath),
  'runtime/LICENSE.txt':readFileSync(nodeLicense),'THIRD-PARTY-NOTICES.txt':notices(),
  'LICENSE':read('LICENSE'),'START.md':read('docs/WINDOWS-START.md'),
  'images/windows-search-en.png':read('docs/images/windows-search-en.png'),
  'images/windows-search-ru.png':read('docs/images/windows-search-ru.png'),'README.txt':Buffer.from(desktopReadme,'utf8'),
  'Demo-Project/documents/pump-station-valve-passport.pdf':portable['Demo-Project/documents/pump-station-valve-passport.pdf'],
  'Demo-Project/project.sqlite':portable['Demo-Project/project.sqlite'],
  'Demo-Project/models/plant-room.ifc':portable['Demo-Project/models/plant-room.ifc'],
  'Demo-Project/registry/registry.xlsx':read('test/fixtures/registry.xlsx'),
  'Demo-Project/registry/register-en.xlsx':read('examples/register-en.xlsx'),
  'Demo-Project/registry/site-update.csv':read('examples/site-update.csv')};
const tracked=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0');
for(const f of tracked.filter(f=>/^(?:server|core)\/.*\.(?:mjs|sql|json)$/.test(f))
 .concat(['package.json','src/audit-scope.js','src/navisworks-conversion-hint.js','src/text-i18n.js','src/locale-core.js','src/locales/packed.js',
          'src/nwd-content-hash.js','src/nwd-checked-ranges.js','scripts/copy-project.mjs','scripts/restore-project.mjs','scripts/migrate-data-dir.mjs','docs/UPGRADING.md','scripts/release-identity.mjs',
          'docs/MODEL-REVIEW.md','scripts/accept-model-return.mjs','scripts/export-model-facts.mjs','scripts/inspect-model-revisions.mjs',
          'launcher/portal.ico','public/manifest.webmanifest','public/sw.js','public/icon-192.png','public/icon-512.png',
          'data/tags.csv','data/scan-properties.json','data/plant-room.ifc'])){
  if(!lstatSync(join(root,f)).isFile())throw Error(f);
  kit['EDWall-3D/'+f]=f === 'package.json' ? Buffer.from(runtimeManifest) : read(f);
}
if(!kit['EDWall-3D/server/server.mjs'])throw Error('Package from a clean Git checkout');
tree(kit,join(root,'dist'),'EDWall-3D/dist');
for(const path of dependencies(desktop))tree(kit,join(root,path),'EDWall-3D/'+path,true);
for(const asset of pdfAssets){
  const f='node_modules/pdfjs-dist/'+asset;
  if(!lstatSync(join(root,f)).isFile())throw Error(f);
  const payload=runtimeDependency(f,read(f));
  if(!payload)throw Error(f);
  kit['EDWall-3D/'+f]=payload;
}
for(const pkgName of ['nwd-parser','rvm-parser']){
  tree(kit,join(root,'packages',pkgName),'EDWall-3D/node_modules/@edwall-3d/'+pkgName,true,true);
}
await save({...kit,...examples},'Windows-x64');
const viewer={
  'Demo.html':await buildViewerExample(join(stage, PORTABLE_HTML)),
  'LICENSE':read('LICENSE'),
  'START.md':read('docs/VIEWER-QUICKSTART.md'),
  'images/dashboard-viewer-en.png':read('docs/images/dashboard-viewer-en.png'),
  'images/dashboard-viewer-ru.png':read('docs/images/dashboard-viewer-ru.png'),
  'SNAPSHOT-CONTRACT.md':read('docs/SNAPSHOT-CONTRACT.md'),
  'SNAPSHOT-REPORT.md':read('docs/SNAPSHOT-REPORT.md'),
  'THIRD-PARTY-NOTICES.txt':notices(),
  'report-model.html':read('dist-report/report-model.html'),
};
tree(viewer,join(root,'dist-report','assets'),'assets');
tree(viewer,join(root,'dist-report','full'),'full');
await save(viewer,'Dashboard-Viewer');
// Stage exactly the same payload for Inno Setup, with EDWall-3D.exe at the app root.
// The installed launcher resolves server/ below itself and keeps user data in
// %LOCALAPPDATA%\\Tectum3D\\data, outside this tree.
const installerStage=join(root,'.local','installer-stage');
rmSync(installerStage,{recursive:true,force:true});
mkdirSync(installerStage,{recursive:true});
for(const [path,data] of Object.entries({...kit,...examples}).sort()){
  const relativePath=path.startsWith('EDWall-3D/')?path.slice('EDWall-3D/'.length):path;
  if(!relativePath||relativePath.includes('..')||relativePath.startsWith('/')||relativePath.includes('\\')||relativePath.includes(':'))throw Error('Invalid installer path: '+path);
  const out=join(installerStage,...relativePath.split('/'));
  mkdirSync(dirname(out),{recursive:true});
  writeFileSync(out,data);
}
// Resolve the real worker import graph before compiling the installer.
execFileSync(join(installerStage,'runtime/node.exe'),['core/ifc/ifc-preprocess-worker.mjs'],
  {cwd:installerStage,stdio:'inherit',windowsHide:true,timeout:30000});
execFileSync(process.execPath,[join(root,'scripts/build-installer.mjs'),'--stage',installerStage,'--output',destination],{cwd:root,stdio:'inherit'});
sums.push(digest(readFileSync(join(destination,ARTIFACTS.setup)))+'  '+ARTIFACTS.setup);
writeFileSync(join(destination,'SHA256SUMS.txt'),sums.join('\n')+'\n');
console.log(destination);
