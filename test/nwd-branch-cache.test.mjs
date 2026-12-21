import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION, NWD_BRANCH_PAYLOAD_FORMAT,
  NWD_BRANCH_CACHE_FORMAT, NWD_BRANCH_CACHE_VERSION, NWD_BRANCH_CACHE_DIR,
  NWD_BRANCH_CACHE_BUDGET, NWD_BRANCH_CACHE_ENTRIES, NWD_BRANCH_MAX_PAYLOAD_BYTES,
  NWD_BRANCH_CHUNK_BYTES, NWD_BRANCH_MAX_CHUNKS, NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES,
  nwdBranchKey, branchIdentity, validateNwdBranchPayload,
  encodeNwdBranchPayload, decodeNwdBranchPayload,
  estimateNwdBranchPayloadBytes, splitNwdBranchChunks, mergeNwdBranchChunks,
  validateNwdBranchChunkPayload, encodeNwdBranchChunkPayload, decodeNwdBranchChunkPayload,
  nwdBranchSourceCosts,
  createNwdBranchCache, pruneNwdBranchCache
} from '../src/nwd-branch-cache.js';
import { INDEX_VERSION } from '../src/nwd-session-cache.js';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

// Minimal in-memory FileSystemDirectoryHandle (same contract as the other cache tests):
// directory/file handles, atomic write-on-close, recursive removal, async iteration.
function fakeFolder(name = 'root', hooks = {}, path = '') {
  const files = new Map();
  hooks.writes ??= [];
  const writes = hooks.writes;
  const childPath = (key) => (path ? path + '/' + key : key);
  function fileHandle(key, entry) {
    return {
      name: key, kind: 'file',
      async getFile() { return entry.file; },
      async createWritable() {
        writes.push(childPath(key));
        if (hooks.failWrite?.(key, childPath(key))) throw new DOMException('disk full', 'QuotaExceededError');
        let parts = [];
        let state = 'open';
        return {
          async write(data) {
            if (state !== 'open') throw new Error('writable is closed');
            parts.push(data);
          },
          async close() {
            if (state !== 'open') throw new Error('writable is closed');
            if (hooks.failClose?.(key, childPath(key), parts)) {
              state = 'aborted';
              throw new DOMException('disk full', 'QuotaExceededError');
            }
            entry.file = new File(parts, key, { lastModified: hooks.lastModified?.() ?? Date.now() });
            state = 'closed';
          },
          async abort() { state = 'aborted'; parts = []; }
        };
      }
    };
  }
  return {
    name, kind: 'directory', files, writes,
    entries() {
      return (async function* () {
        for (const [key, entry] of files) yield [key, entry.dir ?? fileHandle(key, entry)];
      })();
    },
    async getDirectoryHandle(key, opts = {}) {
      const existing = files.get(key);
      if (existing?.dir) return existing.dir;
      if (existing) throw new DOMException('wrong type', 'TypeMismatchError');
      if (!opts.create) throw new DOMException('missing', 'NotFoundError');
      const child = fakeFolder(key, hooks, childPath(key));
      files.set(key, { dir: child });
      return child;
    },
    async getFileHandle(key, opts = {}) {
      const existing = files.get(key);
      if (existing?.file) return fileHandle(key, existing);
      if (existing) throw new DOMException('wrong type', 'TypeMismatchError');
      if (!opts.create) throw new DOMException('missing', 'NotFoundError');
      const entry = { file: new File([], key) };
      files.set(key, entry);
      return fileHandle(key, entry);
    },
    async removeEntry(key, opts = {}) {
      const existing = files.get(key);
      if (!existing) throw new DOMException('missing', 'NotFoundError');
      if (existing.dir && !opts.recursive) throw new DOMException('not empty', 'InvalidModificationError');
      files.delete(key);
    }
  };
}

async function branchDir(folder, create = false) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle(NWD_BRANCH_CACHE_DIR, { create });
}

async function dirNames(folder) {
  const dir = await branchDir(folder, false);
  const names = [];
  for await (const [name] of dir.entries()) names.push(name);
  return names.sort();
}

async function readManifest(folder) {
  const dir = await branchDir(folder, false);
  return JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
}

async function writeManifest(folder, manifest) {
  const dir = await branchDir(folder, true);
  const handle = await dir.getFileHandle('index.json', { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(manifest));
  await writable.close();
}

function metadata(guid) {
  return { ifcClass: 'TestClass', name: guid, tag: guid, objectType: '', description: '', storey: '', system: '',
    nwdOccurrence: 1, psets: { 'NWD.Class': 'TestClass' } };
}

// A structurally complete decoded branch page equivalent to what the viewer
// snapshots after pullNwdGeometry: two elements, two geometries, three triangles.
function makePayload(overrides = {}) {
  const elements = [['0000000000000000000001', 'TestClass'], ['0000000000000000000002', 'TestClass']];
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1]);
  return {
    contentHash: HASH_A,
    algorithm: NWD_BRANCH_ALGORITHM,
    descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
    indexVersion: INDEX_VERSION,
    lod: 1,
    ids: [0, 1],
    sourceTriangles: 3,
    effectiveTriangles: 3,
    elements,
    parts: [
      { elemIdx: 0, gIdx: 0, matrix: identity, rgba: 0xff336699 },
      { elemIdx: 1, gIdx: 1, matrix: identity, rgba: 0xff996633 }
    ],
    meta: { [elements[0][0]]: metadata(elements[0][0]), [elements[1][0]]: metadata(elements[1][0]) },
    stats: { elements: 2, geometries: 2, parts: 2, triangles: 3 },
    coordinationMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, -2, -3, 1],
    geometries: [
      {
        mode: null,
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]),
        normals: new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127]),
        indices: new Uint32Array([0, 1, 2, 1, 2, 3, 2, 3, 0])
      },
      {
        mode: 'lines',
        positions: new Float32Array([0, 0, 0, 2, 0, 0, 2, 2, 0]),
        normals: null,
        indices: new Uint32Array([0, 1, 1, 2])
      }
    ],
    ...overrides
  };
}

function identityOf(payload, overrides = {}) {
  return {
    contentHash: payload.contentHash,
    algorithm: payload.algorithm,
    descriptorVersion: payload.descriptorVersion,
    indexVersion: payload.indexVersion,
    lod: payload.lod,
    ids: payload.ids,
    ...overrides
  };
}

