import '../server/env-compat.mjs';
import { gzipSync } from 'node:zlib';
import { stageConverter } from './stage-converter.mjs';
import { notices } from './notices.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPortable, sealPortable } from './install-portable.mjs';
import { buildDemoProject } from './demo-project.mjs';
import { nwdWithProperties } from '../test/nwd-properties-fixture.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const jsonOutput = process.argv.includes('--json');
const stageOnly = process.argv.includes('--stage-only');
const log = (...args) => (jsonOutput ? console.error : console.log)(...args);
const installed = join(root, 'release', 'EDWall-3D-Portable');
const versions = process.env.TECTUM_ARTIFACTS_DIR ? resolve(process.env.TECTUM_ARTIFACTS_DIR) : join(root, 'release', 'artifacts');
const backupRoot = process.env.TECTUM_BACKUPS_DIR ? resolve(process.env.TECTUM_BACKUPS_DIR) : join(root, '.local', 'backups', 'portable');
mkdirSync(versions, { recursive: true });
const releaseDir = mkdtempSync(join(versions, 'portable-' + new Date().toISOString().replace(/[:.]/g, '-') + '-'));
const demoDir = join(releaseDir, 'Demo-Project');

log('1. Building single-file HTML (Vite portable)...');
execFileSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'vite.portable.config.js'], {
  cwd: root,
  stdio: jsonOutput ? 'pipe' : 'inherit'
});

const builtHtml = join(root, 'dist-portable', 'index.html');
if (!existsSync(builtHtml)) throw new Error('Missing dist-portable/index.html');

mkdirSync(join(demoDir, 'models'), { recursive: true });
mkdirSync(join(demoDir, 'registry'), { recursive: true });
mkdirSync(join(demoDir, 'documents'), { recursive: true });

const targetHtml = join(releaseDir, 'EDWall-3D.html');
copyFileSync(builtHtml, targetHtml);
writeFileSync(join(releaseDir,'THIRD-PARTY-NOTICES.txt'),notices());
copyFileSync(join(root,'LICENSE'),join(releaseDir,'LICENSE'));

log('2. Preparing demo project (project.sqlite + IFC + Excel + PDF)...');
const { database, passport } = await buildDemoProject(root);
writeFileSync(join(demoDir, 'project.sqlite'), database);
writeFileSync(join(demoDir, 'documents', passport.name), passport.bytes);

const demoIfc = join(root, 'data', 'plant-room.ifc');
if (existsSync(demoIfc)) {
  copyFileSync(demoIfc, join(demoDir, 'models', 'plant-room.ifc'));
}
const demoExcel = join(root, 'test', 'fixtures', 'registry.xlsx');
if (existsSync(demoExcel)) {
  copyFileSync(demoExcel, join(demoDir, 'registry', 'registry.xlsx'));
}
const demoExcelEn = join(root, 'examples', 'register-en.xlsx');
if (existsSync(demoExcelEn)) {
  copyFileSync(demoExcelEn, join(demoDir, 'registry', 'register-en.xlsx'));
}
const demoSiteUpdate = join(root, 'examples', 'site-update.csv');
if (existsSync(demoSiteUpdate)) {
  copyFileSync(demoSiteUpdate, join(demoDir, 'registry', 'site-update.csv'));
}

// Embed the small demo project in the single Portable HTML so its Demo button
// works from file:// without fetch, a folder picker or a local server.
const embeddedDemo = { name: 'Demo · Pump station', databaseGzip: gzipSync(database, { level: 9 }).toString('base64'), models: [], registry: [] };
if (existsSync(demoIfc)) embeddedDemo.models.push({ filename: 'plant-room.ifc', mime: 'application/octet-stream', base64: readFileSync(demoIfc).toString('base64') });
for (const [filename, path] of [['registry.xlsx', demoExcel], ['register-en.xlsx', demoExcelEn], ['site-update.csv', demoSiteUpdate]]) {
  if (existsSync(path)) embeddedDemo.registry.push({ filename, mime: 'application/octet-stream', base64: readFileSync(path).toString('base64') });
}
const portableHtml = readFileSync(targetHtml, 'utf8');
if (!portableHtml.includes('</body>')) throw new Error('Portable HTML has no closing body tag for embedded demo.');
writeFileSync(targetHtml, portableHtml.replace('</body>',
  '<script id="tectum-portable-demo" type="application/json">' + JSON.stringify(embeddedDemo).replaceAll('<', '\\u003c') + '</script></body>'));

