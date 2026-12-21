import JSZip from 'jszip';
import { contentSha256 } from '../src/nwd-content-hash.js';

export const archiveLimit = 1024 * 1024 * 1024;
function validPath(path) {
  return typeof path === 'string' && /^(?:project\.sqlite|tags\.sqlite|project\.json|plant-room\.ifc|document-blobs\/[0-9a-f]{64}|(?:models|custom-models|registry|attachments)\/[^/\\:\0]+)$/.test(path)
    && !/\/\.{1,2}$/.test(path);
}

export async function buildArchive(entries, info) {
  const zip = new JSZip(), files = [], names = new Set();
  let total = 0;
  for (const { path, read, original } of entries) {
    if (!validPath(path) || names.has(path.toLowerCase())) throw new Error('Недопустимое или повторное имя в копии: ' + path);
    names.add(path.toLowerCase());
    const bytes = await read();
    total += bytes.byteLength;
    if (total > archiveLimit) throw new Error('Комплект больше 1 ГиБ. Сохраните проект папкой с исходными файлами.');
    files.push({ path, original, size: bytes.byteLength, sha256: await contentSha256(bytes) });
    zip.file(path, bytes, { createFolders: false });
  }
  zip.file('backup-info.json', JSON.stringify({ ...info, version: 1, createdAt: new Date().toISOString(), files }, null, 2));
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

export async function readArchive(bytes, portable) {
  const zip = await JSZip.loadAsync(bytes);
  const manifest = JSON.parse(await zip.file('backup-info.json')?.async('string') || 'null');
  if (!manifest || manifest.version !== 1 || manifest.portable !== portable || !Array.isArray(manifest.files))
    throw new Error('Выберите полную копию проекта ' + (portable ? 'Portable' : 'Desktop'));
  const entries = new Map();
  let total = 0;
  for (const { path, size, sha256, original } of manifest.files) {
    const entry = zip.file(path);
    if (!validPath(path) || entries.has(path) || !entry || entry.unsafeOriginalName !== path ||
        !Number.isSafeInteger(size) || size < 0 || (total += size) > archiveLimit)
      throw new Error('Неверный состав копии: ' + path);
    const data = await entry.async('uint8array');
    if (data.length !== size || await contentSha256(data) !== sha256) throw new Error('Повреждён файл: ' + path);
    entries.set(path, { data, original });
  }
  if (!entries.has(portable ? 'project.sqlite' : 'tags.sqlite')) throw new Error('В копии нет базы проекта.');
  return { manifest, entries };
}
