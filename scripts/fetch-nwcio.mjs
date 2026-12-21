// Install only from a local, pinned archive. No download fallback.
import { localFilePath } from '../server/local-policy.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const VERSION = '0.19.0';
const root = fileURLToPath(new URL('..', import.meta.url));
const targetDir = join(root, 'runtime', 'nwcio');

// Контрольные суммы опубликованы на странице релиза NwcIO.
const KNOWN_SHA256 = {
  '0.19.0': 'f40956f6d0713a7a6866c167d2f7c649112f45a6f9ab36007999c0c903d4e38b'
};

if (!process.argv[2]) throw new Error('Укажите локальный ZIP NwcIO 0.19.0.');
const bytes = readFileSync(localFilePath(process.argv[2]));

const sha256 = createHash('sha256').update(bytes).digest('hex');
const expected = KNOWN_SHA256[VERSION];
if (expected && sha256 !== expected) {
  throw new Error(`Контрольная сумма не совпала:\n  ожидалось ${expected}\n  получено  ${sha256}`);
}
console.log(`SHA-256: ${sha256}${expected ? ' (совпадает с релизом)' : ''}`);

const zip = await JSZip.loadAsync(bytes);
mkdirSync(targetDir, { recursive: true });
let count = 0;
for (const entry of Object.values(zip.files)) {
  if (entry.dir) continue;
  const name = entry.name.replace(/\\/g, '/');
  if (name.includes('..')) throw new Error('Небезопасный путь в архиве: ' + name);
  const data = await entry.async('nodebuffer');
  writeFileSync(join(targetDir, name), data);
  count++;
}
console.log(`Распаковано файлов: ${count} → ${targetDir}`);

const dll = join(targetDir, 'NwcIO.Cli.dll');
if (!existsSync(dll)) {
  console.warn('Внимание: NwcIO.Cli.dll не найден в архиве — проверьте состав релиза.');
} else {
  console.log('Проверка: dotnet "' + dll + '" --version');
  console.log('Для запуска требуется .NET runtime 8.0+ (https://dotnet.microsoft.com/download).');
}