log('3. Navisworks converter (NWD/NWC -> IFC)...');
const nwcioDir = join(root, 'runtime', 'nwcio');
const converterDir = join(releaseDir, 'NWD-Converter');
const withConverter = process.argv.includes('--with-converter');
if (withConverter) stageConverter(nwcioDir, converterDir);

const readmeText = `EDWall-3D — PORTABLE EDITION (OFFLINE BROWSER ONLY)
=================================================

English
-------
Use Microsoft Edge or Google Chrome. No installation, administrator rights or internet connection are required.

1. Extract the entire ZIP into a writable folder and open "EDWall-3D.html".
2. Choose "Demo" to explore the pump station. If asked for a folder, choose "Demo-Project".
3. To use your own files, select "Choose project folder" or "New empty project".
4. Follow START.md to compare Excel and CSV and explore the sample models.

Open Documents and apply your Standard rules before adding PDFs. PDF tag check uses offline OCR for pages without text. Review the highlights against the drawing, especially letters that resemble digits. Audit can capture missed labels, record decisions and export PDF and Excel reports. Only accepted matches from checked reviews are eligible for Handover. Check saved PDFs to apply new rules to earlier revisions. Choose Save report for Audit and open the report in Audit to record comments and proposed corrections. Findings do not create equipment tags.

Document links shows the source page, revision and decision history for each tag. Confirm or reject a finding, or link a document to several tags, one per line. Save the register to exchange it with the same project in Audit, Handover or Hub. The register and the PDF report include excerpts and comments, without the original files. Share them only with authorized recipients.

If you work in browser memory, click "Download backup" before closing the tab.
To continue, choose "Open project.sqlite or ZIP backup…". A database file alone does not include models or attachments.
If you want to stop opening a model, choose "Stop opening layer". The file stays in the model list.
${withConverter ? 'If an NWD or NWC file does not open, see NWD-Converter/README.txt. The optional converter requires Windows and .NET Runtime 8.' : 'Some NWD and NWC models need conversion. This edition has no converter. Export IFC from Navisworks.'}
If a model cannot open, choose Review support details. Check the text, then choose Save text or Cancel. Nothing is sent.

Русский
-------
Для работы достаточно Microsoft Edge или Google Chrome. Установка, права администратора и интернет не требуются.

1. Распакуйте архив целиком в доступную для записи папку и откройте «EDWall-3D.html».
2. Нажмите «RU», затем «Демо», чтобы посмотреть насосную станцию. Если браузер запросит папку, укажите «Demo-Project».
3. Для своих файлов нажмите «Выбрать папку проекта» или «Новый пустой проект».
4. В START.md описаны примеры загрузки моделей и сравнения данных Excel и CSV.

Примените правила Standard и добавьте PDF в раздел «Документы». На страницах без текста применяется локальное распознавание. В окне «Теги в PDF» сверьте подсветку с оригиналом, особенно похожие буквы и цифры. В Audit можно обвести пропуски, принять решения и скачать PDF и Excel. В Handover передают только подтверждённые совпадения после проверки. После изменения правил нажмите «Проверить сохранённые PDF». Выберите «Сохранить отчёт для Audit» и откройте его в Audit, чтобы записать замечания и предложить исправления. Найденные обозначения не добавляются в реестр оборудования автоматически.

В окне «Связи с документами» видны страница источника, редакция и история решений по каждому тегу. Подтвердите или отклоните находку. Для связи документа с несколькими тегами укажите их по одному в строке. Сохраните реестр для передачи в тот же проект в Audit, Handover или Hub. Реестр и отчёт содержат фрагменты текста и комментарии без исходных файлов. Передавайте их только тем, кому разрешён доступ.

Если проект открыт в памяти браузера, перед закрытием вкладки нажмите «Скачать копию».
Для продолжения работы нажмите «Открыть файл project.sqlite или копию ZIP…». В отдельном файле базы нет моделей и вложений.
Чтобы остановить загрузку модели, нажмите «Прервать открытие слоя». Файл останется в списке моделей.
${withConverter ? 'Если файл NWD или NWC не открывается, см. NWD-Converter/README.txt. Для конвертера нужны Windows и .NET Runtime 8.' : 'Некоторые модели NWD и NWC требуют преобразования. В этой версии нет конвертера. Экспортируйте IFC из Navisworks.'}
Если модель не открывается, нажмите «Сведения для поддержки». Проверьте текст и выберите «Сохранить текст» или «Отмена». Отправки нет.

Что хранится в папке проекта
- project.sqlite — база тегов, атрибутов, наборов, видов, цветов и правил связывания
- models — модели IFC, RVM, NWD и NWC и файлы атрибутов ATT
- registry — таблицы Excel и CSV с реестром оборудования
- attachments — паспорта, фотографии и другие вложения
- cache — временные файлы для ускорения работы с моделью. При необходимости программа создаст их заново.

Как подключить корпоративную базу MS SQL без установки ПО:
1. Откройте Microsoft Excel → Данные → Получить данные → Из базы данных → Из SQL Server.
2. Задайте нужный SQL-запрос (SELECT) и загрузите таблицу на лист.
3. Сохраните файл в папку проекта (например, registry/tags.xlsx).
4. В EDWall-3D нажмите «Импорт Excel», сопоставьте столбцы и сохраните профиль импорта.
5. Для обновления данных: в Excel нажмите «Обновить всё» → Сохранить, затем в EDWall-3D
   нажмите «Импорт Excel → Обновить из файла».
`;
writeFileSync(join(releaseDir, 'README.txt'), readmeText, 'utf8');

