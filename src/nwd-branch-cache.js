// Decoded NWD branch page cache.
//
// A warm reopen can restore a branch without asking the NWD worker to decode
// geometry records or run simplification again. The viewer stores the decoded
// branch (model descriptor + geometry arrays) under cache/nwd-branches/ in a
// folder/OPFS project, or in IndexedDB for memory/Desktop sessions. Each entry
// is addressed by the exact identity that produced it: content hash, decoder/
// simplifier algorithm version, session index version, descriptor format, LOD
// level and the ordered element ids selected for the load.
//
// Layout (folder projects):
//   <project>/cache/nwd-branches/index.json                 manifest (commit point)
//   <project>/cache/nwd-branches/branch-<key>-<nonce>.bin.gz decoded branch page
//
// The page is a gzip stream: a 12-byte header, a JSON descriptor, then raw
// little-endian Float32 positions, Int8 normals and Uint32 indices. A manifest
// entry is committed last with the compressed file size and SHA-256. A reader
// verifies the manifest identity, size, SHA-256, gzip payload and every
// descriptor relation before returning a payload; damaged or mismatched entries
// are removed and the caller falls back to a normal worker load.
//
// This file is dependency-free so it can be bundled into the single-file
// Portable build and imported from a blob URL in browser tests.

export const NWD_BRANCH_ALGORITHM = 'nwd-branch-v1';
export const NWD_BRANCH_DESCRIPTOR_VERSION = 1;
export const NWD_BRANCH_PAYLOAD_FORMAT = 1;
export const NWD_BRANCH_CACHE_FORMAT = 1;
export const NWD_BRANCH_CACHE_VERSION = 1;
export const NWD_BRANCH_CACHE_DIR = 'nwd-branches';
export const NWD_BRANCH_CACHE_BUDGET = 128 * 1024 * 1024;
export const NWD_BRANCH_CACHE_ENTRIES = 16;
export const NWD_BRANCH_MAX_PAYLOAD_BYTES = 96 * 1024 * 1024;
export const NWD_BRANCH_ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
// Large branches are stored as several independently compressed chunk pages.
// Each chunk stays well below the single-page bound so no giant serialized
// page is allocated; the whole decoded branch may exceed the old 96 MiB bound.
export const NWD_BRANCH_CHUNK_BYTES = 48 * 1024 * 1024;
export const NWD_BRANCH_MAX_CHUNKS = 64;
export const NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES = 1024 * 1024 * 1024;
export const NWD_BRANCH_CHUNK_IDS_DOMAIN = 'nwd-branch-chunk-ids-v1\n';
export const NWD_BRANCH_CHUNK_GUIDS_DOMAIN = 'nwd-branch-chunk-guids-v1\n';

const MANIFEST_FILE = 'index.json';
const MAX_MANIFEST_BYTES = 1024 * 1024;
const KEY_RE = /^[0-9a-f]{64}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const FILE_RE = /^branch-([0-9a-f]{64})-([a-z0-9-]{6,64})\.bin\.gz$/;
const CHUNK_FILE_RE = /^branch-([0-9a-f]{64})-([a-z0-9-]{6,40})-c(\d{4,6})\.bin\.gz$/;
const KEY_DOMAIN = 'nwd-branch-key-v1';
const MAGIC = [0x4b, 0x4e, 0x57, 0x42]; // KNWB
const HEADER_BYTES = 12;
const MISSING_ERRORS = new Set(['NotFoundError', 'TypeMismatchError']);
const IDB_NAME = 'tectum-nwd-branch-cache';
const IDB_STORE = 'branches';
const IDB_CHUNK_STORE = 'branch-chunks';
const IDB_VERSION = 2;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function align4(value) { return (value + 3) & ~3; }
function isFolder(folder) { return Boolean(folder) && typeof folder.getDirectoryHandle === 'function'; }
function sameIds(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function hex(bytes) {
  let out = '';
  for (const value of bytes) out += value.toString(16).padStart(2, '0');
  return out;
}

export async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? encoder.encode(data)
    : data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return hex(new Uint8Array(digest));
}

// The key covers every input that can change decoded branch geometry. Any
// changed content hash, algorithm, index version, descriptor format, LOD or
// selected element sequence addresses a different entry and cannot collide.
export function branchIdentity(request) {
  const contentHash = request?.contentHash;
  const algorithm = request?.algorithm ?? NWD_BRANCH_ALGORITHM;
  const descriptorVersion = request?.descriptorVersion ?? NWD_BRANCH_DESCRIPTOR_VERSION;
  const indexVersion = request?.indexVersion;
  const lod = request?.lod;
  const ids = request?.ids;
  if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) {
    throw new TypeError('NWD branch content hash must be 64 lowercase hex characters.');
  }
  if (typeof algorithm !== 'string' || !algorithm || algorithm.length > 120) {
    throw new TypeError('NWD branch algorithm identity is invalid.');
  }
  if (!Number.isInteger(descriptorVersion) || descriptorVersion <= 0) {
    throw new TypeError('NWD branch descriptor version is invalid.');
  }
  if (!Number.isInteger(indexVersion) || indexVersion <= 0) {
    throw new TypeError('NWD branch session index version is invalid.');
  }
  if (typeof lod !== 'number' || !Number.isFinite(lod) || lod < 0.05 || lod > 1) {
    throw new TypeError('NWD branch LOD must be a finite number in [0.05, 1].');
  }
  if (!Array.isArray(ids) || !ids.length) throw new TypeError('NWD branch element ids are empty.');
  const seen = new Set();
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id < 0) throw new TypeError('NWD branch element id is invalid.');
    if (seen.has(id)) throw new TypeError('NWD branch element ids contain a duplicate.');
    seen.add(id);
  }
  return { contentHash, algorithm, descriptorVersion, indexVersion, lod, ids: [...ids] };
}

export async function nwdBranchKey(request) {
  const identity = branchIdentity(request);
  return await sha256Hex([
    KEY_DOMAIN, identity.algorithm, String(identity.descriptorVersion), String(identity.indexVersion),
    identity.contentHash, String(identity.lod), identity.ids.join(',')
  ].join('\n'));
}

function invalidPayload(message) { return new TypeError('Invalid NWD branch payload: ' + message); }

// Checks the decoded shape and every relation the viewer and worker rely on:
// ids/elements, geometry indices, parts, stats and the rendered triangle cost.
export function validateNwdBranchPayload(payload) {
  if (!payload || typeof payload !== 'object') throw invalidPayload('not an object');
  const identity = branchIdentity(payload);
  if (identity.algorithm !== NWD_BRANCH_ALGORITHM) throw invalidPayload('unsupported algorithm');
  if (identity.descriptorVersion !== NWD_BRANCH_DESCRIPTOR_VERSION) throw invalidPayload('unsupported descriptor version');
  const { ids, elements, parts, geometries, meta, stats, coordinationMatrix } = payload;
  const { sourceTriangles, effectiveTriangles } = payload;
  if (typeof sourceTriangles !== 'number' || !Number.isSafeInteger(sourceTriangles) || sourceTriangles < 0) {
    throw invalidPayload('source triangle count');
  }
  if (typeof effectiveTriangles !== 'number' || !Number.isFinite(effectiveTriangles) || effectiveTriangles < 0) {
    throw invalidPayload('effective triangle count');
  }
  if (!Array.isArray(elements) || elements.length !== ids.length) throw invalidPayload('elements');
  for (const entry of elements) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0] || typeof entry[1] !== 'string') {
      throw invalidPayload('element entry');
    }
  }
  if (!Array.isArray(geometries) || !geometries.length) throw invalidPayload('geometries');
  for (const geometry of geometries) {
    if (!geometry || typeof geometry !== 'object') throw invalidPayload('geometry entry');
    const mode = geometry.mode ?? null;
    if (mode !== null && mode !== 'lines' && mode !== 'points' && mode !== 'text') throw invalidPayload('geometry mode');
    const positions = geometry.positions;
    if (!(positions instanceof Float32Array) || positions.length < 3 || positions.length % 3 !== 0) {
      throw invalidPayload('positions');
    }
    for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) throw invalidPayload('non-finite position');
    const normals = geometry.normals;
    if (mode === null) {
      if (!(normals instanceof Int8Array) || normals.length !== positions.length) throw invalidPayload('normals');
    } else if (normals !== null && normals !== undefined && !(normals instanceof Int8Array && normals.length === 0)) {
      throw invalidPayload('unexpected normals');
    }
    const indices = geometry.indices;
    if (!(indices instanceof Uint32Array)) throw invalidPayload('indices');
    if (mode === null && indices.length % 3 !== 0) throw invalidPayload('index count');
    const vertexCount = positions.length / 3;
    for (let i = 0; i < indices.length; i++) if (indices[i] >= vertexCount) throw invalidPayload('index out of range');
  }
  if (!Array.isArray(parts)) throw invalidPayload('parts');
  const usedGeometries = new Set();
  for (const part of parts) {
    if (!part || typeof part !== 'object') throw invalidPayload('part entry');
    if (!Number.isInteger(part.elemIdx) || part.elemIdx < 0 || part.elemIdx >= elements.length) throw invalidPayload('part element index');
    if (!Number.isInteger(part.gIdx) || part.gIdx < 0 || part.gIdx >= geometries.length) throw invalidPayload('part geometry index');
    if (!(part.matrix instanceof Float32Array) || part.matrix.length !== 16) throw invalidPayload('part matrix');
    for (const value of part.matrix) if (!Number.isFinite(value)) throw invalidPayload('non-finite matrix');
    if (!Number.isInteger(part.rgba) || part.rgba < 0 || part.rgba > 0xffffffff) throw invalidPayload('part colour');
    usedGeometries.add(part.gIdx);
  }
  if (usedGeometries.size !== geometries.length) throw invalidPayload('unreferenced geometry');
  let rendered = 0;
  for (const part of parts) {
    const geometry = geometries[part.gIdx];
    if (!(geometry.mode ?? null)) rendered += geometry.indices.length / 3;
  }
  if (rendered !== effectiveTriangles) throw invalidPayload('rendered triangle count');
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw invalidPayload('metadata');
  for (const [guid] of elements) {
    if (!Object.prototype.hasOwnProperty.call(meta, guid) || !meta[guid] || typeof meta[guid] !== 'object') {
      throw invalidPayload('missing element metadata');
    }
  }
  if (!stats || typeof stats !== 'object') throw invalidPayload('stats');
  if (stats.elements !== elements.length || stats.geometries !== geometries.length || stats.parts !== parts.length) {
    throw invalidPayload('stats counts');
  }
  if (stats.triangles !== sourceTriangles) throw invalidPayload('stats triangles');
  if (!Array.isArray(coordinationMatrix) || coordinationMatrix.length !== 16
      || coordinationMatrix.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw invalidPayload('coordination matrix');
  }
  return payload;
}