// A six-element branch with a shared geometry (elements 2 and 3 reference the
// same gIdx) and per-element source costs, suitable for multi-chunk tests.
function makeChunkPayload(overrides = {}) {
  const costs = overrides.sourceCosts ?? [4, 6, 8, 10, 12, 14];
  const ids = overrides.ids ?? [100, 101, 102, 103, 104, 105];
  const elementIds = ids.map((id) => ['guid-' + id, 'TestClass']);
  const gFor = [0, 1, 2, 2, 3, 4];
  const geometries = [0, 1, 2, 3, 4].map((i) => ({
    mode: null,
    positions: new Float32Array([i, 0, 0, i + 1, 0, 0, i, 1, 0]),
    normals: new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]),
    indices: new Uint32Array([0, 1, 2])
  }));
  const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const parts = ids.map((_, i) => ({ elemIdx: i, gIdx: gFor[i], matrix: new Float32Array(matrix), rgba: 0xff112233 + i }));
  const meta = Object.fromEntries(elementIds.map(([guid]) => [guid, metadata(guid)]));
  const sourceTriangles = costs.reduce((sum, value) => sum + value, 0);
  const base = {
    contentHash: HASH_A,
    algorithm: NWD_BRANCH_ALGORITHM,
    descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
    indexVersion: INDEX_VERSION,
    lod: 1,
    ids: [...ids],
    sourceTriangles,
    effectiveTriangles: 6,
    sourceCosts: [...costs],
    elements: elementIds,
    parts,
    meta,
    stats: { elements: 6, geometries: 5, parts: 6, triangles: sourceTriangles },
    coordinationMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1, -2, -3, 1],
    geometries
  };
  return { ...base, ...overrides };
}

function chunkIdentity(payload) {
  return {
    contentHash: payload.contentHash, algorithm: payload.algorithm,
    descriptorVersion: payload.descriptorVersion, indexVersion: payload.indexVersion,
    lod: payload.lod, ids: payload.ids
  };
}

function chunkRequest(payload, overrides = {}) {
  return {
    ...chunkIdentity(payload),
    guids: payload.elements.map(([guid]) => guid),
    sourceCosts: payload.sourceCosts.slice(),
    ...overrides
  };
}

test('NWD branch key covers content hash, algorithm, versions, LOD and ordered ids', async () => {
  const payload = makePayload();
  const key = await nwdBranchKey(payload);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(await nwdBranchKey(makePayload()), key, 'the key is deterministic');
  assert.notEqual(await nwdBranchKey({ ...payload, contentHash: HASH_B }), key, 'content hash');
  assert.notEqual(await nwdBranchKey({ ...payload, algorithm: 'nwd-branch-v2' }), key, 'algorithm');
  assert.notEqual(await nwdBranchKey({ ...payload, descriptorVersion: 2 }), key, 'descriptor version');
  assert.notEqual(await nwdBranchKey({ ...payload, indexVersion: payload.indexVersion + 1 }), key, 'index version');
  assert.notEqual(await nwdBranchKey({ ...payload, lod: 0.5 }), key, 'LOD level');
  assert.notEqual(await nwdBranchKey({ ...payload, ids: [1, 0] }), key, 'id order');
  assert.notEqual(await nwdBranchKey({ ...payload, ids: [0] }), key, 'id set');
  assert.throws(() => branchIdentity({ ...payload, ids: [] }), /empty/);
  assert.throws(() => branchIdentity({ ...payload, ids: [0, 0] }), /duplicate/);
  assert.throws(() => branchIdentity({ ...payload, lod: 0 }), /LOD/);
  assert.throws(() => branchIdentity({ ...payload, contentHash: 'short' }), /content hash/);
});

test('NWD branch page round-trips all descriptor and geometry data exactly', async () => {
  const payload = makePayload();
  const encoded = encodeNwdBranchPayload(payload);
  assert.ok(encoded instanceof Uint8Array);
  assert.deepEqual([...encoded.subarray(0, 4)], [0x4b, 0x4e, 0x57, 0x42], 'KNWB magic');
  assert.equal(new DataView(encoded.buffer).getUint32(4, true), NWD_BRANCH_PAYLOAD_FORMAT);
  const decoded = decodeNwdBranchPayload(encoded);
  assert.equal(decoded.contentHash, payload.contentHash);
  assert.equal(decoded.lod, payload.lod);
  assert.deepEqual(decoded.ids, payload.ids);
  assert.equal(decoded.sourceTriangles, 3);
  assert.equal(decoded.effectiveTriangles, 3);
  assert.deepEqual(decoded.elements, payload.elements);
  assert.deepEqual(decoded.parts.map(({ elemIdx, gIdx, rgba }) => ({ elemIdx, gIdx, rgba })),
    payload.parts.map(({ elemIdx, gIdx, rgba }) => ({ elemIdx, gIdx, rgba })));
  for (let i = 0; i < 16; i++) assert.equal(decoded.parts[0].matrix[i], payload.parts[0].matrix[i], 'matrix ' + i);
  assert.deepEqual(decoded.stats, payload.stats);
  assert.deepEqual(decoded.meta, payload.meta);
  assert.deepEqual(decoded.coordinationMatrix, payload.coordinationMatrix);
  assert.deepEqual([...decoded.geometries[0].positions], [...payload.geometries[0].positions]);
  assert.deepEqual([...decoded.geometries[0].normals], [...payload.geometries[0].normals]);
  assert.deepEqual([...decoded.geometries[0].indices], [...payload.geometries[0].indices]);
  assert.equal(decoded.geometries[1].mode, 'lines');
  assert.equal(decoded.geometries[1].normals, null);
  assert.deepEqual([...decoded.geometries[1].indices], [0, 1, 1, 2]);
  assert.equal(await nwdBranchKey(decoded), await nwdBranchKey(payload));
  // Offsets must survive a non-zero byteOffset into an aligned backing buffer.
  const shifted = new Uint8Array(encoded.length + 8); shifted.set(encoded, 8);
  const view = shifted.subarray(8);
  const fromView = decodeNwdBranchPayload(view);
  assert.deepEqual([...fromView.geometries[0].indices], [...payload.geometries[0].indices]);
});

test('NWD branch payload validation rejects inconsistent descriptors and corrupt pages', () => {
  assert.throws(() => validateNwdBranchPayload(makePayload({ effectiveTriangles: 4 })), /rendered triangle count/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ sourceTriangles: 4 })), /stats triangles/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ algorithm: 'other' })), /unsupported algorithm/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ descriptorVersion: 2 })), /unsupported descriptor/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ stats: { elements: 3, geometries: 2, parts: 2, triangles: 3 } })), /stats counts/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ meta: {} })), /missing element metadata/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ elements: [['g', 'c']] })), /elements/);
  assert.throws(() => validateNwdBranchPayload(makePayload({ ids: [0, 0] })), /duplicate/);
  const badIndex = makePayload(); badIndex.geometries[0].indices[0] = 99;
  assert.throws(() => validateNwdBranchPayload(badIndex), /index out of range/);
  const badNormal = makePayload(); badNormal.geometries[0].normals = new Int8Array(3);
  assert.throws(() => validateNwdBranchPayload(badNormal), /normals/);
  const badMatrix = makePayload(); badMatrix.parts[0].matrix = new Float32Array(15);
  assert.throws(() => validateNwdBranchPayload(badMatrix), /part matrix/);
  const badPart = makePayload(); badPart.parts[0].gIdx = 5;
  assert.throws(() => validateNwdBranchPayload(badPart), /part geometry index/);
  const unused = makePayload({ parts: [makePayload().parts[0]] });
  assert.throws(() => validateNwdBranchPayload(unused), /unreferenced geometry/);
  const badCoordination = makePayload({ coordinationMatrix: [1, 2, 3] });
  assert.throws(() => validateNwdBranchPayload(badCoordination), /coordination matrix/);

  const encoded = encodeNwdBranchPayload(makePayload());
  const badMagic = encoded.slice(); badMagic[0] = 0;
  assert.throws(() => decodeNwdBranchPayload(badMagic), /bad magic/);
  const badFormat = encoded.slice(); new DataView(badFormat.buffer).setUint32(4, 99, true);
  assert.throws(() => decodeNwdBranchPayload(badFormat), /unsupported payload format/);
  assert.throws(() => decodeNwdBranchPayload(encoded.subarray(0, 20)), /truncated|bad descriptor/);
  assert.throws(() => decodeNwdBranchPayload(encoded.subarray(0, encoded.length - 1)), /truncated|trailing|index out of range/);
  assert.throws(() => decodeNwdBranchPayload(encoded, { maxBytes: 128 }), /payload too large/);
  const trailing = new Uint8Array(encoded.length + 4); trailing.set(encoded);
  assert.throws(() => decodeNwdBranchPayload(trailing), /trailing bytes/);
  const badJson = encoded.slice();
  const jsonLength = new DataView(badJson.buffer).getUint32(8, true);
  badJson[12] = 0x7b; // '{' is still valid JSON only if the rest is replaced; break it instead
  badJson[12] = 0x21;
  assert.throws(() => decodeNwdBranchPayload(badJson), /descriptor JSON/);
  assert.ok(jsonLength > 0);
});

