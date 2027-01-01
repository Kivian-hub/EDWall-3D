import { contentSha256 } from '../src/nwd-content-hash.js';

export const archiveLimit = 1024 * 1024 * 1024;
const manifestLimit = 16 * 1024 * 1024;

function readEntryBounded(entry, maxBytes, errorMessage) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let settled = false;
    const stream = entry.internalStream('uint8array');
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { stream.pause(); } catch {}
      reject(err);
    };
    stream.on('data', (chunk) => {
      if (settled) return;
      received += chunk.byteLength;
      if (received > maxBytes) {
        fail(new Error(errorMessage));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', (err) => fail(err));
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      const out = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(out);
    });
    stream.resume();
  });
}
function validPath(path) {
  return typeof path === 'string' && /^(?:project\.sqlite|tags\.sqlite|project\.json|plant-room\.ifc|role-policy\.json|document-blobs\/[0-9a-f]{64}|(?:models|custom-models|registry|attachments)\/[^/\\:\0]+)$/.test(path)
    && !/\/\.{1,2}$/.test(path);
}

/** A stable content-addressed identifier for the exact files captured in a backup. */
export async function archiveGeneration(files) {
  const canonical = files.map(({ path, size, sha256 }) => ({ path, size, sha256 }))
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const digest = await contentSha256(new TextEncoder().encode(JSON.stringify({ schema: 'ew05-3d-backup-generation-v1', files: canonical })));
  return { algorithm: 'ew05-3d-sha256-files-v1', id: 'g1-' + digest };
}

export async function buildArchive(entries, info) {
  const { default: JSZip } = await import('jszip');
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
  zip.file('backup-info.json', JSON.stringify({ ...info, version: 1, createdAt: new Date().toISOString(), generation: await archiveGeneration(files), files }, null, 2));
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

export async function readArchive(bytes, portable) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const manifestEntry = zip.file('backup-info.json');
  const manifestText = manifestEntry
    ? new TextDecoder('utf-8').decode(await readEntryBounded(manifestEntry, manifestLimit, 'Неверный состав копии: backup-info.json'))
    : 'null';
  const manifest = JSON.parse(manifestText);
  if (!manifest || manifest.version !== 1 || manifest.portable !== portable || !Array.isArray(manifest.files))
    throw new Error('Выберите полную копию проекта ' + (portable ? 'Portable' : 'Desktop'));
  const entries = new Map();
  let total = 0;
  for (const { path, size, sha256, original } of manifest.files) {
    const entry = zip.file(path);
    if (!validPath(path) || entries.has(path) || !entry || entry.unsafeOriginalName !== path ||
        !Number.isSafeInteger(size) || size < 0 || (total += size) > archiveLimit)
      throw new Error('Неверный состав копии: ' + path);
    const data = await readEntryBounded(entry, size, 'Повреждён файл: ' + path);
    if (data.length !== size || await contentSha256(data) !== sha256) throw new Error('Повреждён файл: ' + path);
    entries.set(path, { data, original });
  }
  if (!entries.has(portable ? 'project.sqlite' : 'tags.sqlite')) throw new Error('В копии нет базы проекта.');
  if (manifest.generation !== undefined) {
    const generation = await archiveGeneration(manifest.files);
    if (!manifest.generation || manifest.generation.algorithm !== generation.algorithm || manifest.generation.id !== generation.id)
      throw new Error('Incomplete project archive: generation id does not match the listed files.');
  }
  return { manifest, entries };
}