// Binary page format: KNWB header, JSON descriptor, then aligned raw arrays.
// Chunk pages use the same grammar; their descriptor additionally carries the
// chunk envelope and a global geometry index per owned geometry entry.
function branchDescriptor(payload) {
  const descriptor = {
    algorithm: payload.algorithm,
    descriptorVersion: payload.descriptorVersion,
    indexVersion: payload.indexVersion,
    contentHash: payload.contentHash,
    lod: payload.lod,
    ids: payload.ids.slice(),
    sourceTriangles: payload.sourceTriangles,
    effectiveTriangles: payload.effectiveTriangles,
    elements: payload.elements.map(([guid, cls]) => [guid, cls]),
    parts: payload.parts.map((part) => ({
      elemIdx: part.elemIdx, gIdx: part.gIdx, matrix: Array.from(part.matrix), rgba: part.rgba
    })),
    meta: payload.meta,
    stats: { elements: payload.stats.elements, geometries: payload.stats.geometries, parts: payload.stats.parts, triangles: payload.stats.triangles },
    coordinationMatrix: [...payload.coordinationMatrix],
    geometries: payload.geometries.map((geometry) => {
      const spec = {
        mode: geometry.mode ?? null,
        vertices: geometry.positions.length / 3,
        normals: geometry.normals ? geometry.normals.length : 0,
        indices: geometry.indices.length
      };
      if (Number.isInteger(geometry.gIdx)) spec.gIdx = geometry.gIdx;
      return spec;
    })
  };
  if (payload.chunk !== undefined) descriptor.chunk = payload.chunk;
  return descriptor;
}

function encodeBranchWithDescriptor(payload, descriptor, maxBytes) {
  const json = encoder.encode(JSON.stringify(descriptor));
  let total = align4(HEADER_BYTES + json.length);
  for (const geometry of payload.geometries) {
    total = align4(total + geometry.positions.byteLength);
    total = align4(total + (geometry.normals ? geometry.normals.byteLength : 0));
    total = align4(total + geometry.indices.byteLength);
  }
  if (total > maxBytes) return null;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint32(4, NWD_BRANCH_PAYLOAD_FORMAT, true);
  view.setUint32(8, json.length, true);
  out.set(json, HEADER_BYTES);
  let offset = align4(HEADER_BYTES + json.length);
  const write = (array, byteLength) => {
    offset = align4(offset);
    out.set(new Uint8Array(array.buffer, array.byteOffset, byteLength), offset);
    offset += byteLength;
  };
  for (const geometry of payload.geometries) {
    write(geometry.positions, geometry.positions.byteLength);
    if (geometry.normals) write(geometry.normals, geometry.normals.byteLength);
    write(geometry.indices, geometry.indices.byteLength);
  }
  return out;
}

export function encodeNwdBranchPayload(payload, { maxBytes = Infinity } = {}) {
  validateNwdBranchPayload(payload);
  return encodeBranchWithDescriptor(payload, branchDescriptor(payload), maxBytes);
}

export function estimateNwdBranchPayloadBytes(payload) {
  const json = encoder.encode(JSON.stringify(branchDescriptor(payload)));
  let total = align4(HEADER_BYTES + json.length);
  for (const geometry of payload.geometries) {
    total = align4(total + geometry.positions.byteLength);
    total = align4(total + (geometry.normals ? geometry.normals.byteLength : 0));
    total = align4(total + geometry.indices.byteLength);
  }
  return total;
}

export function encodeNwdBranchChunkPayload(chunk, { maxBytes = Infinity } = {}) {
  validateNwdBranchChunkPayload(chunk);
  return encodeBranchWithDescriptor(chunk, branchDescriptor(chunk), maxBytes);
}

function decodeBranchBytes(input, { maxBytes = NWD_BRANCH_MAX_PAYLOAD_BYTES } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteOffset % 4 !== 0) return decodeBranchBytes(bytes.slice(), { maxBytes });
  if (bytes.byteLength > maxBytes) throw invalidPayload('payload too large');
  if (bytes.byteLength < HEADER_BYTES) throw invalidPayload('truncated header');
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) throw invalidPayload('bad magic');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== NWD_BRANCH_PAYLOAD_FORMAT) throw invalidPayload('unsupported payload format');
  const jsonLength = view.getUint32(8, true);
  if (!jsonLength || HEADER_BYTES + jsonLength > bytes.byteLength) throw invalidPayload('bad descriptor length');
  let descriptor;
  try { descriptor = JSON.parse(decoder.decode(bytes.subarray(HEADER_BYTES, HEADER_BYTES + jsonLength))); }
  catch { throw invalidPayload('descriptor JSON'); }
  if (!descriptor || typeof descriptor !== 'object' || !Array.isArray(descriptor.geometries)) throw invalidPayload('descriptor');
  let offset = align4(HEADER_BYTES + jsonLength);
  const base = bytes.byteOffset;
  const buffer = bytes.buffer;
  const geometries = descriptor.geometries.map((spec) => {
    if (!spec || typeof spec !== 'object') throw invalidPayload('geometry spec');
    const mode = spec.mode ?? null;
    const vertices = spec.vertices, normalsCount = spec.normals, indicesCount = spec.indices;
    if (!Number.isSafeInteger(vertices) || vertices <= 0 || vertices > 200000000) throw invalidPayload('geometry vertices');
    if (!Number.isSafeInteger(normalsCount) || normalsCount < 0) throw invalidPayload('geometry normals');
    if (!Number.isSafeInteger(indicesCount) || indicesCount < 0) throw invalidPayload('geometry indices');
    if (mode === null && normalsCount !== vertices * 3) throw invalidPayload('geometry normal count');
    if (mode !== null && normalsCount !== 0) throw invalidPayload('geometry unexpected normals');
    const positionBytes = vertices * 3 * 4;
    offset = align4(offset);
    if (offset + positionBytes > bytes.byteLength) throw invalidPayload('truncated positions');
    const positions = new Float32Array(buffer, base + offset, vertices * 3);
    offset += positionBytes;
    let normals = null;
    if (normalsCount) {
      offset = align4(offset);
      if (offset + normalsCount > bytes.byteLength) throw invalidPayload('truncated normals');
      normals = new Int8Array(buffer, base + offset, normalsCount);
      offset += normalsCount;
    }
    const indexBytes = indicesCount * 4;
    offset = align4(offset);
    if (offset + indexBytes > bytes.byteLength) throw invalidPayload('truncated indices');
    const indices = new Uint32Array(buffer, base + offset, indicesCount);
    offset += indexBytes;
    const geometry = { mode, positions, normals, indices };
    if (Number.isInteger(spec.gIdx)) geometry.gIdx = spec.gIdx;
    return geometry;
  });
  offset = align4(offset);
  if (offset !== bytes.byteLength) throw invalidPayload('trailing bytes');
  const parts = Array.isArray(descriptor.parts) ? descriptor.parts.map((part) => ({
    elemIdx: part?.elemIdx, gIdx: part?.gIdx, matrix: Float32Array.from(part?.matrix || []), rgba: part?.rgba
  })) : [];
  const payload = {
    algorithm: descriptor.algorithm,
    descriptorVersion: descriptor.descriptorVersion,
    indexVersion: descriptor.indexVersion,
    contentHash: descriptor.contentHash,
    lod: descriptor.lod,
    ids: descriptor.ids,
    sourceTriangles: descriptor.sourceTriangles,
    effectiveTriangles: descriptor.effectiveTriangles,
    elements: descriptor.elements,
    parts,
    meta: descriptor.meta,
    stats: descriptor.stats,
    coordinationMatrix: descriptor.coordinationMatrix,
    geometries
  };
  if (descriptor.chunk !== undefined) payload.chunk = descriptor.chunk;
  if (payload.chunk !== undefined) validateNwdBranchChunkPayload(payload);
  else validateNwdBranchPayload(payload);
  return payload;
}

export function decodeNwdBranchPayload(input, options = {}) {
  return decodeBranchBytes(input, options);
}

export function decodeNwdBranchChunkPayload(input, options = {}) {
  const payload = decodeBranchBytes(input, options);
  if (payload.chunk === undefined) throw invalidChunk('missing chunk envelope');
  return payload;
}

function invalidChunk(message) { return new TypeError('Invalid NWD branch chunk: ' + message); }

function validateChunkGeometry(geometry, refs, owned, geometryCount) {
  if (!geometry || typeof geometry !== 'object') throw invalidChunk('owned geometry');
  const gIdx = geometry.gIdx;
  if (!Number.isInteger(gIdx) || gIdx < 0 || gIdx >= geometryCount || owned.has(gIdx)) throw invalidChunk('owned geometry index');
  const mode = geometry.mode ?? null;
  if (mode !== null && mode !== 'lines' && mode !== 'points' && mode !== 'text') throw invalidChunk('geometry mode');
  const ref = refs.get(gIdx);
  if (!ref || ref.mode !== mode) throw invalidChunk('geometry reference mode');
  const positions = geometry.positions;
  if (!(positions instanceof Float32Array) || positions.length < 3 || positions.length % 3 !== 0) throw invalidChunk('positions');
  for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) throw invalidChunk('non-finite position');
  const normals = geometry.normals;
  if (mode === null) {
    if (!(normals instanceof Int8Array) || normals.length !== positions.length) throw invalidChunk('normals');
  } else if (normals !== null && normals !== undefined && !(normals instanceof Int8Array && normals.length === 0)) {
    throw invalidChunk('unexpected normals');
  }
  const indices = geometry.indices;
  if (!(indices instanceof Uint32Array)) throw invalidChunk('indices');
  if (indices.length !== ref.indices) throw invalidChunk('geometry reference index count');
  if (mode === null && indices.length % 3 !== 0) throw invalidChunk('index count');
  const vertexCount = positions.length / 3;
  for (let i = 0; i < indices.length; i++) if (indices[i] >= vertexCount) throw invalidChunk('index out of range');
  owned.add(gIdx);
}