test('NWD branch folder cache stores a validated page, reuses it and removes corrupt or mismatched pages', async () => {
  let now = 1_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false });
  const payload = makePayload();
  const identity = identityOf(payload);
  const key = await nwdBranchKey(identity);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.equal(await cache.read(identity), null);
  assert.equal(cache.metrics.misses, 1);

  assert.equal(await cache.store(payload), true);
  assert.equal(cache.metrics.writes, 1);
  assert.equal(await cache.hasEntries(HASH_A), true);
  assert.equal(await cache.hasEntries(HASH_B), false);
  const manifest = await readManifest(folder);
  assert.equal(manifest.format, NWD_BRANCH_CACHE_FORMAT);
  assert.equal(manifest.version, NWD_BRANCH_CACHE_VERSION);
  const entry = manifest.entries[key];
  assert.ok(entry, 'the exact branch key is the manifest entry');
  assert.match(entry.file, new RegExp('^branch-' + key + '-[a-z0-9-]+\\.bin\\.gz$'));
  assert.equal(entry.contentHash, HASH_A);
  assert.equal(entry.indexVersion, INDEX_VERSION);
  assert.equal(entry.algorithm, NWD_BRANCH_ALGORITHM);
  assert.equal(entry.descriptorVersion, NWD_BRANCH_DESCRIPTOR_VERSION);
  assert.equal(entry.lod, 1);
  assert.equal(entry.sourceTriangles, 3);
  assert.equal(entry.effectiveTriangles, 3);
  assert.equal(entry.elementCount, 2);
  assert.equal(entry.savedAt, now);
  assert.equal(entry.usedAt, now);
  assert.deepEqual(await dirNames(folder), ['index.json', entry.file].sort());
  const page = await (await (await branchDir(folder)).getFileHandle(entry.file)).getFile();
  assert.equal(page.size, entry.bytes);
  assert.deepEqual([...new Uint8Array(await page.slice(0, 2).arrayBuffer())], [0x1f, 0x8b], 'gzip page');
  assert.equal(entry.bytes <= NWD_BRANCH_CACHE_BUDGET, true);
  assert.equal(entry.payloadBytes <= NWD_BRANCH_MAX_PAYLOAD_BYTES, true);
  const beforeHit = (await (await (await branchDir(folder)).getFileHandle(entry.file)).getFile()).lastModified;

  now += 5000;
  const restored = await cache.read(identity);
  assert.ok(restored, 'a validated hit returns the payload');
  assert.equal(cache.metrics.hits, 1);
  assert.equal(cache.metrics.reusedBytes, entry.payloadBytes);
  assert.deepEqual(restored.ids, payload.ids);
  assert.deepEqual([...restored.geometries[0].indices], [...payload.geometries[0].indices]);
  assert.deepEqual([...restored.geometries[1].positions], [...payload.geometries[1].positions]);
  assert.equal(restored.geometries[1].mode, 'lines');
  const afterHit = await readManifest(folder);
  assert.equal(afterHit.entries[key].usedAt, now, 'a hit touches the LRU stamp');
  assert.equal(afterHit.entries[key].savedAt, entry.savedAt);
  assert.equal(afterHit.entries[key].file, entry.file, 'a hit does not rewrite the page');
  assert.equal((await (await (await branchDir(folder)).getFileHandle(entry.file)).getFile()).lastModified, beforeHit);

  // Every identity component addresses a different entry.
  for (const request of [
    { ...identity, contentHash: HASH_B },
    { ...identity, algorithm: 'nwd-branch-v2' },
    { ...identity, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION + 1 },
    { ...identity, indexVersion: INDEX_VERSION + 1 },
    { ...identity, lod: 0.5 },
    { ...identity, ids: [1, 0] },
    { ...identity, ids: [0] }
  ]) assert.equal(await cache.read(request), null, JSON.stringify(request));
  assert.equal(cache.metrics.corrupt, 0, 'identity misses are not corruption');
  await assert.rejects(nwdBranchKey({ ...identity, ids: [] }));
  assert.equal(await cache.read({ ...identity, ids: [] }), null);
  assert.ok(cache.metrics.rejected >= 1);

  // Same-size bit corruption must be caught by the full SHA-256 check.
  const dir = await branchDir(folder);
  const file = await (await dir.getFileHandle(entry.file)).getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[bytes.length - 8] ^= 0xff;
  let writable = await (await dir.getFileHandle(entry.file)).createWritable();
  await writable.write(bytes); await writable.close();
  assert.equal(await cache.read(identity), null);
  assert.equal(cache.metrics.corrupt, 1);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.equal((await readManifest(folder)).entries[key], undefined, 'the corrupt entry is dropped');
  assert.deepEqual(await dirNames(folder), ['index.json']);

  // A fresh store repairs the cache; truncation is also rejected and removed.
  assert.equal(await cache.store(payload), true);
  const repaired = await readManifest(folder);
  const repairedEntry = repaired.entries[key];
  assert.ok(repairedEntry);
  const repairedBytes = new Uint8Array(await (await (await dir.getFileHandle(repairedEntry.file)).getFile()).arrayBuffer());
  writable = await (await dir.getFileHandle(repairedEntry.file)).createWritable();
  await writable.write(repairedBytes.subarray(0, repairedBytes.length - 5)); await writable.close();
  assert.equal(await cache.read(identity), null);
  assert.equal(cache.metrics.corrupt, 2);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.deepEqual(await dirNames(folder), ['index.json']);
});