// The online guide also contains setup downloads, repository images and configuration examples.
const guide = readFileSync(join(root, 'docs', 'QUICKSTART.md'), 'utf8')
  .replace(/<!-- repository-only -->[\s\S]*?<!-- \/repository-only -->/gu, '')
  .replace(/(?:\r?\n){3,}/gu, '\n\n').trim();
if (/repository-only|!\[.*\]\(images\/|https?:\/\/|"schema":/u.test(guide)) {
  throw new Error('Check offline quick-start instructions before packaging');
}
writeFileSync(join(releaseDir, 'START.md'), guide + '\n', 'utf8');
// The directory build and both Windows distributions use the same examples.
const examples = join(releaseDir, 'Examples');
mkdirSync(examples);
for (const file of ['unit-02.rvm', 'unit-02.att', 'review.ifc', 'review.csv', 'site-update.csv']) {
  copyFileSync(join(root, 'examples', file), join(examples, file));
}
writeFileSync(join(examples, 'valve.nwd'), nwdWithProperties());
sealPortable(releaseDir,targetHtml);
if (!stageOnly) {
  installPortable(releaseDir,installed,backupRoot);
  log('Installed:',installed);
}
const sizeMB = (statSync(targetHtml).size / (1024 * 1024)).toFixed(2);
const sha256 = createHash('sha256').update(readFileSync(targetHtml)).digest('hex');
if (jsonOutput) {
  console.log(JSON.stringify({ stageDir: releaseDir, htmlPath: targetHtml, sha256, sizeMB: Number(sizeMB) }));
} else {
  console.log(`Ready: ${targetHtml} (${sizeMB} MB)`);
}
if (Number(sizeMB) > 15) {
  console.warn(`WARNING: HTML size (${sizeMB} MB) exceeds the 15 MB target!`);
}