// Validate one chunk page. A chunk is a contiguous window of new elements and
// parts plus the geometry entries it owns (first reference). Geometry arrays
// are stored once; later chunks reference them by global index.
export function validateNwdBranchChunkPayload(payload) {
  if (!payload || typeof payload !== 'object') throw invalidChunk('not an object');
  const { contentHash, algorithm, descriptorVersion, indexVersion, lod, chunk } = payload;
  if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) throw invalidChunk('content hash');
  if (typeof algorithm !== 'string' || !algorithm || algorithm.length > 120) throw invalidChunk('algorithm');
  if (!Number.isInteger(descriptorVersion) || descriptorVersion <= 0) throw invalidChunk('descriptor version');
  if (!Number.isInteger(indexVersion) || indexVersion <= 0) throw invalidChunk('index version');
  if (typeof lod !== 'number' || !Number.isFinite(lod) || lod < 0.05 || lod > 1) throw invalidChunk('LOD');
  if (!chunk || typeof chunk !== 'object' || Array.isArray(chunk)) throw invalidChunk('envelope');
  const { index, count, totalElements, totalParts, geometryCount, firstElement, elementCount,
    firstPart, partCount, sourceTriangles, effectiveTriangles, geometryRefs } = chunk;
  if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count < 1 || index >= count) throw invalidChunk('chunk index');
  if (!Number.isSafeInteger(totalElements) || totalElements < 1) throw invalidChunk('total elements');
  if (!Number.isSafeInteger(totalParts) || totalParts < 0) throw invalidChunk('total parts');
  if (!Number.isSafeInteger(geometryCount) || geometryCount < 0) throw invalidChunk('geometry count');
  if (!Number.isSafeInteger(firstElement) || firstElement < 0 || firstElement > totalElements) throw invalidChunk('first element');
  if (!Number.isSafeInteger(elementCount) || elementCount < 0 || firstElement + elementCount > totalElements) throw invalidChunk('element count');
  if (!Number.isSafeInteger(firstPart) || firstPart < 0 || firstPart > totalParts) throw invalidChunk('first part');
  if (!Number.isSafeInteger(partCount) || partCount < 0 || firstPart + partCount > totalParts) throw invalidChunk('part count');
  if (!Number.isSafeInteger(sourceTriangles) || sourceTriangles < 0) throw invalidChunk('source triangles');
  if (typeof effectiveTriangles !== 'number' || !Number.isFinite(effectiveTriangles) || effectiveTriangles < 0) throw invalidChunk('effective triangles');
  if (payload.sourceTriangles !== sourceTriangles) throw invalidChunk('source triangle total');
  if (payload.effectiveTriangles !== effectiveTriangles) throw invalidChunk('effective triangle total');
  const { ids, elements, parts, geometries, meta, stats, coordinationMatrix } = payload;
  if (!Array.isArray(geometryRefs)) throw invalidChunk('geometry references');
  const refs = new Map();
  for (const ref of geometryRefs) {
    if (!ref || typeof ref !== 'object') throw invalidChunk('geometry reference');
    const gIdx = ref.gIdx, indices = ref.indices;
    const mode = ref.mode ?? null;
    if (!Number.isInteger(gIdx) || gIdx < 0 || gIdx >= geometryCount || refs.has(gIdx)) throw invalidChunk('geometry reference index');
    if (mode !== null && mode !== 'lines' && mode !== 'points' && mode !== 'text') throw invalidChunk('geometry reference mode');
    if (!Number.isSafeInteger(indices) || indices < 0) throw invalidChunk('geometry reference index count');
    if (mode === null && indices % 3 !== 0) throw invalidChunk('geometry reference triangle count');
    refs.set(gIdx, { mode, indices });
  }
  if (!Array.isArray(ids) || ids.length !== elementCount) throw invalidChunk('element ids');
  const seenIds = new Set();
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id < 0 || seenIds.has(id)) throw invalidChunk('element id');
    seenIds.add(id);
  }
  if (!Array.isArray(elements) || elements.length !== elementCount) throw invalidChunk('elements');
  for (const entry of elements) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0] || typeof entry[1] !== 'string') {
      throw invalidChunk('element entry');
    }
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw invalidChunk('metadata');
  for (const [guid] of elements) {
    if (!Object.prototype.hasOwnProperty.call(meta, guid) || !meta[guid] || typeof meta[guid] !== 'object') {
      throw invalidChunk('missing element metadata');
    }
  }
  if (!Array.isArray(parts) || parts.length !== partCount) throw invalidChunk('parts');
  for (const part of parts) {
    if (!part || typeof part !== 'object') throw invalidChunk('part entry');
    if (!Number.isInteger(part.elemIdx) || part.elemIdx < 0 || part.elemIdx >= totalElements
        || part.elemIdx >= firstElement + elementCount) throw invalidChunk('part element index');
    if (!Number.isInteger(part.gIdx) || !refs.has(part.gIdx)) throw invalidChunk('part geometry index');
    if (!(part.matrix instanceof Float32Array) || part.matrix.length !== 16) throw invalidChunk('part matrix');
    for (const value of part.matrix) if (!Number.isFinite(value)) throw invalidChunk('non-finite matrix');
    if (!Number.isInteger(part.rgba) || part.rgba < 0 || part.rgba > 0xffffffff) throw invalidChunk('part colour');
  }
  if (!Array.isArray(geometries)) throw invalidChunk('geometries');
  const owned = new Set();
  for (const geometry of geometries) validateChunkGeometry(geometry, refs, owned, geometryCount);
  const referenced = new Set(parts.map((part) => part.gIdx));
  for (const gIdx of owned) if (!referenced.has(gIdx)) throw invalidChunk('unreferenced geometry');
  let rendered = 0;
  for (const part of parts) {
    const ref = refs.get(part.gIdx);
    if (ref.mode === null) rendered += ref.indices / 3;
  }
  if (rendered !== effectiveTriangles) throw invalidChunk('rendered triangle count');
  if (!stats || typeof stats !== 'object') throw invalidChunk('stats');
  if (stats.elements !== elementCount || stats.geometries !== geometries.length
      || stats.parts !== partCount || stats.triangles !== sourceTriangles) throw invalidChunk('stats counts');
  if (!Array.isArray(coordinationMatrix) || coordinationMatrix.length !== 16
      || coordinationMatrix.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw invalidChunk('coordination matrix');
  }
  return payload;
}

export function nwdBranchSourceCosts(payload) {
  if (!payload || !Array.isArray(payload.sourceCosts) || payload.sourceCosts.length !== payload.ids.length) return null;
  let sum = 0;
  for (const value of payload.sourceCosts) {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    sum += value;
  }
  return sum === payload.sourceTriangles ? payload.sourceCosts : null;
}

function metaCost(payload, e) {
  let bytes = 96 + encoder.encode(String(payload.ids[e])).length;
  try { bytes += encoder.encode(JSON.stringify([payload.elements[e][0], payload.elements[e][1]])).length; } catch { bytes += 256; }
  try { bytes += encoder.encode(JSON.stringify(payload.meta[payload.elements[e][0]])).length; } catch { bytes += 4096; }
  return bytes;
}

function alignGeometryBytes(geometry) {
  return align4(geometry.positions.byteLength) + align4(geometry.normals ? geometry.normals.byteLength : 0)
    + align4(geometry.indices.byteLength);
}

// Split a whole validated payload into element/byte-bounded chunk payloads.
// Elements stay ordered and are never reordered; only an element larger than
// the byte budget is divided, with its metadata kept in the chunk that first
// introduces it. Because every geometry belongs to the chunk holding its first
// referencing part, a later chunk only references geometry already emitted by
// an earlier chunk and the chunks can be validated sequentially.
export function splitNwdBranchChunks(payload, {
  chunkBytes = NWD_BRANCH_CHUNK_BYTES, maxChunks = NWD_BRANCH_MAX_CHUNKS
} = {}) {
  validateNwdBranchPayload(payload);
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 512) throw new TypeError('NWD branch chunk byte budget is invalid.');
  if (!Number.isSafeInteger(maxChunks) || maxChunks < 1) throw new TypeError('NWD branch chunk limit is invalid.');
  const sourceCosts = nwdBranchSourceCosts(payload);
  if (!sourceCosts) throw new TypeError('NWD branch source costs are required for chunked storage.');
  const totalElements = payload.ids.length;
  const partsByElement = Array.from({ length: totalElements }, () => []);
  for (const part of payload.parts) partsByElement[part.elemIdx].push(part);
  const geometryCost = payload.geometries.map((geometry) => alignGeometryBytes(geometry) + 192);
  const elementCost = payload.ids.map((_, e) => metaCost(payload, e));
  const refs = payload.geometries.map((geometry) => ({
    mode: geometry.mode ?? null, indices: geometry.indices.length,
    triangles: (geometry.mode ?? null) === null ? geometry.indices.length / 3 : 0
  }));
  const chunks = [];
  const ownedBy = new Map();
  let cur = null, introduced = 0, partCursor = 0;
  const newChunk = () => ({
    firstElement: introduced, firstPart: partCursor, elementCount: 0, ids: [], elements: [], meta: {},
    parts: [], owned: [], refs: new Map(), sourceTriangles: 0, effectiveTriangles: 0, cost: 1024
  });
  const flush = () => {
    if (cur && (cur.elementCount || cur.parts.length)) chunks.push(cur);
    cur = null;
  };
  for (let e = 0; e < totalElements; e++) {
    const eParts = partsByElement[e];
    if (!eParts.length) {
      if (cur && cur.cost + elementCost[e] > chunkBytes) flush();
      if (!cur) cur = newChunk();
      cur.ids.push(payload.ids[e]);
      cur.elements.push(payload.elements[e]);
      cur.meta[payload.elements[e][0]] = payload.meta[payload.elements[e][0]];
      cur.elementCount++;
      cur.sourceTriangles += sourceCosts[e];
      cur.cost += elementCost[e];
      introduced++;
      continue;
    }
    for (let k = 0; k < eParts.length; k++) {
      const part = eParts[k];
      const g = part.gIdx;
      const add = 512 + (ownedBy.has(g) ? 0 : geometryCost[g])
        + (cur && cur.refs.has(g) ? 0 : 96) + (k === 0 ? elementCost[e] : 0);
      if (cur && cur.cost + add > chunkBytes) flush();
      if (!cur) cur = newChunk();
      if (k === 0) {
        cur.ids.push(payload.ids[e]);
        cur.elements.push(payload.elements[e]);
        cur.meta[payload.elements[e][0]] = payload.meta[payload.elements[e][0]];
        cur.elementCount++;
        cur.sourceTriangles += sourceCosts[e];
        introduced++;
      }
      if (!cur.refs.has(g)) cur.refs.set(g, { gIdx: g, mode: refs[g].mode, indices: refs[g].indices });
      if (!ownedBy.has(g)) { ownedBy.set(g, cur); cur.owned.push(g); }
      cur.parts.push(part);
      cur.effectiveTriangles += refs[g].triangles;
      partCursor++;
      cur.cost += add;
    }
  }
  flush();
  if (!chunks.length || introduced !== totalElements) throw new TypeError('NWD branch chunk split did not cover the selection.');
  if (chunks.length > maxChunks) {
    const error = new Error('NWD branch needs too many chunks for the configured limit.');
    error.code = 'NWD_BRANCH_TOO_MANY_CHUNKS';
    throw error;
  }
  const identity = {
    contentHash: payload.contentHash, algorithm: payload.algorithm,
    descriptorVersion: payload.descriptorVersion, indexVersion: payload.indexVersion, lod: payload.lod
  };
  return chunks.map((entry, index) => ({
    ...identity,
    chunk: {
      index, count: chunks.length,
      totalElements, totalParts: partCursor, geometryCount: payload.geometries.length,
      firstElement: entry.firstElement, elementCount: entry.elementCount,
      firstPart: entry.firstPart, partCount: entry.parts.length,
      sourceTriangles: entry.sourceTriangles, effectiveTriangles: entry.effectiveTriangles,
      geometryRefs: [...entry.refs.values()]
    },
    ids: entry.ids.slice(),
    elements: entry.elements.map(([guid, cls]) => [guid, cls]),
    meta: { ...entry.meta },
    parts: entry.parts,
    geometries: entry.owned.map((gIdx) => {
      const geometry = payload.geometries[gIdx];
      return { gIdx, mode: geometry.mode ?? null, positions: geometry.positions, normals: geometry.normals, indices: geometry.indices };
    }),
    stats: {
      elements: entry.elementCount, geometries: entry.owned.length,
      parts: entry.parts.length, triangles: entry.sourceTriangles
    },
    sourceTriangles: entry.sourceTriangles,
    effectiveTriangles: entry.effectiveTriangles,
    coordinationMatrix: [...payload.coordinationMatrix]
  }));
}