test('NWD branch folder manifest tampering and path injection are rejected', async () => {
  let now = 2_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false });
  const payload = makePayload();
  const identity = identityOf(payload);
  const key = await nwdBranchKey(identity);
  assert.equal(await cache.store(payload), true);
  const original = await readManifest(folder);
  const entry = original.entries[key];

  const variants = [
    (m) => { m.entries[key].sha256 = '0'.repeat(64); },
    (m) => { m.entries[key].lod = 0.5; },
    (m) => { m.entries[key].contentHash = HASH_B; },
    (m) => { m.entries[key].file = '../escape.bin.gz'; },
    (m) => { m.entries[key].file = `branch-${'f'.repeat(64)}-${entry.file.split('-').slice(-2).join('-')}`; },
    (m) => { m.entries[key].bytes += 1; },
    (m) => { m.entries[key].payloadBytes = 1; },
    (m) => { delete m.entries[key].sha256; }
  ];
  for (const mutate of variants) {
    try { const cacheDir = await folder.getDirectoryHandle('cache'); await cacheDir.removeEntry(NWD_BRANCH_CACHE_DIR, { recursive: true }); } catch {}
    assert.equal(await cache.store(payload), true);
    const manifest = await readManifest(folder);
    mutate(manifest);
    await writeManifest(folder, manifest);
    assert.equal(await cache.read(identity), null);
    assert.equal(await cache.hasEntries(HASH_A), false, 'the invalid manifest entry is dropped');
    assert.equal((await readManifest(folder)).entries[key], undefined);
  }
  // Start the next section from a clean, valid store so manifest-file tests are independent.
  try { const cacheDir = await folder.getDirectoryHandle('cache'); await cacheDir.removeEntry(NWD_BRANCH_CACHE_DIR, { recursive: true }); } catch {}
  assert.equal(await cache.store(payload), true);
  const currentManifest = await readManifest(folder);
  const currentEntry = currentManifest.entries[key];
  // Non-JSON and structurally wrong manifests are treated as an empty cache.
  const dir = await branchDir(folder);
  const handle = await dir.getFileHandle('index.json', { create: true });
  const w = await handle.createWritable(); await w.write('{not json'); await w.close();
  assert.equal(await cache.read(identity), null);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.deepEqual((await readManifest(folder)).entries, {}, 'a damaged manifest is reset');
  const w2 = await (await dir.getFileHandle('index.json')).createWritable();
  await w2.write(JSON.stringify({ format: 99, entries: { [key]: currentEntry } })); await w2.close();
  assert.equal(await cache.read(identity), null);
  assert.equal(await cache.hasEntries(HASH_A), false);
  // A valid file under a lost manifest is not trusted until a new store commits it.
  await writeManifest(folder, currentManifest);
  await dir.removeEntry('index.json');
  assert.equal(await cache.read(identity), null);
  assert.ok((await dirNames(folder)).includes(currentEntry.file), 'the orphan stays inside the orphan window');
  assert.equal(await cache.store(payload), true);
  assert.ok(await cache.read(identity));
});

test('NWD branch folder cache commits the manifest last and keeps the previous entry on write failure', async () => {
  let now = 3_000_000;
  let failManifest = false;
  let failClose = false;
  const folder = fakeFolder('project', {
    lastModified: () => now,
    failWrite: (_name, path) => failManifest && path.endsWith('/index.json'),
    failClose: (name) => failClose && /^branch-/.test(name)
  });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false });
  const baseline = makePayload();
  const identity = identityOf(baseline);
  const key = await nwdBranchKey(identity);
  assert.equal(await cache.store(baseline), true);
  const baselineManifest = await readManifest(folder);
  const baselineFiles = await dirNames(folder);
  const baselineEntry = baselineManifest.entries[key];

  // A new branch whose manifest commit fails must leave no page file or entry.
  const other = makePayload({ ids: [0], sourceTriangles: 3, effectiveTriangles: 3,
    elements: [baseline.elements[0]],
    parts: [baseline.parts[0]],
    meta: { [baseline.elements[0][0]]: baseline.meta[baseline.elements[0][0]] },
    stats: { elements: 1, geometries: 1, parts: 1, triangles: 3 },
    geometries: [baseline.geometries[0]],
    // effectiveTriangles must match the referenced geometry's rendered triangles (3).
  });
  // The shared geometry has 3 triangles, so the single-part payload is consistent.
  failManifest = true;
  assert.equal(await cache.store(other), false);
  failManifest = false;
  assert.deepEqual(await dirNames(folder), baselineFiles, 'the failed new page file is removed');
  const afterFailure = await readManifest(folder);
  assert.deepEqual(afterFailure.entries, baselineManifest.entries);
  assert.ok(await cache.read(identity), 'the previous complete entry remains readable');

  // A failed page-file close leaves the previous complete set untouched too.
  failClose = true;
  const third = makePayload({ lod: 0.5 });
  assert.equal(await cache.store(third), false);
  failClose = false;
  assert.deepEqual(await dirNames(folder), baselineFiles);
  assert.ok(await cache.read(identity));
  assert.equal((await readManifest(folder)).entries[key].file, baselineEntry.file);

  // Re-storing the same key with a failed manifest commit keeps the old file valid.
  failManifest = true;
  assert.equal(await cache.store(baseline), false);
  failManifest = false;
  assert.deepEqual(await dirNames(folder), baselineFiles, 'the replacement file was removed');
  const restored = await cache.read(identity);
  assert.ok(restored);
  assert.deepEqual(restored.ids, baseline.ids);
});

