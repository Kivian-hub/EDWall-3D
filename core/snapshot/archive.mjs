import { sha256Hex } from '../sha256.mjs';
import { SnapshotError, serializeSnapshotManifest, validateSnapshotManifest } from './manifest.mjs';

function fail(code, message) { throw new SnapshotError(code, message); }

function bytesOf(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot file bytes must be binary data.');
}

function checkBytes(manifestFile, bytes) {
  if (bytes.byteLength !== manifestFile.bytes || sha256Hex(bytes) !== manifestFile.sha256) {
    fail('SNAPSHOT_ARCHIVE_CHECKSUM', 'Snapshot file does not match its manifest: ' + manifestFile.path);
  }
}

export async function buildSnapshotArchive(manifest, files) {
  const normalized = validateSnapshotManifest(manifest);
  if (!Array.isArray(files)) fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot files must be an array.');
  const byPath = new Map();
  for (const file of files) {
    if (typeof file?.path !== 'string' || byPath.has(file.path)) fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot input contains a missing or duplicate path.');
    byPath.set(file.path, bytesOf(file.bytes));
  }
  for (const manifestFile of normalized.files) {
    if (!byPath.has(manifestFile.path)) fail('SNAPSHOT_ARCHIVE_MISSING', 'Snapshot file is missing: ' + manifestFile.path);
  }
  if (byPath.size !== normalized.files.length) fail('SNAPSHOT_ARCHIVE_UNEXPECTED', 'Snapshot input contains files that are not in the manifest.');
  for (const manifestFile of normalized.files) {
    checkBytes(manifestFile, byPath.get(manifestFile.path));
  }
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('snapshot.json', serializeSnapshotManifest(normalized));
  for (const manifestFile of normalized.files) zip.file(manifestFile.path, byPath.get(manifestFile.path), { createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

export async function readSnapshotArchive(bytes) {
  let zip;
  const { default: JSZip } = await import('jszip');
  try { zip = await JSZip.loadAsync(bytes); }
  catch (error) { fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot archive is not a readable zip: ' + error.message); }
  const manifestEntry = zip.file('snapshot.json');
  if (!manifestEntry) fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot archive has no snapshot.json.');
  let manifest;
  try { manifest = validateSnapshotManifest(JSON.parse(await manifestEntry.async('string'))); }
  catch (error) { if (error instanceof SnapshotError) throw error; fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot manifest is not valid JSON.'); }
  const expected = new Map(manifest.files.map(file => [file.path, file]));
  const entries = new Map();
  for (const [path, item] of Object.entries(zip.files)) {
    if (item.dir) continue;
    if (path === 'snapshot.json') continue;
    if (!expected.has(path)) fail('SNAPSHOT_ARCHIVE_UNEXPECTED', 'Snapshot archive has a file not in its manifest: ' + path);
    if (item.unsafeOriginalName !== undefined && item.unsafeOriginalName !== path) fail('SNAPSHOT_ARCHIVE_INVALID', 'Snapshot archive path is unsafe: ' + path);
    const data = await item.async('uint8array');
    checkBytes(expected.get(path), data);
    entries.set(path, data);
  }
  for (const path of expected.keys()) {
    if (!entries.has(path)) fail('SNAPSHOT_ARCHIVE_MISSING', 'Snapshot archive is missing: ' + path);
  }
  return { manifest, files: entries };
}
