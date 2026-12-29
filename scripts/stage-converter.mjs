import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Locally observed bytes, not a signature or permission to redistribute.
// Review with the upstream archive and all notices before changing this list.
export const converterFiles = Object.freeze({
  'IOScene.dll': 'b1764740da958b374bb8a639b33b826222b65390d1c114d07e1d000d383e8f98',
  'LICENSE': '21fe870b7ee25dcafa4a87f8cb40b7446c04051c82d7b000b334b6f3c25da17a',
  'NwcIO.Cli.deps.json': 'a79c5895c20f7d67292698aefcf21221d20e8d296671f6b500d19576bc6596a6',
  'NwcIO.Cli.dll': '1371f3766bee0db3baa6e60cec02485b28a21b43268ed0ce26922167f96de8ec',
  'NwcIO.Cli.runtimeconfig.json': '3274d7efa4b0bdb186a2b2081e73efdbf489a1da211fd814bc5e809e5228817c',
  'NwcIO.dll': 'cc8c27e444189bf52118970a88b42a155cbe9f0085102e342d8778ac4b4950a0',
  'NwcIO.Scene.dll': '0abd2a3df3474b97484593450491d3179f18032a2f506bea7a8a59c9c454d7fb',
  'THIRD-PARTY-NOTICES.md': '803d285742ad2774b4b603fb2166becfd8d216ef108a15d8e149a1a263c0f64f'
});

const launcher = `@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
if "%~1"=="" goto usage
if not exist "%~f1" goto usage
if /i not "%~x1"==".nwd" if /i not "%~x1"==".nwc" goto usage
if exist "%~dpn1.ifc" goto exists
set "NoDefaultCurrentDirectoryInExePath=1"
set "DOTNET_CLI_TELEMETRY_OPTOUT=1"
set "DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE=true"
set "DOTNET_NOLOGO=1"
dotnet "%~dp0NwcIO.Cli.dll" --version >nul 2>&1
if errorlevel 1 goto runtime
set "draft=%~dpn1.%RANDOM%.%RANDOM%.ifc"
if exist "%draft%" goto exists
dotnet "%~dp0NwcIO.Cli.dll" "%~f1" "%draft%" --ifc-schema IFC4 >nul 2>&1
if errorlevel 1 goto failed
if not exist "%draft%" goto failed
"%SystemRoot%\\System32\\findstr.exe" /i /l /c:"=IFCSHAPEREPRESENTATION(" <"%draft%" >nul 2>&1
if errorlevel 1 goto failed
ren "%draft%" "%~n1.ifc" >nul 2>&1
if errorlevel 1 goto failed
echo Open the new IFC file next to the original in EDWall-3D.
echo Откройте в EDWall-3D новый файл IFC из папки исходной модели.
set "result=0"
goto finish
:usage
echo Drag an existing NWD or NWC file onto this launcher.
echo Перетащите существующий файл NWD или NWC на этот файл запуска.
goto error
:exists
echo An IFC file with this name already exists. Use another folder.
echo Файл IFC с таким именем уже есть. Выберите другую папку.
goto error
:runtime
echo Check that .NET Runtime 8 and all converter files are available.
echo Проверьте наличие .NET Runtime 8 и всех файлов конвертера.
goto error
:failed
if exist "%draft%" del "%draft%" >nul 2>&1
echo Conversion failed. Check the file and folder permissions or export IFC from Navisworks.
echo Не удалось преобразовать модель. Проверьте файл и права на папку или экспортируйте IFC из Navisworks.
:error
set "result=1"
:finish
if not defined EDWALL_NONINTERACTIVE pause
exit /b %result%
`;

const guide = `Navisworks to IFC
If EDWall-3D cannot open an NWD or NWC file directly, use the optional NwcIO converter.
On Windows with .NET Runtime 8, drag one NWD or NWC file onto Convert-NWD-to-IFC.cmd.
Open the new IFC file in EDWall-3D. It is saved next to the original.
If an IFC file with the same name already exists, use a different folder.
For NWF assemblies, export NWD or IFC from Navisworks first.

Преобразование моделей Navisworks в IFC
Если EDWall-3D не открывает файл NWD или NWC напрямую, используйте конвертер NwcIO.
В Windows с .NET Runtime 8 перетащите один файл NWD или NWC на Convert-NWD-to-IFC.cmd.
Откройте новый файл IFC в EDWall-3D. Он сохранится рядом с исходным файлом.
Если файл IFC с таким именем уже есть, используйте другую папку.
Для сборок NWF сначала экспортируйте NWD или IFC из Navisworks.
`;

export function stageConverter(source, target) {
  if (!lstatSync(source).isDirectory()) throw new Error('A local converter directory is required.');
  const files = Object.entries(converterFiles).map(([name, expected]) => {
    const path = join(source, name);
    if (!lstatSync(path).isFile()) throw new Error('A regular local file is required: ' + name);
    const bytes = readFileSync(path);
    if (createHash('sha256').update(bytes).digest('hex') !== expected) {
      throw new Error('Unexpected converter file contents: ' + name);
    }
    return [name, bytes];
  });
  mkdirSync(target);
  for (const [name, bytes] of files) writeFileSync(join(target, name), bytes);
  writeFileSync(join(target, 'Convert-NWD-to-IFC.cmd'), launcher.replaceAll('\n', '\r\n'));
  writeFileSync(join(target, 'README.txt'), guide);
}