// Rebuild the exact whole-branch payload from ordered, already decoded chunks
// and run the normal whole-payload validator on the result. Forward geometry
// references, missing geometry, cost drift and identity drift are rejected.
export function mergeNwdBranchChunks(chunks, { ids: expectedIds = null, guids: expectedGuids = null, sourceCosts = null } = {}) {
  if (!Array.isArray(chunks) || !chunks.length) throw invalidChunk('missing chunks');
  validateNwdBranchChunkPayload(chunks[0]);
  const first = chunks[0];
  const head = first.chunk;
  const count = head.count;
  if (chunks.length !== count) throw invalidChunk('chunk count mismatch');
  if (expectedIds && expectedIds.length !== head.totalElements) throw invalidChunk('expected element count');
  if (expectedGuids && expectedGuids.length !== head.totalElements) throw invalidChunk('expected guid count');
  const ids = [], elements = [], parts = [], meta = {};
  const geometries = new Array(head.geometryCount);
  let sourceTriangles = 0, effectiveTriangles = 0, nextElement = 0, nextPart = 0;
  for (let i = 0; i < count; i++) {
    const chunk = chunks[i];
    validateNwdBranchChunkPayload(chunk);
    const c = chunk.chunk;
    if (c.index !== i || c.count !== count) throw invalidChunk('chunk order');
    if (chunk.contentHash !== first.contentHash || chunk.algorithm !== first.algorithm
        || chunk.descriptorVersion !== first.descriptorVersion || chunk.indexVersion !== first.indexVersion
        || chunk.lod !== first.lod) throw invalidChunk('chunk identity drift');
    if (c.totalElements !== head.totalElements || c.totalParts !== head.totalParts
        || c.geometryCount !== head.geometryCount) throw invalidChunk('chunk totals drift');
    if (c.firstElement !== nextElement || c.firstPart !== nextPart) throw invalidChunk('chunk coverage gap');
    const owned = new Map(chunk.geometries.map((geometry) => [geometry.gIdx, geometry]));
    for (const ref of c.geometryRefs) {
      const geometry = owned.get(ref.gIdx) || geometries[ref.gIdx];
      if (!geometry) throw invalidChunk('geometry referenced before it is stored');
      if ((geometry.mode ?? null) !== ref.mode || geometry.indices.length !== ref.indices) throw invalidChunk('geometry reference mismatch');
    }
    for (const geometry of chunk.geometries) {
      if (geometries[geometry.gIdx]) throw invalidChunk('duplicate geometry ownership');
      geometries[geometry.gIdx] = {
        mode: geometry.mode ?? null, positions: geometry.positions, normals: geometry.normals, indices: geometry.indices
      };
    }
    ids.push(...chunk.ids);
    elements.push(...chunk.elements);
    Object.assign(meta, chunk.meta);
    for (const part of chunk.parts) parts.push({ elemIdx: part.elemIdx, gIdx: part.gIdx, matrix: part.matrix, rgba: part.rgba });
    sourceTriangles += c.sourceTriangles;
    effectiveTriangles += c.effectiveTriangles;
    nextElement += c.elementCount;
    nextPart += c.partCount;
  }
  if (nextElement !== head.totalElements || nextPart !== head.totalParts) throw invalidChunk('chunk coverage is incomplete');
  if (geometries.some((geometry) => !geometry)) throw invalidChunk('geometry data is incomplete');
  const coordinationMatrix = first.coordinationMatrix;
  for (let i = 1; i < count; i++) {
    for (let k = 0; k < 16; k++) {
      if (chunks[i].coordinationMatrix[k] !== coordinationMatrix[k]) throw invalidChunk('coordination matrix drift');
    }
  }
  const payload = {
    contentHash: first.contentHash, algorithm: first.algorithm,
    descriptorVersion: first.descriptorVersion, indexVersion: first.indexVersion, lod: first.lod,
    ids, sourceTriangles, effectiveTriangles, elements, parts, meta,
    stats: { elements: head.totalElements, geometries: head.geometryCount, parts: head.totalParts, triangles: sourceTriangles },
    coordinationMatrix: [...coordinationMatrix], geometries
  };
  validateNwdBranchPayload(payload);
  if (expectedIds && !sameIds(payload.ids, expectedIds)) throw invalidChunk('ordered element ids');
  if (expectedGuids && !sameIds(payload.elements.map(([guid]) => guid), expectedGuids)) throw invalidChunk('ordered element guids');
  if (sourceCosts) {
    if (!Array.isArray(sourceCosts) || sourceCosts.length !== payload.ids.length) throw invalidChunk('source costs');
    let sum = 0;
    for (const value of sourceCosts) {
      if (!Number.isSafeInteger(value) || value < 0) throw invalidChunk('source costs');
      sum += value;
    }
    if (sum !== payload.sourceTriangles) throw invalidChunk('source cost total');
  }
  return payload;
}


function emptyManifest() { return { format: NWD_BRANCH_CACHE_FORMAT, version: NWD_BRANCH_CACHE_VERSION, entries: {} }; }

function validManifestEntry(key, entry) {
  if (!KEY_RE.test(key) || !entry || typeof entry !== 'object') return null;
  if (entry.kind !== undefined && entry.kind !== 'page') return null;
  if (typeof entry.file !== 'string') return null;
  const match = FILE_RE.exec(entry.file);
  if (!match || match[1] !== key) return null;
  const { bytes, payloadBytes, sha256, contentHash, algorithm, descriptorVersion, indexVersion,
    lod, sourceTriangles, effectiveTriangles, elementCount, savedAt, usedAt } = entry;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(payloadBytes) || payloadBytes <= 0) return null;
  if (typeof sha256 !== 'string' || !HASH_RE.test(sha256)) return null;
  if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) return null;
  if (typeof algorithm !== 'string' || !algorithm || algorithm.length > 120) return null;
  if (!Number.isInteger(descriptorVersion) || descriptorVersion <= 0) return null;
  if (!Number.isInteger(indexVersion) || indexVersion <= 0) return null;
  if (typeof lod !== 'number' || !Number.isFinite(lod) || lod < 0.05 || lod > 1) return null;
  if (!Number.isSafeInteger(sourceTriangles) || sourceTriangles < 0) return null;
  if (typeof effectiveTriangles !== 'number' || !Number.isFinite(effectiveTriangles) || effectiveTriangles < 0) return null;
  if (!Number.isSafeInteger(elementCount) || elementCount <= 0) return null;
  if (!Number.isFinite(savedAt) || !Number.isFinite(usedAt)) return null;
  return { file: entry.file, bytes, payloadBytes, sha256, contentHash, algorithm, descriptorVersion,
    indexVersion, lod, sourceTriangles, effectiveTriangles, elementCount, savedAt, usedAt };
}

function validChunkFile(key, file, index) {
  if (typeof file !== 'string') return false;
  const match = CHUNK_FILE_RE.exec(file);
  if (!match || match[1] !== key) return false;
  return Number(match[3]) === index;
}

function validChunkDescriptor(key, raw, index, requireFile) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { file, firstElement, elementCount, firstPart, partCount, ownedGeometries, bytes, payloadBytes,
    sha256, sourceTriangles, effectiveTriangles, idsDigest, guidsDigest } = raw;
  if (raw.index !== index || !Number.isSafeInteger(firstElement) || firstElement < 0) return null;
  if (!Number.isSafeInteger(elementCount) || elementCount < 0) return null;
  if (!Number.isSafeInteger(firstPart) || firstPart < 0) return null;
  if (!Number.isSafeInteger(partCount) || partCount < 0) return null;
  if (!Number.isSafeInteger(ownedGeometries) || ownedGeometries < 0) return null;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(payloadBytes) || payloadBytes <= 0) return null;
  if (typeof sha256 !== 'string' || !HASH_RE.test(sha256)) return null;
  if (typeof idsDigest !== 'string' || !HASH_RE.test(idsDigest)) return null;
  if (typeof guidsDigest !== 'string' || !HASH_RE.test(guidsDigest)) return null;
  if (!Number.isSafeInteger(sourceTriangles) || sourceTriangles < 0) return null;
  if (typeof effectiveTriangles !== 'number' || !Number.isFinite(effectiveTriangles) || effectiveTriangles < 0) return null;
  if (requireFile || file !== undefined) { if (!validChunkFile(key, file, index)) return null; }
  return { index, file, firstElement, elementCount, firstPart, partCount, ownedGeometries, bytes, payloadBytes,
    sha256, sourceTriangles, effectiveTriangles, idsDigest, guidsDigest };
}

// A chunked entry aggregates independently compressed chunk pages. Its bytes
// are the sum of the chunk files, and one entry still occupies one LRU slot.
// `sha256` covers the ordered chunk digests, binding the whole branch plan.
function validChunkedManifestEntry(key, entry, { requireFile = true } = {}) {
  if (!KEY_RE.test(key) || !entry || typeof entry !== 'object' || entry.kind !== 'chunked') return null;
  const { bytes, payloadBytes, sha256, contentHash, algorithm, descriptorVersion, indexVersion, lod,
    sourceTriangles, effectiveTriangles, elementCount, geometryCount, partCount, savedAt, usedAt,
    chunkCount, stats } = entry;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(payloadBytes) || payloadBytes <= 0) return null;
  if (typeof sha256 !== 'string' || !HASH_RE.test(sha256)) return null;
  if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) return null;
  if (typeof algorithm !== 'string' || !algorithm || algorithm.length > 120) return null;
  if (!Number.isInteger(descriptorVersion) || descriptorVersion <= 0) return null;
  if (!Number.isInteger(indexVersion) || indexVersion <= 0) return null;
  if (typeof lod !== 'number' || !Number.isFinite(lod) || lod < 0.05 || lod > 1) return null;
  if (!Number.isSafeInteger(sourceTriangles) || sourceTriangles < 0) return null;
  if (typeof effectiveTriangles !== 'number' || !Number.isFinite(effectiveTriangles) || effectiveTriangles < 0) return null;
  if (!Number.isSafeInteger(elementCount) || elementCount <= 0) return null;
  if (!Number.isSafeInteger(geometryCount) || geometryCount <= 0) return null;
  if (!Number.isSafeInteger(partCount) || partCount < 0) return null;
  if (!Number.isFinite(savedAt) || !Number.isFinite(usedAt)) return null;
  if (!Number.isSafeInteger(chunkCount) || chunkCount < 1 || chunkCount > 256) return null;
  if (!Array.isArray(entry.chunks) || entry.chunks.length !== chunkCount) return null;
  if (!stats || typeof stats !== 'object' || stats.elements !== elementCount || stats.geometries !== geometryCount
      || stats.parts !== partCount || stats.triangles !== sourceTriangles) return null;
  const chunks = [];
  let totalElements = 0, totalParts = 0, totalOwned = 0, totalSource = 0, totalEffective = 0, totalBytes = 0, totalPayload = 0;
  for (let i = 0; i < entry.chunks.length; i++) {
    const chunk = validChunkDescriptor(key, entry.chunks[i], i, requireFile);
    if (!chunk || chunk.firstElement !== totalElements || chunk.firstPart !== totalParts) return null;
    totalElements += chunk.elementCount;
    totalParts += chunk.partCount;
    totalOwned += chunk.ownedGeometries;
    totalSource += chunk.sourceTriangles;
    totalEffective += chunk.effectiveTriangles;
    totalBytes += chunk.bytes;
    totalPayload += chunk.payloadBytes;
    chunks.push(chunk);
  }
  if (totalElements !== elementCount || totalParts !== partCount || totalOwned !== geometryCount) return null;
  if (totalSource !== sourceTriangles || totalEffective !== effectiveTriangles) return null;
  if (totalBytes !== bytes || totalPayload !== payloadBytes) return null;
  return { kind: 'chunked', bytes, payloadBytes, sha256, contentHash, algorithm, descriptorVersion,
    indexVersion, lod, sourceTriangles, effectiveTriangles, elementCount, geometryCount, partCount,
    stats: { elements: elementCount, geometries: geometryCount, parts: partCount, triangles: sourceTriangles },
    chunkCount, chunks, savedAt, usedAt };
}

