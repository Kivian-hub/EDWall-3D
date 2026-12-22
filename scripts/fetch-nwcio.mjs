// Install only from a local, pinned archive. No download fallback.
import { localFilePath } from '../server/local-policy.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const VERSION = '0.19.0';
const root = fileURLToPath(new URL('..', import.meta.url));
const targetDir = join(root, 'runtime', 'nwcio');

// Контрольные суммы опубликованы на странице релиза NwcIO.
const KNOWN_SHA256 = {
  '0.19.0': 'f40956f6d0713a7a6866c167d2f7c649112f45a6f9ab36007999c0c903d4e38b'
};

export async function extractConverter(zip, target) {
  const files = Object.values(zip.files).filter(entry => !entry.dir).map(entry => {
    const name = entry.name.replace(/\\/g, '/');
    const original = entry.unsafeOriginalName?.replace(/\\/g, '/');
    const parts = name.split('/');
    if (original !== name || parts.some(part => !part || /[. ]$|[:\0]/.test(part))) {
      throw new Error('Небезопасный путь в архиве: ' + name);
    }
    return { entry, destination: join(target, ...parts) };
  });
  for (const { entry, destination } of files) {
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, await entry.async('nodebuffer'));
  }
  return files.length;
}

async function install(path) {
  if (!path) throw new Error('Укажите локальный ZIP NwcIO 0.19.0.');
  const bytes = readFileSync(localFilePath(path));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const expected = KNOWN_SHA256[VERSION];
  if (!expected || sha256 !== expected) {
    throw new Error(`Контрольная сумма не совпала:\n  ожидалось ${expected}\n  получено  ${sha256}`);
  }
  console.log(`SHA-256: ${sha256} (совпадает с релизом)`);

  const count = await extractConverter(await JSZip.loadAsync(bytes), targetDir);
  console.log(`Распаковано файлов: ${count} → ${targetDir}`);
  const dll = join(targetDir, 'NwcIO.Cli.dll');
  if (!existsSync(dll)) {
    console.warn('Внимание: NwcIO.Cli.dll не найден в архиве — проверьте состав релиза.');
  } else {
    console.log('Проверка: dotnet "' + dll + '" --version');
    console.log('Для запуска требуется .NET runtime 8.0+ (https://dotnet.microsoft.com/download).');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await install(process.argv[2]);