test('NWD branch folder cache is bounded by LRU bytes and entries, and drops stale content hashes', async () => {
  let now = 4_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const probe = createNwdBranchCache({ folder, now: () => now, autoPrune: false });
  assert.equal(await probe.store(makePayload()), true);
  const perEntry = (await probe.stats()).bytes;
  // A fresh folder with maxEntries=2 and enough bytes for two pages.
  const folder2 = fakeFolder('project2', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder: folder2, now: () => now, maxEntries: 2, budget: perEntry * 2 + 1024, autoPrune: false });
  const pA = makePayload();
  const pB = makePayload({ lod: 0.5 });
  const pC = makePayload({ ids: [0], sourceTriangles: 3, effectiveTriangles: 3,
    elements: [pA.elements[0]], parts: [pA.parts[0]],
    meta: { [pA.elements[0][0]]: pA.meta[pA.elements[0][0]] },
    stats: { elements: 1, geometries: 1, parts: 1, triangles: 3 }, geometries: [pA.geometries[0]] });
  assert.equal(await cache.store(pA), true); now += 10;
  assert.equal(await cache.store(pB), true); now += 10;
  assert.equal((await cache.stats()).count, 2);
  // Touch A so B becomes the least recently used entry; C must evict B.
  const readA = await cache.read(identityOf(pA));
  assert.ok(readA); now += 10;
  assert.equal(await cache.store(pC), true);
  const stats = await cache.stats();
  assert.equal(stats.count, 2);
  assert.ok(stats.keys.includes(await nwdBranchKey(identityOf(pA))));
  assert.ok(stats.keys.includes(await nwdBranchKey(identityOf(pC))));
  assert.equal(await cache.read(identityOf(pB)), null);
  assert.ok(await cache.read(identityOf(pA)));
  assert.equal(stats.bytes <= perEntry * 2 + 1024, true);
  const files = await dirNames(folder2);
  assert.equal(files.length, 3, 'manifest plus two pages');

  // The LRU page file for B is removed, not just the manifest entry.
  const manifest2 = await readManifest(folder2);
  const keys2 = Object.keys(manifest2.entries);
  assert.equal(keys2.length, 2);
  for (const [name] of files.map((name) => [name])) {
    if (name === 'index.json') continue;
    assert.ok(keys2.some((key) => manifest2.entries[key].file === name));
  }
  assert.equal(files.includes('index.json'), true);

  // A different content hash is stored under a different key and evicts stale hashes.
  const folder3 = fakeFolder('project3', { lastModified: () => now });
  const cache3 = createNwdBranchCache({ folder: folder3, now: () => now, autoPrune: false });
  assert.equal(await cache3.store(makePayload()), true);
  now += 10;
  const otherHash = makePayload({ contentHash: HASH_B });
  assert.equal(await cache3.store(otherHash), true);
  assert.equal(await cache3.hasEntries(HASH_A), false, 'entries for another content hash are invalidated');
  assert.equal(await cache3.hasEntries(HASH_B), true);
  assert.ok(await cache3.read(identityOf(otherHash)));
  const stats3 = await cache3.stats();
  assert.equal(stats3.count, 1);
  assert.deepEqual(stats3.contentHashes, [HASH_B]);
  assert.equal(await cache3.read(identityOf(makePayload())), null);

  // Oversized single pages are skipped without touching the manifest.
  const folder4 = fakeFolder('project4');
  const tinyCache = createNwdBranchCache({ folder: folder4, now: () => now, maxPayloadBytes: 64, autoPrune: false });
  assert.equal(await tinyCache.store(makePayload()), false);
  assert.equal(tinyCache.metrics.skipped, 1);
  assert.equal((await tinyCache.stats()).count, 0);
  const tinyBudget = createNwdBranchCache({ folder: folder4, now: () => now, budget: 64, autoPrune: false });
  assert.equal(await tinyBudget.store(makePayload()), false);
  assert.equal((await tinyBudget.stats()).count, 0);
});

test('NWD branch orphan pruning removes only stale page files and respects the orphan window', async () => {
  let now = 5_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false });
  const payload = makePayload();
  const identity = identityOf(payload);
  assert.equal(await cache.store(payload), true);
  const dir = await branchDir(folder, true);
  const orphanKey = 'c'.repeat(64);
  const orphanName = `branch-${orphanKey}-orphan-0001.bin.gz`;
  const handle = await dir.getFileHandle(orphanName, { create: true });
  const writable = await handle.createWritable(); await writable.write(new Uint8Array([1, 2, 3])); await writable.close();
  const preserved = await dir.getFileHandle('notes.txt', { create: true });
  const pw = await preserved.createWritable(); await pw.write('keep me'); await pw.close();
  // The fake folder stamps all writes with the current clock; move time past the window.
  now += 1000;
  const kept = await pruneNwdBranchCache(folder, { orphanAgeMs: 5000, now });
  assert.deepEqual(kept.kept, [await nwdBranchKey(identity)]);
  assert.equal((await dirNames(folder)).includes(orphanName), true, 'inside the orphan window');
  now += 10000;
  const pruned = await pruneNwdBranchCache(folder, { orphanAgeMs: 5000, now });
  assert.equal(pruned.removedFiles.includes(orphanName), true);
  assert.equal((await dirNames(folder)).includes(orphanName), false);
  assert.equal((await dirNames(folder)).includes('notes.txt'), true, 'non-cache files are left alone');
  assert.ok(await cache.read(identity), 'the referenced page survives orphan pruning');
  // A missing directory is an empty cache, not an error.
  assert.deepEqual(await pruneNwdBranchCache(fakeFolder('empty')), { kept: [], removed: [], removedFiles: [], bytes: 0 });
});

test('NWD branch cache requires a folder handle or IndexedDB and never uses network storage', () => {
  assert.throws(() => createNwdBranchCache({ folder: null, indexedDB: undefined }), /project folder handle or IndexedDB/);
  assert.equal(typeof pruneNwdBranchCache, 'function');
  assert.equal(NWD_BRANCH_CACHE_ENTRIES, 16);
  assert.equal(NWD_BRANCH_CACHE_BUDGET, 128 * 1024 * 1024);
  assert.equal(NWD_BRANCH_MAX_PAYLOAD_BYTES, 96 * 1024 * 1024);
});