async function readFolderManifest(dir) {
  let text;
  try {
    const file = await (await dir.getFileHandle(MANIFEST_FILE)).getFile();
    if (file.size > MAX_MANIFEST_BYTES) return { manifest: emptyManifest(), changed: true };
    text = await file.text();
  } catch (error) {
    if (MISSING_ERRORS.has(error?.name)) return { manifest: emptyManifest(), changed: false };
    return { manifest: emptyManifest(), changed: true };
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { manifest: emptyManifest(), changed: true }; }
  if (!parsed || parsed.format !== NWD_BRANCH_CACHE_FORMAT || parsed.version !== NWD_BRANCH_CACHE_VERSION
      || !parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
    return { manifest: emptyManifest(), changed: true };
  }
  const entries = {};
  let changed = false;
  for (const [key, raw] of Object.entries(parsed.entries)) {
    const entry = raw?.kind === 'chunked'
      ? validChunkedManifestEntry(key, raw, { requireFile: true })
      : validManifestEntry(key, raw);
    if (entry) entries[key] = entry; else changed = true;
  }
  return { manifest: { format: NWD_BRANCH_CACHE_FORMAT, version: NWD_BRANCH_CACHE_VERSION, entries }, changed };
}

async function writeFileAtomic(dir, name, data) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    try { await writable.abort(); } catch {}
    throw error;
  }
}

async function writeFolderManifest(dir, manifest) {
  const bytes = encoder.encode(JSON.stringify(manifest));
  if (bytes.byteLength > MAX_MANIFEST_BYTES) throw new Error('NWD branch cache manifest is too large.');
  await writeFileAtomic(dir, MANIFEST_FILE, bytes);
}

async function getBranchDir(folder, create) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle(NWD_BRANCH_CACHE_DIR, { create });
}

const folderQueues = new WeakMap();
function withFolderLock(folder, task) {
  const previous = folderQueues.get(folder) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  folderQueues.set(folder, next.catch(() => {}));
  return next;
}

