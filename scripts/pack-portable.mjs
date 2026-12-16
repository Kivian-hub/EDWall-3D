import '../server/env-compat.mjs';
import { notices } from './notices.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installPortable, sealPortable } from './install-portable.mjs';
import initSqlJs from 'sql.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { loadDemoSeedData } from '../core/catalog/seed-demo.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const jsonOutput = process.argv.includes('--json');
const stageOnly = process.argv.includes('--stage-only');
const log = (...args) => (jsonOutput ? console.error : console.log)(...args);
const installed = join(root, 'release', 'Kladis3D-Portable');
const versions = process.env.KLADIS_ARTIFACTS_DIR ? resolve(process.env.KLADIS_ARTIFACTS_DIR) : join(root, 'release', 'artifacts');
const backupRoot = process.env.KLADIS_BACKUPS_DIR ? resolve(process.env.KLADIS_BACKUPS_DIR) : join(root, '.local', 'backups', 'portable');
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

const targetHtml = join(releaseDir, 'Kladis3D.html');
copyFileSync(builtHtml, targetHtml);
writeFileSync(join(releaseDir,'THIRD-PARTY-NOTICES.txt'),notices());
copyFileSync(join(root,'LICENSE'),join(releaseDir,'LICENSE'));

log('2. Preparing demo project (project.sqlite + IFC + Excel)...');
const SQL = await initSqlJs();
const db = openSqlJsDatabase(SQL);
const catalog = createCatalog(db, { seedData: loadDemoSeedData() });
const sqliteBytes = catalog.exportBytes();
catalog.close();
writeFileSync(join(demoDir, 'project.sqlite'), sqliteBytes);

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

log('3. Navisworks converter (NWD/NWC -> IFC)...');
const nwcioDir = join(root, 'runtime', 'nwcio');
const converterDir = join(releaseDir, 'NWD-Converter');
if (process.argv.includes('--with-converter') && existsSync(join(nwcioDir, 'NwcIO.Cli.dll'))) {
  mkdirSync(converterDir, { recursive: true });
  const copyDir = (src, dest) => {
    mkdirSync(dest, { recursive: true });
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (entry.isDirectory()) copyDir(join(src, entry.name), join(dest, entry.name));
      else copyFileSync(join(src, entry.name), join(dest, entry.name));
    }
  };
  copyDir(nwcioDir, converterDir);
  writeFileSync(join(converterDir, 'Convert-NWD-to-IFC.cmd'), [
    '@echo off',
    'chcp 65001 >nul',
    'if "%~1"=="" (',
    '  echo Drag and drop an .nwd or .nwc file onto this script.',
    '  echo A converted .ifc file will be created next to the source file.',
    '  pause',
    '  exit /b 1',
    ')',
    'if /i not "%~x1"==".nwd" if /i not "%~x1"==".nwc" exit /b 1',
    'set DOTNET_CLI_TELEMETRY_OPTOUT=1',
    'set DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE=true',
    'dotnet "%~dp0NwcIO.Cli.dll" "%~1" "%~dpn1.ifc" --ifc-schema IFC4',
    'if errorlevel 1 (',
    '  echo Conversion failed. Ensure .NET Runtime 8.0+ is installed.',
    ') else (',
    '  echo Ready: "%~dpn1.ifc". Add it in Kladis 3D via Model -> Model files.',
    ')',
    'pause',
    ''
  ].join('\r\n'), 'utf8');
  writeFileSync(join(converterDir, 'README.txt'), `NAVISWORKS CONVERTER (NWD / NWC -> IFC)
=======================================

Kladis 3D opens NWD and NWC files directly in the browser — this converter is
only a fallback for files unsupported by the built-in parser.
Converter: NwcIO (MIT, https://github.com/IOExtend/NwcIO).

Usage:
1. Drag an .nwd or .nwc file onto Convert-NWD-to-IFC.cmd.
2. An .ifc file will appear beside the original file.
3. In Kladis 3D, open Model -> Model files and pick the resulting .ifc.

Export NWF assemblies with external references to NWD or IFC first.
Requires .NET Runtime 8.0+ (https://dotnet.microsoft.com/download).
`, 'utf8');
  log('   Converter added to release: NWD-Converter/');
} else {
  log('   Optional converter is not included in the base package.');
}

const readmeText = `KLADIS — PORTABLE EDITION (OFFLINE BROWSER ONLY)
=================================================

English
-------
Run on a locked-down workstation without installation, admin rights or network access:

1. Extract the entire ZIP into a writable folder.
2. Double-click "Kladis3D.html" in Microsoft Edge or Google Chrome.
3. Click "Choose project folder", and select a copy of "Demo-Project" (or an empty folder for your own project).
4. See START.md for the quick walkthrough, multi-source conflict check (register-en.xlsx + site-update.csv), and the exact-matching exercise in Examples/.

If folder access is restricted by IT policy:
- Choose "New empty project" or "Open project.sqlite…".
- Export project.sqlite or a backup ZIP before closing the browser tab.

Русский
-------
Запуск на рабочем ПК без установки программ, прав администратора и сети:

1. Распакуйте архив целиком в доступную для записи папку.
2. Откройте файл «Kladis3D.html» двойным щелчком в Microsoft Edge или Chrome.
3. Нажмите «Выбрать папку проекта» и выберите копию папки «Demo-Project» (или создайте пустую папку для своего объекта).
4. Подтвердите браузеру доступ на чтение и запись в эту папку. Подробный маршрут — в START.md.

Что хранится в папке проекта:
- project.sqlite     — база тегов, атрибутов, наборов, видов, цветов и правил связывания
- models/*.ifc       — 3D-модели IFC (можно добавить через «Модель → Файлы моделей → IFC»)
- models/*.rvm       — модели AVEVA PDMS/E3D (+ парный файл .att с атрибутами)
- models/*.nwd|nwc   — модели Navisworks. Для NWD с данными DbCache доступно
                       включение и выгрузка веток и элементов из «Структуры NWD»
- registry/*.xlsx    — файлы Excel/CSV с реестром оборудования
- attachments/       — прикреплённые PDF, паспорта и фото
- cache/             — ускоренный кэш 3D-геометрии (cache/*.p3dm.gz; можно безопасно удалять)

Как подключить корпоративную базу MS SQL без установки ПО:
1. Откройте Microsoft Excel → Данные → Получить данные → Из базы данных → Из SQL Server.
2. Задайте нужный SQL-запрос (SELECT) и загрузите таблицу на лист.
3. Сохраните файл в папку проекта (например, registry/tags.xlsx).
4. В Kladis 3D нажмите «Импорт Excel», сопоставьте столбцы и сохраните профиль импорта.
5. Для обновления данных: в Excel нажмите «Обновить всё» → Сохранить, затем в Kladis 3D
   нажмите «Импорт Excel → Обновить из файла».

Если политика ИТ запрещает выбор папок:
- Нажмите «Новый пустой проект» или «Открыть файл project.sqlite…».
- Изменения сохраняются в памяти браузера; для переноса нажмите «Проект → Скачать project.sqlite»
  или «Скачать бэкап (.zip)».
`;
writeFileSync(join(releaseDir, 'README.txt'), readmeText, 'utf8');

copyFileSync(join(root,'docs','QUICKSTART.md'),join(releaseDir,'START.md'));
sealPortable(releaseDir,builtHtml);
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