test('NWD chunked pages split by byte budget, keep shared geometry once and rebuild the exact branch', async () => {
  const payload = makeChunkPayload();
  validateNwdBranchPayload(payload);
  const wholeBytes = estimateNwdBranchPayloadBytes(payload);
  const chunkBytes = 1800;
  assert.ok(wholeBytes > chunkBytes, 'the fixture is larger than one chunk budget');
  const chunks = splitNwdBranchChunks(payload, { chunkBytes });
  assert.ok(chunks.length >= 2);
  assert.equal(chunks.some((chunk) => chunk.chunk.elementCount === 0), false, 'a fitting element is not split');
  const encoded = chunks.map((chunk) => encodeNwdBranchChunkPayload(chunk, { maxBytes: chunkBytes }));
  assert.ok(encoded.every(Boolean), 'every encoded chunk stays within the chunk budget');
  assert.ok(encoded.every((bytes) => bytes.byteLength <= chunkBytes));
  assert.ok(encoded.reduce((sum, bytes) => sum + bytes.byteLength, 0) > chunkBytes);
  // Geometry ownership: shared gIdx 2 (elements 2 and 3) is stored exactly once.
  const owners = chunks.flatMap((chunk) => chunk.geometries.map((geometry) => geometry.gIdx));
  assert.deepEqual([...owners].sort(), [0, 1, 2, 3, 4]);
  assert.equal(owners.length, new Set(owners).size, 'every geometry is stored once');
  const sharedRefs = chunks.filter((chunk) => chunk.chunk.geometryRefs.some((ref) => ref.gIdx === 2));
  assert.ok(sharedRefs.length >= 2, 'a later chunk references shared geometry without storing it again');
  assert.equal(sharedRefs.filter((chunk) => chunk.geometries.some((geometry) => geometry.gIdx === 2)).length, 1);
  // Per-chunk element slices and costs tile the whole plan.
  let firstElement = 0, firstPart = 0, source = 0, effective = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i].chunk;
    assert.equal(c.index, i);
    assert.equal(c.count, chunks.length);
    assert.equal(c.firstElement, firstElement);
    assert.equal(c.firstPart, firstPart);
    assert.deepEqual(chunks[i].ids, payload.ids.slice(firstElement, firstElement + c.elementCount));
    source += c.sourceTriangles;
    effective += c.effectiveTriangles;
    firstElement += c.elementCount;
    firstPart += c.partCount;
  }
  assert.equal(firstElement, payload.ids.length);
  assert.equal(firstPart, payload.parts.length);
  assert.equal(source, payload.sourceTriangles);
  assert.equal(effective, payload.effectiveTriangles);
  // Decode every page and rebuild the exact original branch.
  const decoded = encoded.map((bytes) => decodeNwdBranchChunkPayload(bytes, { maxBytes: chunkBytes }));
  const merged = mergeNwdBranchChunks(decoded, {
    ids: payload.ids, guids: payload.elements.map(([guid]) => guid), sourceCosts: payload.sourceCosts
  });
  assert.deepEqual(merged.ids, payload.ids);
  assert.deepEqual(merged.elements, payload.elements);
  assert.deepEqual(merged.meta, payload.meta);
  assert.deepEqual(merged.stats, payload.stats);
  assert.deepEqual(merged.coordinationMatrix, payload.coordinationMatrix);
  assert.equal(merged.sourceTriangles, payload.sourceTriangles);
  assert.equal(merged.effectiveTriangles, payload.effectiveTriangles);
  assert.equal(merged.geometries.length, payload.geometries.length);
  for (let g = 0; g < payload.geometries.length; g++) {
    assert.deepEqual([...merged.geometries[g].positions], [...payload.geometries[g].positions]);
    assert.deepEqual([...merged.geometries[g].normals], [...payload.geometries[g].normals]);
    assert.deepEqual([...merged.geometries[g].indices], [...payload.geometries[g].indices]);
  }
  for (let p = 0; p < payload.parts.length; p++) {
    assert.equal(merged.parts[p].elemIdx, payload.parts[p].elemIdx);
    assert.equal(merged.parts[p].gIdx, payload.parts[p].gIdx);
    assert.equal(merged.parts[p].rgba, payload.parts[p].rgba);
    assert.deepEqual([...merged.parts[p].matrix], [...payload.parts[p].matrix]);
  }
  // Chunk-level validation rejects identity, cost, reference and ordering tampering.
  const badCost = structuredClone(decoded[0]);
  badCost.effectiveTriangles += 1;
  assert.throws(() => validateNwdBranchChunkPayload(badCost), /effective triangle total|rendered triangle count/);
  const badLod = structuredClone(decoded[0]);
  badLod.lod = 0;
  const badAlgorithm = structuredClone(decoded[0]);
  badAlgorithm.algorithm = '';
  assert.throws(() => validateNwdBranchChunkPayload(badLod), /Invalid NWD branch chunk/);
  assert.throws(() => validateNwdBranchChunkPayload(badAlgorithm), /Invalid NWD branch chunk/);
  // A different but structurally valid LOD/algorithm is rejected against the plan/manifest identity.
  assert.equal(chunks[0].lod, 1);
  assert.equal(chunks[0].algorithm, NWD_BRANCH_ALGORITHM);
  const badElem = structuredClone(decoded[0]);
  badElem.parts[0].elemIdx = 5;
  assert.throws(() => validateNwdBranchChunkPayload(badElem), /part element index/);
  const badRef = structuredClone(decoded[0]);
  badRef.chunk.geometryRefs[0].indices = 6;
  assert.throws(() => validateNwdBranchChunkPayload(badRef), /rendered triangle count|geometry reference/);
  assert.throws(() => mergeNwdBranchChunks(decoded.slice(0, -1)), /chunk count mismatch/);
  assert.throws(() => mergeNwdBranchChunks([decoded[1], decoded[0], ...decoded.slice(2)]), /chunk order/);
  assert.throws(() => mergeNwdBranchChunks(decoded, { ids: [...payload.ids].reverse() }), /ordered element ids/);
  assert.throws(() => mergeNwdBranchChunks(decoded, { guids: [...payload.elements.map(([guid]) => guid)].reverse() }), /ordered element guids/);
  assert.throws(() => mergeNwdBranchChunks(decoded, { sourceCosts: [1, 1, 1, 1, 1, 1] }), /source cost total/);
  // A chunk that references geometry neither it nor an earlier chunk stored is rejected.
  const broken = decoded.map((chunk) => structuredClone(chunk));
  broken[0].geometries = [];
  assert.throws(() => mergeNwdBranchChunks(broken), /Invalid NWD branch chunk|geometry referenced before/ );
  // Source costs are required: without them no chunked store can be planned.
  assert.throws(() => splitNwdBranchChunks({ ...payload, sourceCosts: undefined }), /source costs/);
  assert.throws(() => splitNwdBranchChunks(payload, { chunkBytes: 1800, maxChunks: 2 }),
    (error) => error?.code === 'NWD_BRANCH_TOO_MANY_CHUNKS');
  assert.equal(nwdBranchSourceCosts(payload), payload.sourceCosts);
  assert.equal(nwdBranchSourceCosts({ ...payload, sourceCosts: [1, 1, 1, 1, 1, 1] }), null);
  assert.equal(NWD_BRANCH_CHUNK_BYTES, 48 * 1024 * 1024);
  assert.equal(NWD_BRANCH_MAX_CHUNKS, 64);
  assert.equal(NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES, 1024 * 1024 * 1024);
});

test('NWD chunked pages split an oversized element without duplicating element metadata', async () => {
  const ids = [200, 201];
  const costs = [10, 5];
  const elements = [['guid-200', 'TestClass'], ['guid-201', 'TestClass']];
  const meta = Object.fromEntries(elements.map(([guid]) => [guid, metadata(guid)]));
  const geometries = Array.from({ length: 5 }, (_, i) => ({
    mode: null,
    positions: new Float32Array([i, 0, 0, i + 1, 0, 0, i, 1, 0]),
    normals: new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]),
    indices: new Uint32Array([0, 1, 2])
  }));
  const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const parts = [0, 1, 2, 3, 4].map((gIdx, i) => ({
    elemIdx: i < 4 ? 0 : 1, gIdx, matrix: new Float32Array(matrix), rgba: 0xff000000 + i
  }));
  const payload = {
    contentHash: HASH_A, algorithm: NWD_BRANCH_ALGORITHM, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
    indexVersion: INDEX_VERSION, lod: 1, ids, sourceTriangles: 15, effectiveTriangles: 5, sourceCosts: costs,
    elements, parts, meta, stats: { elements: 2, geometries: 5, parts: 5, triangles: 15 },
    coordinationMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], geometries
  };
  const chunks = splitNwdBranchChunks(payload, { chunkBytes: 1700 });
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.some((c) => c.chunk.elementCount === 0), 'an oversized element continues in a chunk with no new element');
  assert.equal(chunks.reduce((n, c) => n + c.chunk.elementCount, 0), 2);
  assert.equal(chunks[0].ids.length, 1);
  assert.equal(chunks[0].chunk.firstElement, 0);
  const continuation = chunks.filter((c) => c.chunk.elementCount === 0);
  assert.ok(continuation.every((c) => c.parts.every((part) => part.elemIdx === 0)));
  assert.equal(chunks.reduce((n, c) => n + c.chunk.sourceTriangles, 0), 15);
  assert.equal(chunks.reduce((n, c) => n + c.chunk.effectiveTriangles, 0), 5);
  const decoded = chunks.map((c) => decodeNwdBranchChunkPayload(encodeNwdBranchChunkPayload(c, { maxBytes: 1700 })));
  const merged = mergeNwdBranchChunks(decoded, { ids, guids: elements.map(([guid]) => guid), sourceCosts: costs });
  assert.deepEqual(merged.ids, ids);
  assert.equal(merged.elements.length, 2);
  assert.equal(merged.parts.length, 5);
  assert.deepEqual(merged.parts.map((part) => part.elemIdx), [0, 0, 0, 0, 1]);
  assert.deepEqual(merged.stats, payload.stats);
  assert.equal(merged.sourceTriangles, 15);
  assert.equal(merged.effectiveTriangles, 5);
});

