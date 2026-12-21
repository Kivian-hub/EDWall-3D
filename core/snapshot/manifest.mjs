import { sha256Hex } from '../sha256.mjs';
import { serializeViewerHash } from './viewer-state.mjs';

export const SNAPSHOT_SCHEMA = 1;
export const SNAPSHOT_MANIFEST_FILE = 'snapshot.json';
export const SNAPSHOT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const CYRILLIC = { а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'y', к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'h', ц:'c', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya', і:'i', ї:'yi', є:'ye', ґ:'g' };

export class SnapshotError extends Error {
  constructor(code, message) { super(message); this.name = 'SnapshotError'; this.code = code; }
}
function fail(code, message) { throw new SnapshotError(code, message); }

function hashFromSeed(seed) {
  if (typeof seed === 'string' && /^[0-9a-fA-F]{6}$/.test(seed)) return seed.toLowerCase();
  if (seed !== undefined) fail('SNAPSHOT_INVALID_ID', 'Snapshot id seed must be six hexadecimal characters.');
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function createSnapshotId(name, seed) {
  const suffix = hashFromSeed(seed);
  const ascii = [...String(name ?? '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')]
    .map(char => CYRILLIC[char] ?? char).join('');
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56).replace(/-+$/g, '');
  return (slug || 'project') + '-' + suffix;
}

export function validateSnapshotId(value) {
  if (typeof value !== 'string' || !SNAPSHOT_ID_PATTERN.test(value)) {
    fail('SNAPSHOT_INVALID_ID', 'Snapshot id must be 1-64 lowercase ASCII letters, digits or hyphens and start and end with a letter or digit.');
  }
  return value;
}

function validateRevision(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail('SNAPSHOT_INVALID_REVISION', 'Snapshot revision must be a positive safe integer.');
  return value;
}

export function snapshotFilePath(snapshotId, revision, file = SNAPSHOT_MANIFEST_FILE) {
  validateSnapshotId(snapshotId);
  validateRevision(revision);
  validateSnapshotPath(file);
  return 'snapshots/' + snapshotId + '/' + revision + '/' + file;
}

export function snapshotViewerUrl(snapshotId, revision) {
  validateSnapshotId(snapshotId);
  validateRevision(revision);
  return '/r/' + snapshotId + '/' + revision + '/viewer.html';
}

// Common BI link contract: pinned snapshot revision plus canonical view state.
// It never emits a mutable "latest" alias or an access token.
export function snapshotViewerLink(snapshotId, revision, state = {}) {
  return snapshotViewerUrl(snapshotId, revision) + serializeViewerHash(state);
}

function validateSnapshotPath(path) {
  if (typeof path !== 'string' || !path.length || path.length > 240 || path.includes('\\') || /[\u0000-\u001f]/.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) {
    fail('SNAPSHOT_INVALID_FILE', 'Snapshot file paths must be relative slash-separated paths without traversal or control characters.');
  }
  return path;
}

function validateCount(counts, key) {
  const value = counts?.[key];
  if (!Number.isSafeInteger(value) || value < 0) fail('SNAPSHOT_INVALID_COUNT', 'Snapshot count ' + key + ' must be a non-negative safe integer.');
  return value;
}

function validateHash(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) fail('SNAPSHOT_INVALID_FILE', 'Snapshot file sha256 must be 64 lowercase hex characters.');
  return value;
}

export function validateSnapshotManifest(value) {
  if (!value || typeof value !== 'object' || value.schema !== SNAPSHOT_SCHEMA) fail('SNAPSHOT_INVALID_SCHEMA', 'Unsupported snapshot manifest schema.');
  validateSnapshotId(value.snapshotId);
  validateRevision(value.revision);
  if (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) fail('SNAPSHOT_INVALID_DATE', 'Snapshot createdAt must be an ISO date.');
  if (typeof value.source !== 'string' || !value.source.trim() || value.source.trim().length > 80) fail('SNAPSHOT_INVALID_SOURCE', 'Snapshot source must be a non-empty description.');
  if (!Array.isArray(value.files)) fail('SNAPSHOT_INVALID_FILE', 'Snapshot files must be an array.');
  const files = value.files.map((file) => {
    if (!file || typeof file !== 'object') fail('SNAPSHOT_INVALID_FILE', 'Snapshot file entry must be an object.');
    validateSnapshotPath(file.path);
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) fail('SNAPSHOT_INVALID_FILE', 'Snapshot file bytes must be a non-negative integer.');
    validateHash(file.sha256);
    return { path: file.path, sha256: file.sha256, bytes: file.bytes };
  }).sort((a, b) => a.path.localeCompare(b.path));
  const seen = new Set();
  for (const file of files) {
    const key = file.path.toLowerCase();
    if (seen.has(key)) fail('SNAPSHOT_DUPLICATE_FILE', 'Snapshot file path is duplicated: ' + file.path);
    seen.add(key);
  }
  const counts = { tags: validateCount(value.counts, 'tags'), documents: validateCount(value.counts, 'documents'), objects: validateCount(value.counts, 'objects') };
  return { schema: SNAPSHOT_SCHEMA, snapshotId: value.snapshotId, revision: value.revision, createdAt: value.createdAt, source: value.source.trim(), counts, files };
}

function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (typeof bytes === 'string') return new TextEncoder().encode(bytes);
  fail('SNAPSHOT_INVALID_FILE', 'Snapshot file bytes must be binary data.');
}

export function buildSnapshotManifest(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.files)) fail('SNAPSHOT_INVALID_FILE', 'Snapshot files are required.');
  const files = input.files.map((file) => {
    validateSnapshotPath(file?.path);
    const bytes = asBytes(file.bytes);
    return { path: file.path, sha256: sha256Hex(bytes), bytes: bytes.byteLength };
  });
  return validateSnapshotManifest({ ...input, schema: SNAPSHOT_SCHEMA, files });
}

export function serializeSnapshotManifest(manifest) {
  return JSON.stringify(validateSnapshotManifest(manifest), null, 2) + '\n';
}

export function snapshotManifestFiles(manifest) {
  return validateSnapshotManifest(manifest).files.length;
}

export function snapshotManifestDigest(manifest) {
  const validated = validateSnapshotManifest(manifest);
  return sha256Hex(JSON.stringify(validated));
}