function randomId() {
  return globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 14)}`;
}

async function gzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return await new Response(stream).blob();
}

async function gunzipBounded(blob, maxBytes) {
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error('NWD branch payload exceeds the configured limit.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

function entryMatchesIdentity(entry, identity) {
  return entry.contentHash === identity.contentHash && entry.algorithm === identity.algorithm
    && entry.descriptorVersion === identity.descriptorVersion && entry.indexVersion === identity.indexVersion
    && entry.lod === identity.lod;
}

function payloadMatchesIdentity(payload, identity, entry) {
  return payload.contentHash === identity.contentHash && payload.algorithm === identity.algorithm
    && payload.descriptorVersion === identity.descriptorVersion && payload.indexVersion === identity.indexVersion
    && payload.lod === identity.lod && sameIds(payload.ids, identity.ids)
    && payload.sourceTriangles === entry.sourceTriangles
    && payload.effectiveTriangles === entry.effectiveTriangles
    && payload.elements.length === entry.elementCount;
}


function chunkEntryFiles(entry) {
  return entry.kind === 'chunked' ? entry.chunks.map((chunk) => chunk.file).filter(Boolean) : [entry.file];
}

async function nwdChunkDigests(chunk) {
  return {
    idsDigest: await sha256Hex(NWD_BRANCH_CHUNK_IDS_DOMAIN + chunk.ids.join(',')),
    guidsDigest: await sha256Hex(NWD_BRANCH_CHUNK_GUIDS_DOMAIN + chunk.elements.map(([guid]) => guid).join('\n'))
  };
}

// Per-chunk plan validation: identity, versions, effective LOD, the ordered
// element id/guid slice for this chunk and its source cost must match the live
// plan (request) as well as the committed manifest descriptor.
async function validateChunkAgainstManifest({ chunk, descriptor, entry, identity, request, index }) {
  const c = chunk.chunk;
  if (chunk.contentHash !== identity.contentHash || chunk.algorithm !== identity.algorithm
      || chunk.descriptorVersion !== identity.descriptorVersion || chunk.indexVersion !== identity.indexVersion
      || chunk.lod !== identity.lod) throw new Error('NWD branch chunk identity mismatch.');
  if (descriptor.index !== index || c.index !== index || c.count !== entry.chunkCount) throw new Error('NWD branch chunk order mismatch.');
  if (c.firstElement !== descriptor.firstElement || c.elementCount !== descriptor.elementCount
      || c.firstPart !== descriptor.firstPart || c.partCount !== descriptor.partCount) throw new Error('NWD branch chunk range mismatch.');
  if (c.totalElements !== entry.elementCount || c.totalParts !== entry.partCount
      || c.geometryCount !== entry.geometryCount) throw new Error('NWD branch chunk totals mismatch.');
  if (chunk.geometries.length !== descriptor.ownedGeometries) throw new Error('NWD branch chunk geometry ownership mismatch.');
  if (chunk.sourceTriangles !== descriptor.sourceTriangles || chunk.effectiveTriangles !== descriptor.effectiveTriangles
      || c.sourceTriangles !== descriptor.sourceTriangles || c.effectiveTriangles !== descriptor.effectiveTriangles) {
    throw new Error('NWD branch chunk cost mismatch.');
  }
  const expectedIds = identity.ids.slice(descriptor.firstElement, descriptor.firstElement + descriptor.elementCount);
  if (!sameIds(chunk.ids, expectedIds)) throw new Error('NWD branch chunk ordered ids mismatch.');
  if (expectedIds.length !== descriptor.elementCount) throw new Error('NWD branch chunk plan length mismatch.');
  const digests = await nwdChunkDigests(chunk);
  if (digests.idsDigest !== descriptor.idsDigest) throw new Error('NWD branch chunk ids digest mismatch.');
  if (digests.guidsDigest !== descriptor.guidsDigest) throw new Error('NWD branch chunk guids digest mismatch.');
  if (Array.isArray(request.guids)) {
    if (request.guids.length !== identity.ids.length) throw new Error('NWD branch plan guid length mismatch.');
    const guids = chunk.elements.map(([guid]) => guid);
    if (!sameIds(guids, request.guids.slice(descriptor.firstElement, descriptor.firstElement + descriptor.elementCount))) {
      throw new Error('NWD branch chunk ordered guids mismatch.');
    }
  }
  if (Array.isArray(request.sourceCosts)) {
    if (request.sourceCosts.length !== identity.ids.length) throw new Error('NWD branch plan source cost length mismatch.');
    let expected = 0;
    for (let i = descriptor.firstElement; i < descriptor.firstElement + descriptor.elementCount; i++) expected += request.sourceCosts[i];
    if (expected !== descriptor.sourceTriangles) throw new Error('NWD branch chunk source cost mismatch.');
  }
}

// Read, validate and merge every chunk of a committed chunked entry. Each
// chunk is decoded and validated in order, so at most one compressed and one
// decoded chunk page is added to the working set at a time.
async function loadChunkedBranch({ entry, identity, request = {}, readChunk, maxPayloadBytes, maxChunkedPayloadBytes }) {
  if (entry.kind !== 'chunked' || !Array.isArray(entry.chunks) || !entry.chunks.length
      || entry.chunks.length !== entry.chunkCount) throw new Error('NWD branch chunk manifest is incomplete.');
  if (!entryMatchesIdentity(entry, identity)) throw new Error('NWD branch chunk identity mismatch.');
  if (entry.payloadBytes > maxChunkedPayloadBytes) throw new Error('NWD branch chunked payload exceeds the configured limit.');
  if (entry.chunks.some((chunk) => chunk.payloadBytes > maxPayloadBytes)) throw new Error('NWD branch chunk exceeds the configured payload limit.');
  const wholeDigest = await sha256Hex(entry.chunks.map((chunk) => chunk.sha256).join('\n'));
  if (wholeDigest !== entry.sha256) throw new Error('NWD branch chunk set digest mismatch.');
  const chunks = [];
  for (let i = 0; i < entry.chunks.length; i++) {
    const descriptor = entry.chunks[i];
    if (descriptor.index !== i) throw new Error('NWD branch chunk order is invalid.');
    const compressed = await readChunk(descriptor, i);
    if (!(compressed instanceof Uint8Array) || compressed.byteLength !== descriptor.bytes) {
      throw new Error('NWD branch chunk size mismatch.');
    }
    if (await sha256Hex(compressed) !== descriptor.sha256) throw new Error('NWD branch chunk digest mismatch.');
    const uncompressed = await gunzipBounded(new Blob([compressed]), maxPayloadBytes);
    if (uncompressed.byteLength !== descriptor.payloadBytes) throw new Error('NWD branch chunk payload size mismatch.');
    const chunk = decodeNwdBranchChunkPayload(uncompressed, { maxBytes: maxPayloadBytes });
    await validateChunkAgainstManifest({ chunk, descriptor, entry, identity, request, index: i });
    chunks.push(chunk);
  }
  const payload = mergeNwdBranchChunks(chunks, {
    ids: identity.ids,
    guids: Array.isArray(request.guids) ? request.guids : null,
    sourceCosts: Array.isArray(request.sourceCosts) ? request.sourceCosts : null
  });
  if (payload.sourceTriangles !== entry.sourceTriangles || payload.effectiveTriangles !== entry.effectiveTriangles) {
    throw new Error('NWD branch whole cost mismatch.');
  }
  const stats = entry.stats;
  if (!stats || payload.stats.elements !== entry.elementCount || payload.stats.geometries !== entry.geometryCount
      || payload.stats.parts !== entry.partCount || payload.stats.triangles !== entry.sourceTriangles) {
    throw new Error('NWD branch whole stats mismatch.');
  }
  if (request.sourceTriangles != null && payload.sourceTriangles !== request.sourceTriangles) throw new Error('NWD branch source cost mismatch.');
  if (request.effectiveTriangles != null && payload.effectiveTriangles !== request.effectiveTriangles) throw new Error('NWD branch effective cost mismatch.');
  return payload;
}

async function pruneFolderLocked(dir, {
  budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes = NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES,
  orphanAgeMs, now, keepContentHash = null, keepKeys = []
}) {
  const state = await readFolderManifest(dir);
  const manifest = state.manifest;
  let changed = state.changed;
  const removed = [];
  const removedFiles = [];
  const removeFile = async (name) => {
    if (typeof name !== 'string' || !FILE_RE.test(name)) return;
    try { await dir.removeEntry(name); removedFiles.push(name); } catch {}
  };
  const removeEntryFiles = async (entry) => {
    for (const name of new Set(chunkEntryFiles(entry))) await removeFile(name);
  };
  const entryFilesValid = async (entry) => {
    if (entry.kind === 'chunked') {
      if (entry.payloadBytes > maxChunkedPayloadBytes) return false;
      if (entry.chunks.some((chunk) => chunk.payloadBytes > maxPayloadBytes)) return false;
      for (const chunk of entry.chunks) {
        try {
          const file = await (await dir.getFileHandle(chunk.file)).getFile();
          if (!(file instanceof Blob) || file.size !== chunk.bytes) return false;
        } catch { return false; }
      }
      return true;
    }
    if (entry.payloadBytes > maxPayloadBytes) return false;
    try {
      const file = await (await dir.getFileHandle(entry.file)).getFile();
      return Boolean(file) && file.size === entry.bytes;
    } catch { return false; }
  };
  for (const key of Object.keys(manifest.entries)) {
    const entry = manifest.entries[key];
    let valid = entry.bytes <= budget && (!keepContentHash || entry.contentHash === keepContentHash);
    if (valid) valid = await entryFilesValid(entry);
    if (!valid) {
      delete manifest.entries[key];
      changed = true;
      removed.push(key);
      await removeEntryFiles(entry);
    }
  }
  const keep = new Set((keepKeys || []).filter((key) => manifest.entries[key]));
  const keys = Object.keys(manifest.entries);
  const fixed = [...keep];
  let bytes = 0;
  for (const key of fixed) bytes += manifest.entries[key].bytes;
  let slots = Math.max(0, maxEntries - fixed.length);
  const candidates = keys.filter((key) => !keep.has(key)).sort((a, b) =>
    (manifest.entries[b].usedAt - manifest.entries[a].usedAt)
    || (manifest.entries[b].savedAt - manifest.entries[a].savedAt) || a.localeCompare(b));
  const kept = [...fixed];
  for (const key of candidates) {
    const entry = manifest.entries[key];
    if (slots > 0 && bytes + entry.bytes <= budget) {
      kept.push(key);
      bytes += entry.bytes;
      slots--;
    } else {
      delete manifest.entries[key];
      changed = true;
      removed.push(key);
      await removeEntryFiles(entry);
    }
  }
  const referenced = new Set();
  for (const entry of Object.values(manifest.entries)) for (const name of chunkEntryFiles(entry)) referenced.add(name);
  try {
    for await (const [name, handle] of dir.entries()) {
      if (handle?.kind !== 'file' || name === MANIFEST_FILE || referenced.has(name)) continue;
      if (!FILE_RE.test(name)) continue;
      let modified = 0;
      try { modified = Number((await handle.getFile()).lastModified) || 0; } catch {}
      if (now - modified >= orphanAgeMs) {
        try { await dir.removeEntry(name); removedFiles.push(name); } catch {}
      }
    }
  } catch { /* a partial scan still prunes what it read */ }
  if (changed) {
    try { await writeFolderManifest(dir, manifest); } catch { /* retried on the next store/prune */ }
  }
  return { kept: kept.sort(), removed, removedFiles, bytes };
}

export async function pruneNwdBranchCache(folder, options = {}) {
  if (!isFolder(folder)) return { kept: [], removed: [], removedFiles: [], bytes: 0 };
  const {
    budget = NWD_BRANCH_CACHE_BUDGET, maxEntries = NWD_BRANCH_CACHE_ENTRIES,
    maxPayloadBytes = NWD_BRANCH_MAX_PAYLOAD_BYTES,
    maxChunkedPayloadBytes = NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES,
    orphanAgeMs = NWD_BRANCH_ORPHAN_AGE_MS,
    now = Date.now(), keepContentHash = null, keepKeys = []
  } = options;
  return await withFolderLock(folder, async () => {
    let dir;
    try { dir = await getBranchDir(folder, false); } catch { return { kept: [], removed: [], removedFiles: [], bytes: 0 }; }
    return await pruneFolderLocked(dir, { budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, orphanAgeMs, now, keepContentHash, keepKeys });
  });
}

function folderBackend(folder, { budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, orphanAgeMs, clock, chunkBytes, maxChunks, forceChunked }) {
  const metrics = { hits: 0, misses: 0, writes: 0, corrupt: 0, rejected: 0, skipped: 0, pruned: 0, reusedBytes: 0, writtenBytes: 0 };
  return {
    kind: 'folder',
    folder,
    metrics,
    async hasEntries(contentHash) {
      if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) return false;
      let dir;
      try { dir = await getBranchDir(folder, false); } catch { return false; }
      const state = await readFolderManifest(dir);
      return Object.values(state.manifest.entries).some((entry) => entry.contentHash === contentHash);
    },
    async read(request) {
      let identity, key;
      try { identity = branchIdentity(request); key = await nwdBranchKey(identity); }
      catch { metrics.rejected++; return null; }
      return await withFolderLock(folder, async () => {
        let dir;
        try { dir = await getBranchDir(folder, false); } catch { metrics.misses++; return null; }
        const state = await readFolderManifest(dir);
        const manifest = state.manifest;
        let changed = state.changed;
        const entry = manifest.entries[key];
        if (!entry) {
          metrics.misses++;
          if (changed) { try { await writeFolderManifest(dir, manifest); } catch {} }
          return null;
        }
        const drop = async () => {
          delete manifest.entries[key];
          for (const name of new Set(chunkEntryFiles(entry))) { try { await dir.removeEntry(name); } catch {} }
          try { await writeFolderManifest(dir, manifest); } catch {}
          metrics.corrupt++;
          return null;
        };
        if (entry.kind === 'chunked') {
          if (!entryMatchesIdentity(entry, identity) || entry.bytes > budget) return await drop();
          try {
            const payload = await loadChunkedBranch({
              entry, identity, request, maxPayloadBytes, maxChunkedPayloadBytes,
              readChunk: async (descriptor) => {
                const file = await (await dir.getFileHandle(descriptor.file)).getFile();
                if (!(file instanceof Blob) || file.size !== descriptor.bytes) throw new Error('NWD branch chunk size mismatch.');
                return new Uint8Array(await file.arrayBuffer());
              }
            });
            manifest.entries[key] = { ...entry, usedAt: clock() };
            try { await writeFolderManifest(dir, manifest); } catch {}
            metrics.hits++;
            metrics.reusedBytes += entry.payloadBytes;
            return payload;
          } catch { return await drop(); }
        }
        if (!entryMatchesIdentity(entry, identity) || entry.bytes > budget || entry.payloadBytes > maxPayloadBytes) return await drop();
        let file;
        try { file = await (await dir.getFileHandle(entry.file)).getFile(); } catch { return await drop(); }
        if (!(file instanceof Blob) || file.size !== entry.bytes) return await drop();
        try {
          const compressed = new Uint8Array(await file.arrayBuffer());
          if (await sha256Hex(compressed) !== entry.sha256) return await drop();
          const uncompressed = await gunzipBounded(new Blob([compressed]), maxPayloadBytes);
          if (uncompressed.byteLength !== entry.payloadBytes) return await drop();
          const payload = decodeNwdBranchPayload(uncompressed, { maxBytes: maxPayloadBytes });
          if (!payloadMatchesIdentity(payload, identity, entry)) return await drop();
          manifest.entries[key] = { ...entry, usedAt: clock() };
          try { await writeFolderManifest(dir, manifest); } catch {}
          metrics.hits++;
          metrics.reusedBytes += entry.payloadBytes;
          return payload;
        } catch {
          return await drop();
        }
      });
    },
    async store(payload) {
      let encoded, key;
      try {
        encoded = encodeNwdBranchPayload(payload, { maxBytes: maxPayloadBytes });
        if (!encoded) { metrics.skipped++; return false; }
        key = await nwdBranchKey(payload);
      } catch { metrics.rejected++; return false; }
      let compressed;
      try { compressed = await gzipBytes(encoded); } catch { metrics.skipped++; return false; }
      if (compressed.size > budget) { metrics.skipped++; return false; }
      let digest;
      try { digest = await sha256Hex(new Uint8Array(await compressed.arrayBuffer())); } catch { metrics.skipped++; return false; }
      return await withFolderLock(folder, async () => {
        let dir;
        try { dir = await getBranchDir(folder, true); } catch { metrics.skipped++; return false; }
        const fileName = `branch-${key}-${randomId()}.bin.gz`;
        try {
          await writeFileAtomic(dir, fileName, compressed);
          const written = await (await dir.getFileHandle(fileName)).getFile();
          if (!(written instanceof Blob) || written.size !== compressed.size) throw new Error('NWD branch page write validation failed.');
        } catch {
          try { await dir.removeEntry(fileName); } catch {}
          metrics.skipped++;
          return false;
        }
        const state = await readFolderManifest(dir);
        const manifest = state.manifest;
        const previous = manifest.entries[key];
        const stamp = clock();
        manifest.entries[key] = {
          file: fileName, bytes: compressed.size, payloadBytes: encoded.byteLength, sha256: digest,
          contentHash: payload.contentHash, algorithm: payload.algorithm, descriptorVersion: payload.descriptorVersion,
          indexVersion: payload.indexVersion, lod: payload.lod, sourceTriangles: payload.sourceTriangles,
          effectiveTriangles: payload.effectiveTriangles, elementCount: payload.elements.length,
          savedAt: stamp, usedAt: stamp
        };
        try { await writeFolderManifest(dir, manifest); }
        catch {
          try { await dir.removeEntry(fileName); } catch {}
          metrics.skipped++;
          return false;
        }
        if (previous) {
          for (const name of new Set(chunkEntryFiles(previous))) {
            if (name !== fileName) { try { await dir.removeEntry(name); } catch {} }
          }
        }
        try {
          const result = await pruneFolderLocked(dir, {
            budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, orphanAgeMs, now: clock(),
            keepContentHash: payload.contentHash, keepKeys: [key]
          });
          metrics.pruned += result.removed.length;
        } catch {}
        metrics.writes++;
        metrics.writtenBytes += compressed.size;
        return true;
      });
    },
    async storeChunked(payload, options = {}) {
      const chunkLimit = Math.min(Number.isSafeInteger(options.chunkBytes) ? options.chunkBytes : chunkBytes, maxPayloadBytes);
      const chunkCountLimit = Math.min(Number.isSafeInteger(options.maxChunks) ? options.maxChunks : maxChunks, 256);
      let chunks, key;
      try {
        if (!nwdBranchSourceCosts(payload)) { metrics.skipped++; return false; }
        key = await nwdBranchKey(payload);
        chunks = splitNwdBranchChunks(payload, { chunkBytes: chunkLimit, maxChunks: chunkCountLimit });
      } catch (error) {
        if (error?.code === 'NWD_BRANCH_TOO_MANY_CHUNKS') metrics.skipped++;
        else metrics.rejected++;
        return false;
      }
      return await withFolderLock(folder, async () => {
        let dir;
        try { dir = await getBranchDir(folder, true); } catch { metrics.skipped++; return false; }
        const nonce = randomId();
        const written = [];
        const descriptors = [];
        let totalBytes = 0, totalPayloadBytes = 0;
        const cleanup = async () => {
          for (const name of written) { try { await dir.removeEntry(name); } catch {} }
        };
        try {
          for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            const encoded = encodeNwdBranchChunkPayload(chunk, { maxBytes: chunkLimit });
            if (!encoded) throw new Error('NWD branch chunk exceeds the chunk byte budget.');
            const compressed = await gzipBytes(encoded);
            if (!(compressed instanceof Blob) || compressed.size <= 0) throw new Error('NWD branch chunk compression failed.');
            if (totalBytes + compressed.size > budget) throw new Error('NWD branch chunked entry exceeds the cache budget.');
            const digest = await sha256Hex(new Uint8Array(await compressed.arrayBuffer()));
            const digests = await nwdChunkDigests(chunk);
            const fileName = `branch-${key}-${nonce}-c${String(i).padStart(4, '0')}.bin.gz`;
            try { await writeFileAtomic(dir, fileName, compressed); }
            catch (error) { try { await dir.removeEntry(fileName); } catch {} throw error; }
            written.push(fileName);
            const stored = await (await dir.getFileHandle(fileName)).getFile();
            if (!(stored instanceof Blob) || stored.size !== compressed.size) throw new Error('NWD branch chunk write validation failed.');
            descriptors.push({
              file: fileName, index: i, firstElement: chunk.chunk.firstElement, elementCount: chunk.chunk.elementCount,
              firstPart: chunk.chunk.firstPart, partCount: chunk.chunk.partCount,
              ownedGeometries: chunk.geometries.length, bytes: compressed.size, payloadBytes: encoded.byteLength,
              sha256: digest, sourceTriangles: chunk.sourceTriangles, effectiveTriangles: chunk.effectiveTriangles,
              idsDigest: digests.idsDigest, guidsDigest: digests.guidsDigest
            });
            totalBytes += compressed.size;
            totalPayloadBytes += encoded.byteLength;
          }
        } catch { await cleanup(); metrics.skipped++; return false; }
        let wholeDigest;
        try { wholeDigest = await sha256Hex(descriptors.map((chunk) => chunk.sha256).join('\n')); }
        catch { await cleanup(); metrics.skipped++; return false; }
        const state = await readFolderManifest(dir);
        const manifest = state.manifest;
        const previous = manifest.entries[key];
        const stamp = clock();
        manifest.entries[key] = {
          kind: 'chunked', bytes: totalBytes, payloadBytes: totalPayloadBytes, sha256: wholeDigest,
          contentHash: payload.contentHash, algorithm: payload.algorithm, descriptorVersion: payload.descriptorVersion,
          indexVersion: payload.indexVersion, lod: payload.lod, sourceTriangles: payload.sourceTriangles,
          effectiveTriangles: payload.effectiveTriangles, elementCount: payload.ids.length,
          geometryCount: payload.geometries.length, partCount: payload.parts.length,
          stats: { elements: payload.ids.length, geometries: payload.geometries.length, parts: payload.parts.length, triangles: payload.sourceTriangles },
          chunkCount: descriptors.length, chunks: descriptors, savedAt: stamp, usedAt: stamp
        };
        try { await writeFolderManifest(dir, manifest); }
        catch { await cleanup(); metrics.skipped++; return false; }
        if (previous) {
          const keepFiles = new Set(descriptors.map((chunk) => chunk.file));
          for (const name of new Set(chunkEntryFiles(previous))) if (!keepFiles.has(name)) { try { await dir.removeEntry(name); } catch {} }
        }
        try {
          const result = await pruneFolderLocked(dir, {
            budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, orphanAgeMs, now: clock(),
            keepContentHash: payload.contentHash, keepKeys: [key]
          });
          metrics.pruned += result.removed.length;
        } catch {}
        metrics.writes++;
        metrics.writtenBytes += totalBytes;
        return true;
      });
    },
    async storeBranch(payload, options = {}) {
      let estimate;
      try { estimate = estimateNwdBranchPayloadBytes(payload); } catch { metrics.rejected++; return false; }
      const force = forceChunked || options.forceChunked === true;
      if (!force && estimate <= maxPayloadBytes) return await this.store(payload);
      return await this.storeChunked(payload, options);
    },
    async prune(options = {}) {
      return await withFolderLock(folder, async () => {
        let dir;
        try { dir = await getBranchDir(folder, false); } catch { return { kept: [], removed: [], removedFiles: [], bytes: 0 }; }
        return await pruneFolderLocked(dir, { budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, orphanAgeMs, now: clock(), ...options });
      });
    },
    async stats() {
      let dir;
      try { dir = await getBranchDir(folder, false); } catch { return { count: 0, bytes: 0, keys: [], contentHashes: [] }; }
      const { manifest } = await readFolderManifest(dir);
      const keys = Object.keys(manifest.entries);
      return {
        count: keys.length,
        bytes: keys.reduce((sum, key) => sum + manifest.entries[key].bytes, 0),
        keys,
        contentHashes: [...new Set(keys.map((key) => manifest.entries[key].contentHash))]
      };
    }
  };
}

function openBranchDb(factory) {
  return new Promise((resolve, reject) => {
    let request;
    try { request = factory.open(IDB_NAME, IDB_VERSION); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(IDB_CHUNK_STORE)) db.createObjectStore(IDB_CHUNK_STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('NWD branch cache IndexedDB open failed.'));
    request.onblocked = () => reject(new Error('NWD branch cache IndexedDB open blocked.'));
  });
}

async function idbRun(factory, mode, task, storeName = IDB_STORE) {
  const db = await openBranchDb(factory);
  try {
    return await new Promise((resolve, reject) => {
      let request;
      let tx;
      try {
        tx = db.transaction(storeName, mode);
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error || new Error('NWD branch cache transaction failed.'));
        tx.onabort = () => reject(tx.error || new Error('NWD branch cache transaction aborted.'));
        request = task(tx.objectStore(storeName));
      } catch (error) { reject(error); }
    });
  } finally { try { db.close(); } catch {} }
}

async function idbRunBoth(factory, mode, task) {
  const db = await openBranchDb(factory);
  try {
    return await new Promise((resolve, reject) => {
      let request;
      let tx;
      try {
        tx = db.transaction([IDB_STORE, IDB_CHUNK_STORE], mode);
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error || new Error('NWD branch cache transaction failed.'));
        tx.onabort = () => reject(tx.error || new Error('NWD branch cache transaction aborted.'));
        request = task(tx.objectStore(IDB_STORE), tx.objectStore(IDB_CHUNK_STORE));
      } catch (error) { reject(error); }
    });
  } finally { try { db.close(); } catch {} }
}

// Chunk records are keyed by entry, chunk digest and index. A new store uses
// fresh keys, so rewriting an entry never overwrites chunks the committed
// manifest still points at; the manifest put is the commit point.
function idbChunkKey(key, sha256, index) {
  return `${key}:${sha256}:${String(index).padStart(4, '0')}`;
}

function idbChunkRange(key) {
  return IDBKeyRange.bound(key + ':', key + ';');
}

function validIdbRecord(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.kind === 'chunked') return Boolean(validChunkedManifestEntry(record.key, record, { requireFile: false }));
  const entry = validManifestEntry(record.key, { ...record, file: `branch-${record.key}-unknown-id.bin.gz` });
  if (!entry) return false;
  if (!(record.blob instanceof Blob) || record.blob.size !== record.bytes) return false;
  return true;
}

function idbBackend(factory, { budget, maxEntries, maxPayloadBytes, maxChunkedPayloadBytes, clock, chunkBytes, maxChunks, forceChunked }) {
  const metrics = { hits: 0, misses: 0, writes: 0, corrupt: 0, rejected: 0, skipped: 0, pruned: 0, reusedBytes: 0, writtenBytes: 0 };
  const validKey = (record) => validIdbRecord(record);
  async function dropRecord(key) {
    try {
      await idbRunBoth(factory, 'readwrite', (branches, chunks) => {
        branches.delete(key);
        chunks.delete(idbChunkRange(key));
        return branches.count();
      });
    } catch {}
  }
  return {
    kind: 'indexeddb',
    metrics,
    async hasEntries(contentHash) {
      if (typeof contentHash !== 'string' || !HASH_RE.test(contentHash)) return false;
      try {
        const all = await idbRun(factory, 'readonly', (store) => store.getAll());
        return (all || []).some((record) => validKey(record) && record.contentHash === contentHash);
      } catch { return false; }
    },
    async read(request) {
      let identity, key;
      try { identity = branchIdentity(request); key = await nwdBranchKey(identity); }
      catch { metrics.rejected++; return null; }
      let record;
      try { record = await idbRun(factory, 'readonly', (store) => store.get(key)); }
      catch { metrics.misses++; return null; }
      if (!record) { metrics.misses++; return null; }
      const drop = async () => { await dropRecord(key); metrics.corrupt++; return null; };
      if (!validKey(record)) return await drop();
      if (record.kind === 'chunked') {
        if (!entryMatchesIdentity(record, identity) || record.bytes > budget) return await drop();
        try {
          const payload = await loadChunkedBranch({
            entry: record, identity, request, maxPayloadBytes, maxChunkedPayloadBytes,
            readChunk: async (descriptor) => {
              const chunk = await idbRun(factory, 'readonly',
                (store) => store.get(idbChunkKey(key, descriptor.sha256, descriptor.index)), IDB_CHUNK_STORE);
              if (!chunk || chunk.key !== idbChunkKey(key, descriptor.sha256, descriptor.index)
                  || chunk.bytes !== descriptor.bytes || chunk.payloadBytes !== descriptor.payloadBytes
                  || chunk.sha256 !== descriptor.sha256 || !(chunk.blob instanceof Blob)
                  || chunk.blob.size !== descriptor.bytes) throw new Error('NWD branch chunk record mismatch.');
              return new Uint8Array(await chunk.blob.arrayBuffer());
            }
          });
          try {
            await idbRun(factory, 'readwrite', (store) => {
              const update = store.get(key);
              update.onsuccess = () => {
                const current = update.result;
                if (current && validKey(current) && current.sha256 === record.sha256) store.put({ ...current, usedAt: clock() });
              };
              return update;
            });
          } catch {}
          metrics.hits++;
          metrics.reusedBytes += record.payloadBytes;
          return payload;
        } catch { return await drop(); }
      }
      if (!entryMatchesIdentity(record, identity) || record.bytes > budget || record.payloadBytes > maxPayloadBytes) return await drop();
      try {
        const compressed = new Uint8Array(await record.blob.arrayBuffer());
        if (await sha256Hex(compressed) !== record.sha256) return await drop();
        const uncompressed = await gunzipBounded(record.blob, maxPayloadBytes);
        if (uncompressed.byteLength !== record.payloadBytes) return await drop();
        const payload = decodeNwdBranchPayload(uncompressed, { maxBytes: maxPayloadBytes });
        if (!payloadMatchesIdentity(payload, identity, record)) return await drop();
        try {
          await idbRun(factory, 'readwrite', (store) => {
            const update = store.get(key);
            update.onsuccess = () => {
              const current = update.result;
              if (current && validKey(current) && current.sha256 === record.sha256) {
                store.put({ ...current, usedAt: clock() });
              }
            };
            return update;
          });
        } catch {}
        metrics.hits++;
        metrics.reusedBytes += record.payloadBytes;
        return payload;
      } catch {
        return await drop();
      }
    },
    async store(payload) {
      let encoded, key;
      try {
        encoded = encodeNwdBranchPayload(payload, { maxBytes: maxPayloadBytes });
        if (!encoded) { metrics.skipped++; return false; }
        key = await nwdBranchKey(payload);
      } catch { metrics.rejected++; return false; }
      let compressed;
      try { compressed = await gzipBytes(encoded); } catch { metrics.skipped++; return false; }
      if (compressed.size > budget) { metrics.skipped++; return false; }
      let digest;
      try { digest = await sha256Hex(new Uint8Array(await compressed.arrayBuffer())); } catch { metrics.skipped++; return false; }
      const stamp = clock();
      const record = {
        key, blob: compressed, bytes: compressed.size, payloadBytes: encoded.byteLength, sha256: digest,
        contentHash: payload.contentHash, algorithm: payload.algorithm, descriptorVersion: payload.descriptorVersion,
        indexVersion: payload.indexVersion, lod: payload.lod, sourceTriangles: payload.sourceTriangles,
        effectiveTriangles: payload.effectiveTriangles, elementCount: payload.elements.length,
        savedAt: stamp, usedAt: stamp
      };
      try {
        await idbRunBoth(factory, 'readwrite', (branches, chunks) => {
          chunks.delete(idbChunkRange(key));
          branches.put(record);
          const all = branches.getAll();
          all.onsuccess = () => {
            const kept = [];
            const removeEntry = (candidate) => {
              branches.delete(candidate.key);
              chunks.delete(idbChunkRange(candidate.key));
            };
            for (const candidate of all.result || []) {
              const payloadOk = candidate?.kind === 'chunked'
                ? candidate.payloadBytes <= maxChunkedPayloadBytes && Array.isArray(candidate.chunks)
                  && candidate.chunks.every((chunk) => chunk.payloadBytes <= maxPayloadBytes)
                : candidate?.payloadBytes <= maxPayloadBytes;
              if (!validKey(candidate) || candidate.contentHash !== record.contentHash
                  || candidate.bytes > budget || !payloadOk) {
                if (candidate?.key) removeEntry(candidate);
                continue;
              }
              kept.push(candidate);
            }
            kept.sort((a, b) => (b.usedAt - a.usedAt) || (b.savedAt - a.savedAt) || a.key.localeCompare(b.key));
            const fixed = kept.filter((entry) => entry.key === key);
            let bytes = fixed.reduce((sum, entry) => sum + entry.bytes, 0);
            let slots = Math.max(0, maxEntries - fixed.length);
            for (const entry of kept) {
              if (entry.key === key) continue;
              if (slots > 0 && bytes + entry.bytes <= budget) {
                bytes += entry.bytes;
                slots--;
              } else {
                removeEntry(entry);
              }
            }
          };
          return all;
        });
      } catch { metrics.skipped++; return false; }
      metrics.writes++;
      metrics.writtenBytes += compressed.size;
      return true;
    },
    async storeChunked(payload, options = {}) {
      const chunkLimit = Math.min(Number.isSafeInteger(options.chunkBytes) ? options.chunkBytes : chunkBytes, maxPayloadBytes);
      const chunkCountLimit = Math.min(Number.isSafeInteger(options.maxChunks) ? options.maxChunks : maxChunks, 256);
      let chunks, key;
      try {
        if (!nwdBranchSourceCosts(payload)) { metrics.skipped++; return false; }
        key = await nwdBranchKey(payload);
        chunks = splitNwdBranchChunks(payload, { chunkBytes: chunkLimit, maxChunks: chunkCountLimit });
      } catch (error) {
        if (error?.code === 'NWD_BRANCH_TOO_MANY_CHUNKS') metrics.skipped++;
        else metrics.rejected++;
        return false;
      }
      const writtenKeys = [];
      const descriptors = [];
      let totalBytes = 0, totalPayloadBytes = 0;
      const cleanup = async () => {
        for (const chunkKey of writtenKeys) {
          try {
            await idbRun(factory, 'readwrite', (store) => { store.delete(chunkKey); return store.count(); }, IDB_CHUNK_STORE);
          } catch {}
        }
      };
      try {
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          const encoded = encodeNwdBranchChunkPayload(chunk, { maxBytes: chunkLimit });
          if (!encoded) throw new Error('NWD branch chunk exceeds the chunk byte budget.');
          const compressed = await gzipBytes(encoded);
          if (!(compressed instanceof Blob) || compressed.size <= 0) throw new Error('NWD branch chunk compression failed.');
          if (totalBytes + compressed.size > budget) throw new Error('NWD branch chunked entry exceeds the cache budget.');
          const digest = await sha256Hex(new Uint8Array(await compressed.arrayBuffer()));
          const digests = await nwdChunkDigests(chunk);
          const chunkKey = idbChunkKey(key, digest, i);
          await idbRun(factory, 'readwrite', (store) => {
            store.put({ key: chunkKey, entryKey: key, index: i, blob: compressed, bytes: compressed.size,
              payloadBytes: encoded.byteLength, sha256: digest });
            return store.count();
          }, IDB_CHUNK_STORE);
          writtenKeys.push(chunkKey);
          descriptors.push({
            index: i, firstElement: chunk.chunk.firstElement, elementCount: chunk.chunk.elementCount,
            firstPart: chunk.chunk.firstPart, partCount: chunk.chunk.partCount,
            ownedGeometries: chunk.geometries.length, bytes: compressed.size, payloadBytes: encoded.byteLength,
            sha256: digest, sourceTriangles: chunk.sourceTriangles, effectiveTriangles: chunk.effectiveTriangles,
            idsDigest: digests.idsDigest, guidsDigest: digests.guidsDigest
          });
          totalBytes += compressed.size;
          totalPayloadBytes += encoded.byteLength;
        }
      } catch { await cleanup(); metrics.skipped++; return false; }
      let wholeDigest;
      try { wholeDigest = await sha256Hex(descriptors.map((chunk) => chunk.sha256).join('\n')); }
      catch { await cleanup(); metrics.skipped++; return false; }
      let previous;
      try { previous = await idbRun(factory, 'readonly', (store) => store.get(key)); } catch {}
      const stamp = clock();
      const record = {
        key, kind: 'chunked', bytes: totalBytes, payloadBytes: totalPayloadBytes, sha256: wholeDigest,
        contentHash: payload.contentHash, algorithm: payload.algorithm, descriptorVersion: payload.descriptorVersion,
        indexVersion: payload.indexVersion, lod: payload.lod, sourceTriangles: payload.sourceTriangles,
        effectiveTriangles: payload.effectiveTriangles, elementCount: payload.ids.length,
        geometryCount: payload.geometries.length, partCount: payload.parts.length,
        stats: { elements: payload.ids.length, geometries: payload.geometries.length, parts: payload.parts.length, triangles: payload.sourceTriangles },
        chunkCount: descriptors.length, chunks: descriptors, savedAt: stamp, usedAt: stamp
      };
      try {
        await idbRun(factory, 'readwrite', (store) => { store.put(record); return store.count(); });
      } catch { await cleanup(); metrics.skipped++; return false; }
      const newKeys = new Set(writtenKeys);
      if (previous?.kind === 'chunked') {
        for (const chunk of previous.chunks || []) {
          const oldKey = idbChunkKey(key, chunk.sha256, chunk.index);
          if (!newKeys.has(oldKey)) {
            try {
              await idbRun(factory, 'readwrite', (store) => { store.delete(oldKey); return store.count(); }, IDB_CHUNK_STORE);
            } catch {}
          }
        }
      }
      try { await this.prune({ keepContentHash: payload.contentHash, keepKeys: [key] }); } catch {}
      metrics.writes++;
      metrics.writtenBytes += totalBytes;
      return true;
    },
    async storeBranch(payload, options = {}) {
      let estimate;
      try { estimate = estimateNwdBranchPayloadBytes(payload); } catch { metrics.rejected++; return false; }
      const force = forceChunked || options.forceChunked === true;
      if (!force && estimate <= maxPayloadBytes) return await this.store(payload);
      return await this.storeChunked(payload, options);
    },
    async prune(options = {}) {
      const limits = {
        budget: options.budget ?? budget,
        maxEntries: options.maxEntries ?? maxEntries,
        keepContentHash: options.keepContentHash ?? null,
        keepKeys: options.keepKeys ?? []
      };
      try {
        const [all, chunkKeys] = await Promise.all([
          idbRun(factory, 'readonly', (store) => store.getAll()),
          idbRun(factory, 'readonly', (store) => store.getAllKeys(), IDB_CHUNK_STORE)
        ]);
        const presentChunks = new Set(chunkKeys || []);
        const removed = [];
        const keep = [];
        for (const record of all || []) {
          const payloadOk = record?.kind === 'chunked'
            ? record.payloadBytes <= maxChunkedPayloadBytes && Array.isArray(record.chunks)
              && record.chunks.every((chunk) => chunk.payloadBytes <= maxPayloadBytes)
              && record.chunks.every((chunk) => presentChunks.has(idbChunkKey(record.key, chunk.sha256, chunk.index)))
            : record?.payloadBytes <= maxPayloadBytes;
          if (!validKey(record) || record.bytes > limits.budget || !payloadOk
              || (limits.keepContentHash && record.contentHash !== limits.keepContentHash)) {
            removed.push(record);
          } else keep.push(record);
        }
        keep.sort((a, b) => (b.usedAt - a.usedAt) || (b.savedAt - a.savedAt) || a.key.localeCompare(b.key));
        const keepKeys = new Set(limits.keepKeys);
        const fixed = keep.filter((record) => keepKeys.has(record.key));
        let bytes = fixed.reduce((sum, record) => sum + record.bytes, 0);
        let slots = Math.max(0, limits.maxEntries - fixed.length);
        const kept = [...fixed];
        for (const record of keep) {
          if (keepKeys.has(record.key)) continue;
          if (slots > 0 && bytes + record.bytes <= limits.budget) { kept.push(record); bytes += record.bytes; slots--; }
          else removed.push(record);
        }
        const referenced = new Set();
        for (const record of kept) {
          if (record.kind === 'chunked') for (const chunk of record.chunks) referenced.add(idbChunkKey(record.key, chunk.sha256, chunk.index));
        }
        let orphanChunks = false;
        for (const chunkKey of presentChunks) if (!referenced.has(chunkKey)) { orphanChunks = true; break; }
        if (removed.length || orphanChunks) {
          await idbRunBoth(factory, 'readwrite', (branches, chunks) => {
            for (const record of removed) {
              if (!record?.key) continue;
              branches.delete(record.key);
              chunks.delete(idbChunkRange(record.key));
            }
            const keysRequest = chunks.getAllKeys();
            keysRequest.onsuccess = () => {
              for (const chunkKey of keysRequest.result || []) if (!referenced.has(chunkKey)) chunks.delete(chunkKey);
            };
            return keysRequest;
          });
        }
        metrics.pruned += removed.length;
        return { kept: kept.map((record) => record.key).sort(), removed: removed.map((record) => record?.key).filter(Boolean), bytes };
      } catch { return { kept: [], removed: [], bytes: 0 }; }
    },
    async stats() {
      try {
        const all = await idbRun(factory, 'readonly', (store) => store.getAll());
        const valid = (all || []).filter(validKey);
        return {
          count: valid.length,
          bytes: valid.reduce((sum, record) => sum + record.bytes, 0),
          keys: valid.map((record) => record.key).sort(),
          contentHashes: [...new Set(valid.map((record) => record.contentHash))]
        };
      } catch { return { count: 0, bytes: 0, keys: [], contentHashes: [] }; }
    }
  };
}

export function createNwdBranchCache({
  folder = null, budget = NWD_BRANCH_CACHE_BUDGET, maxEntries = NWD_BRANCH_CACHE_ENTRIES,
  maxPayloadBytes = NWD_BRANCH_MAX_PAYLOAD_BYTES,
  maxChunkedPayloadBytes = NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES,
  chunkBytes = NWD_BRANCH_CHUNK_BYTES, maxChunks = NWD_BRANCH_MAX_CHUNKS, forceChunked = false,
  orphanAgeMs = NWD_BRANCH_ORPHAN_AGE_MS,
  now = () => Date.now(), autoPrune = true,
  indexedDB: idbFactory = globalThis.indexedDB
} = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const chunkOptions = { maxChunkedPayloadBytes, chunkBytes, maxChunks, forceChunked };
  if (isFolder(folder)) return folderBackend(folder, { budget, maxEntries, maxPayloadBytes, orphanAgeMs, clock, ...chunkOptions });
  if (idbFactory) return idbBackend(idbFactory, { budget, maxEntries, maxPayloadBytes, clock, ...chunkOptions });
  throw new TypeError('An NWD branch cache needs a project folder handle or IndexedDB.');
}