test('NWD chunked folder cache commits chunk pages atomically, adopts the exact branch and drops stale, corrupt or missing chunks', async () => {
  let now = 6_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false, forceChunked: true, chunkBytes: 3200 });
  const payload = makeChunkPayload();
  const request = chunkRequest(payload);
  const identity = chunkIdentity(payload);
  const key = await nwdBranchKey(identity);
  assert.equal(await cache.storeBranch(payload), true);
  assert.equal(cache.metrics.writes, 1);
  assert.equal(await cache.hasEntries(HASH_A), true);
  let manifest = await readManifest(folder);
  let entry = manifest.entries[key];
  assert.equal(entry.kind, 'chunked');
  assert.ok(entry.chunkCount >= 2);
  assert.equal(entry.elementCount, 6);
  assert.equal(entry.geometryCount, 5);
  assert.equal(entry.partCount, 6);
  assert.equal(entry.sourceTriangles, 54);
  assert.equal(entry.effectiveTriangles, 6);
  assert.deepEqual(entry.stats, { elements: 6, geometries: 5, parts: 6, triangles: 54 });
  assert.equal(entry.chunks.length, entry.chunkCount);
  assert.equal(entry.bytes, entry.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0));
  assert.equal(entry.payloadBytes, entry.chunks.reduce((sum, chunk) => sum + chunk.payloadBytes, 0));
  assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  const chunkName = new RegExp('^branch-' + key + '-[a-z0-9-]+-c[0-9]{4}[.]bin[.]gz$');
  for (const chunk of entry.chunks) {
    assert.match(chunk.file, chunkName);
    assert.ok(chunk.file.endsWith('c' + String(chunk.index).padStart(4, '0') + '.bin.gz'));
    assert.ok(chunk.payloadBytes > 0 && chunk.payloadBytes <= 3200);
    assert.ok(chunk.bytes > 0 && chunk.bytes <= NWD_BRANCH_CACHE_BUDGET);
    assert.match(chunk.idsDigest, /^[0-9a-f]{64}$/);
    assert.match(chunk.guidsDigest, /^[0-9a-f]{64}$/);
  }
  const files = await dirNames(folder);
  assert.equal(files.length, entry.chunkCount + 1);
  assert.deepEqual(files, ['index.json', ...entry.chunks.map((chunk) => chunk.file)].sort());
  const firstRead = await cache.read(request);
  assert.ok(firstRead);
  assert.equal(cache.metrics.hits, 1);
  assert.equal(cache.metrics.reusedBytes, entry.payloadBytes);
  assert.equal(cache.metrics.corrupt, 0);
  assert.deepEqual(firstRead.ids, payload.ids);
  assert.deepEqual(firstRead.elements, payload.elements);
  assert.deepEqual(firstRead.stats, payload.stats);
  assert.equal(firstRead.sourceTriangles, 54);
  assert.equal(firstRead.effectiveTriangles, 6);
  assert.deepEqual([...firstRead.geometries[2].positions], [...payload.geometries[2].positions]);
  assert.deepEqual([...firstRead.parts[5].matrix], [...payload.parts[5].matrix]);
  // A hit only touches usedAt; it does not rewrite any chunk file.
  now += 5000;
  const writesBeforeHit = folder.writes.length;
  const secondRead = await cache.read(request);
  assert.ok(secondRead);
  assert.equal(folder.writes.length, writesBeforeHit + 1, 'only the manifest is rewritten for the LRU stamp');
  assert.equal((await readManifest(folder)).entries[key].usedAt, now);
  // Identity misses address other keys and must not hurt the stored entry.
  for (const other of [
    { ...request, contentHash: HASH_B },
    { ...request, algorithm: 'nwd-branch-v2' },
    { ...request, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION + 1 },
    { ...request, indexVersion: INDEX_VERSION + 1 },
    { ...request, lod: 0.5 },
    { ...request, ids: [...payload.ids].reverse() }
  ]) {
    assert.equal(await cache.read(other), null, JSON.stringify(other.ids));
  }
  assert.equal(cache.metrics.corrupt, 0, 'identity misses are not corruption');
  assert.equal(await cache.hasEntries(HASH_A), true);
  // A per-chunk guid mismatch (same key and same chunk files) drops the entry.
  const badGuids = request.guids.slice();
  badGuids[2] = 'guid-stale';
  assert.equal(await cache.read({ ...request, guids: badGuids }), null);
  assert.equal(cache.metrics.corrupt, 1);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.deepEqual(await dirNames(folder), ['index.json']);
  // A per-chunk source cost mismatch that keeps the whole total also drops it.
  assert.equal(await cache.storeBranch(payload), true);
  assert.equal(await cache.read({ ...request, sourceCosts: [1, 2, 3, 4, 5, 39] }), null);
  assert.equal(cache.metrics.corrupt, 2);
  assert.deepEqual(await dirNames(folder), ['index.json']);
  // Same-size corruption of a middle chunk is caught by SHA-256 and removes every chunk file.
  assert.equal(await cache.storeBranch(payload), true);
  manifest = await readManifest(folder);
  entry = manifest.entries[key];
  const middle = entry.chunks[1];
  const dir = await branchDir(folder, true);
  const corrupted = new Uint8Array(await (await (await dir.getFileHandle(middle.file)).getFile()).arrayBuffer());
  corrupted[corrupted.length - 8] ^= 0xff;
  let writable = await (await dir.getFileHandle(middle.file)).createWritable();
  await writable.write(corrupted); await writable.close();
  assert.equal(await cache.read(request), null);
  assert.equal(cache.metrics.corrupt, 3);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.deepEqual(await dirNames(folder), ['index.json']);
  // A missing chunk is rejected and the remaining chunk files are removed too.
  assert.equal(await cache.storeBranch(payload), true);
  manifest = await readManifest(folder);
  entry = manifest.entries[key];
  await dir.removeEntry(entry.chunks[0].file);
  assert.equal(await cache.read(request), null);
  assert.equal(cache.metrics.corrupt, 4);
  assert.equal(await cache.hasEntries(HASH_A), false);
  assert.deepEqual(await dirNames(folder), ['index.json']);
  // A tampered whole-branch digest is rejected and cleans up the complete chunk set.
  assert.equal(await cache.storeBranch(payload), true);
  manifest = await readManifest(folder);
  manifest.entries[key].sha256 = '0'.repeat(64);
  await writeManifest(folder, manifest);
  assert.equal(await cache.read(request), null);
  assert.equal(cache.metrics.corrupt, 5);
  assert.deepEqual(await dirNames(folder), ['index.json']);

  // Atomic commit: a failed manifest write or chunk close leaves the previous entry intact.
  let failManifest = false, failClose = false;
  const atomicFolder = fakeFolder('atomic', {
    lastModified: () => now,
    failWrite: (_name, path) => failManifest && path.endsWith('/index.json'),
    failClose: (name) => failClose && /^branch-/.test(name)
  });
  const atomic = createNwdBranchCache({ folder: atomicFolder, now: () => now, autoPrune: false, forceChunked: true, chunkBytes: 3200 });
  assert.equal(await atomic.storeBranch(payload), true);
  const baselineManifest = await readManifest(atomicFolder);
  const baselineFiles = await dirNames(atomicFolder);
  const other = makeChunkPayload({ lod: 0.5 });
  failManifest = true;
  assert.equal(await atomic.storeBranch(other), false);
  failManifest = false;
  assert.deepEqual(await dirNames(atomicFolder), baselineFiles, 'a failed manifest commit removes the new chunk files');
  assert.deepEqual((await readManifest(atomicFolder)).entries, baselineManifest.entries);
  assert.ok(await atomic.read(request), 'the previous complete chunked entry stays readable');
  failClose = true;
  assert.equal(await atomic.storeBranch(other), false);
  failClose = false;
  assert.deepEqual(await dirNames(atomicFolder), baselineFiles, 'a failed chunk close leaves no partial file set');
  assert.ok(await atomic.read(request));

  // LRU: a chunked entry occupies one slot and its bytes are the sum of its chunks.
  const lruFolder = fakeFolder('lru', { lastModified: () => now });
  const lru = createNwdBranchCache({ folder: lruFolder, now: () => now, autoPrune: false, forceChunked: true, chunkBytes: 3200, maxEntries: 1 });
  assert.equal(await lru.storeBranch(payload), true);
  const olderFiles = await dirNames(lruFolder);
  assert.ok(olderFiles.length > 2);
  assert.equal(await lru.storeBranch(other), true);
  const afterLru = await readManifest(lruFolder);
  assert.equal(Object.keys(afterLru.entries).length, 1);
  assert.ok(afterLru.entries[await nwdBranchKey(chunkIdentity(other))]);
  const referenced = new Set(['index.json', ...Object.values(afterLru.entries).flatMap((e) => e.chunks.map((chunk) => chunk.file))]);
  assert.deepEqual((await dirNames(lruFolder)).sort(), [...referenced].sort(), 'evicted chunk files are removed');
  assert.equal(await lru.read(request), null);
  assert.ok(await lru.read(chunkRequest(other)));
  // A branch whose compressed chunks cannot fit the cache budget is skipped cleanly.
  const tightFolder = fakeFolder('tight');
  const tight = createNwdBranchCache({ folder: tightFolder, now: () => now, autoPrune: false, forceChunked: true, chunkBytes: 3200, budget: 100 });
  assert.equal(await tight.storeBranch(payload), false);
  assert.ok(tight.metrics.skipped >= 1);
  assert.equal((await tight.stats()).count, 0);
  assert.equal(await tight.hasEntries(HASH_A), false);
  assert.deepEqual(await dirNames(tightFolder), []);
});

test('NWD chunked entries coexist with single pages and pruning removes every chunk file', async () => {
  let now = 7_000_000;
  const folder = fakeFolder('project', { lastModified: () => now });
  const cache = createNwdBranchCache({ folder, now: () => now, autoPrune: false, forceChunked: true, chunkBytes: 3200 });
  // One old-style single page (lod 0.5, ids [0,1]) and one chunked entry (lod 1, ids 100..105).
  const single = makePayload({ lod: 0.5 });
  const singleIdentity = identityOf(single);
  assert.equal(await cache.store(single), true);
  assert.equal(cache.metrics.writes, 1);
  const payload = makeChunkPayload();
  const request = chunkRequest(payload);
  assert.equal(await cache.storeBranch(payload), true);
  const manifest = await readManifest(folder);
  assert.equal(Object.keys(manifest.entries).length, 2);
  const singleEntry = manifest.entries[await nwdBranchKey(singleIdentity)];
  assert.equal(singleEntry.kind, undefined, 'legacy single-page entries keep their shape');
  assert.match(singleEntry.file, /^branch-[0-9a-f]{64}-[a-z0-9-]+[.]bin[.]gz$/);
  const chunkEntry = manifest.entries[await nwdBranchKey(chunkIdentity(payload))];
  assert.equal(chunkEntry.kind, 'chunked');
  assert.ok(await cache.read(singleIdentity), 'a single page still reads next to a chunked entry');
  assert.ok(await cache.read(request), 'a chunked entry still reads next to a single page');
  const filesBefore = await dirNames(folder);
  assert.equal(filesBefore.length, 2 + chunkEntry.chunkCount);
  assert.ok(filesBefore.includes(singleEntry.file));
  // Deleting one chunk file makes prune drop the chunked entry and its remaining chunks, not the single page.
  const dir = await branchDir(folder, true);
  await dir.removeEntry(chunkEntry.chunks[1].file);
  const pruned = await pruneNwdBranchCache(folder, { now });
  assert.ok(pruned.removed.includes(await nwdBranchKey(chunkIdentity(payload))));
  const filesAfter = await dirNames(folder);
  assert.ok(filesAfter.includes(singleEntry.file), 'the unrelated single page remains');
  assert.equal(filesAfter.some((name) => chunkEntry.chunks.some((chunk) => chunk.file === name)), false, 'all chunk files are removed');
  assert.deepEqual(filesAfter.sort(), ['index.json', singleEntry.file].sort());
  assert.ok(await cache.read(singleIdentity));
  assert.equal(await cache.read(request), null);
  // Chunk-shaped orphan files still obey the same 24 h orphan window.
  const orphanName = 'branch-' + 'c'.repeat(64) + '-orphan-0001-c0003.bin.gz';
  const orphan = await dir.getFileHandle(orphanName, { create: true });
  const ow = await orphan.createWritable(); await ow.write(new Uint8Array([1, 2, 3])); await ow.close();
  now += 1000;
  const kept = await pruneNwdBranchCache(folder, { orphanAgeMs: 5000, now });
  assert.equal((await dirNames(folder)).includes(orphanName), true, 'inside the orphan window');
  assert.equal(kept.kept.length, 1);
  now += 10000;
  const cleaned = await pruneNwdBranchCache(folder, { orphanAgeMs: 5000, now });
  assert.ok(cleaned.removedFiles.includes(orphanName));
  assert.equal((await dirNames(folder)).includes(orphanName), false);
  assert.ok(await cache.read(singleIdentity));
});
