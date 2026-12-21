// Project-folder-backed geometry page storage for geometry-stream.js.
//
// geometry-stream.js normally keeps cold vertex pages in IndexedDB Blobs. When
// a project has a picked folder or OPFS store the same pages can live beside the
// project, under the disposable cache/geometry/ directory:
//
//   cache/geometry/index.json        manifest and LRU metadata (commit point)
//   cache/geometry/page-<key>.bin    header + source/display vertex payload
//
// The key is a 128-bit content hash of the exact payload and its source/display
// split. Decoding the same geometry again (a warm reopen of the same branch or
// model) validates and reuses the existing file instead of serializing and
// writing it again. The manifest is bounded by bytes and entries, least recently
// used pages first. Pages that still back a live geometry stream are never
// evicted; files left by interrupted writes are removed only after the orphan
// window, so a concurrent writer cannot lose a file it has not committed yet.

export const GEOMETRY_PAGE_FORMAT = 1;
export const GEOMETRY_PAGE_VERSION = 1;
export const GEOMETRY_PAGE_DIR = 'geometry';
export const GEOMETRY_PAGE_HEADER_BYTES = 48;
export const GEOMETRY_PAGE_BUDGET = 256 * 1024 * 1024;
export const GEOMETRY_PAGE_ENTRIES = 256;
export const GEOMETRY_PAGE_ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

const MANIFEST_FILE = 'index.json';
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const MAX_PAGE_BYTES = 1024 * 1024 * 1024;
const KEY_RE = /^[0-9a-f]{32}$/;
const PAGE_FILE_RE = /^page-([0-9a-f]{32})\.bin$/;
const MISSING_ERRORS = new Set(['NotFoundError', 'TypeMismatchError']);
const MAGIC = [0x4b, 0x47, 0x50, 0x31]; // KGP1
const encoder = new TextEncoder();

// Four independent 32-bit FNV-style lanes over 32-bit words. It is not a
// cryptographic MAC, but 128 bits of content identity plus the file-size and
// header checks make an accidental or tampered collision impractical.
export function createGeometryPageHasher() {
  let a = 0x811c9dc5, b = 0x9e3779b9, c = 0x85ebca6b, d = 0xc2b2ae35;
  let total = 0, tail = 0, tailBytes = 0;
  const block = (word) => {
    a = Math.imul(a ^ word, 16777619);
    b = Math.imul(b ^ word, 2246822519);
    c = Math.imul(c ^ word, 3266489917);
    d = Math.imul(d ^ word, 668265263);
  };
  const avalanche = (value) => {
    let x = value >>> 0;
    x ^= x >>> 16; x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15; x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16;
    return x >>> 0;
  };
  return {
    update(input) {
      const bytes = input instanceof Uint8Array
        ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      total += bytes.length;
      let i = 0;
      if (tailBytes) {
        while (i < bytes.length && tailBytes < 4) tail |= bytes[i++] << (tailBytes++ * 8);
        if (tailBytes === 4) { block(tail >>> 0); tail = 0; tailBytes = 0; }
      }
      for (; i + 3 < bytes.length; i += 4) {
        block((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0);
      }
      while (i < bytes.length) tail |= bytes[i++] << (tailBytes++ * 8);
    },
    digest() {
      if (tailBytes) { block(tail >>> 0); tail = 0; tailBytes = 0; }
      const mix = (lane, factor) => avalanche(Math.imul((lane ^ total) >>> 0, factor));
      const out = [mix(a, 16777619), mix(b, 2246822519), mix(c, 3266489917), mix(d, 668265263)];
      return out.map((value) => value.toString(16).padStart(8, '0')).join('');
    }
  };
}

function feedU32(hasher, value) {
  hasher.update(new Uint8Array([value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255]));
}

// The key covers the split plus every source and display array in page order.
export function geometryPageKey(sourceArrays, displayArrays, split) {
  const hasher = createGeometryPageHasher();
  feedU32(hasher, split);
  for (const array of sourceArrays) hasher.update(array);
  for (const array of displayArrays) hasher.update(array);
  return hasher.digest();
}

async function hashBlobPayload(blob, split) {
  const hasher = createGeometryPageHasher();
  feedU32(hasher, split);
  if (typeof blob.stream === 'function') {
    const reader = blob.stream().getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hasher.update(value);
      }
    } finally { reader.releaseLock(); }
  } else {
    hasher.update(new Uint8Array(await blob.arrayBuffer()));
  }
  return hasher.digest();
}

function keyToBytes(key) {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(key.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function keyFromBytes(bytes) {
  let key = '';
  for (let i = 0; i < 16; i++) key += bytes[i].toString(16).padStart(2, '0');
  return key;
}

function pageName(key) { return 'page-' + key + '.bin'; }

function makePageHeader(key, sourceBytes, displayBytes) {
  const header = new Uint8Array(GEOMETRY_PAGE_HEADER_BYTES);
  header.set(MAGIC, 0);
  const view = new DataView(header.buffer);
  view.setUint32(4, GEOMETRY_PAGE_VERSION, true);
  view.setUint32(8, GEOMETRY_PAGE_HEADER_BYTES, true);
  view.setUint32(12, sourceBytes, true);
  view.setUint32(16, displayBytes, true);
  view.setUint32(20, 0, true);
  header.set(keyToBytes(key), 24);
  return header;
}

async function readPageHeader(file) {
  if (!(file instanceof Blob) || file.size < GEOMETRY_PAGE_HEADER_BYTES) return null;
  const bytes = new Uint8Array(await file.slice(0, GEOMETRY_PAGE_HEADER_BYTES).arrayBuffer());
  if (bytes.length !== GEOMETRY_PAGE_HEADER_BYTES) return null;
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC[i]) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== GEOMETRY_PAGE_VERSION) return null;
  if (view.getUint32(8, true) !== GEOMETRY_PAGE_HEADER_BYTES) return null;
  if (view.getUint32(20, true) !== 0) return null;
  const sourceBytes = view.getUint32(12, true);
  const displayBytes = view.getUint32(16, true);
  if (!sourceBytes || !displayBytes) return null;
  if (GEOMETRY_PAGE_HEADER_BYTES + sourceBytes + displayBytes > MAX_PAGE_BYTES) return null;
  const key = keyFromBytes(bytes.subarray(24, 40));
  if (!KEY_RE.test(key)) return null;
  return { key, sourceBytes, displayBytes };
}

// A cached file is trusted only after its header, sizes and full payload hash
// match the caller's page. The streaming hash avoids holding a second copy of
// the page in memory.
async function verifyPageFile(file, expected) {
  if (!(file instanceof Blob)) return false;
  if (file.size !== GEOMETRY_PAGE_HEADER_BYTES + expected.sourceBytes + expected.displayBytes) return false;
  let header;
  try { header = await readPageHeader(file); } catch { return false; }
  if (!header || header.key !== expected.key
      || header.sourceBytes !== expected.sourceBytes || header.displayBytes !== expected.displayBytes) return false;
  const hasher = createGeometryPageHasher();
  feedU32(hasher, expected.sourceBytes);
  if (typeof file.stream !== 'function') {
    hasher.update(new Uint8Array(await file.slice(GEOMETRY_PAGE_HEADER_BYTES).arrayBuffer()));
    return hasher.digest() === expected.key;
  }
  const reader = file.slice(GEOMETRY_PAGE_HEADER_BYTES).stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hasher.update(value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    return false;
  } finally { reader.releaseLock(); }
  return hasher.digest() === expected.key;
}

function emptyManifest() {
  return { format: GEOMETRY_PAGE_FORMAT, version: GEOMETRY_PAGE_VERSION, pages: {} };
}

function validEntry(key, entry) {
  if (!KEY_RE.test(key) || !entry || typeof entry !== 'object') return false;
  if (entry.file !== pageName(key)) return false;
  const { bytes, sourceBytes, displayBytes, savedAt, usedAt } = entry;
  if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(sourceBytes) || !Number.isSafeInteger(displayBytes)) return false;
  if (sourceBytes <= 0 || displayBytes <= 0 || bytes > MAX_PAGE_BYTES) return false;
  if (bytes !== GEOMETRY_PAGE_HEADER_BYTES + sourceBytes + displayBytes) return false;
  if (!Number.isFinite(savedAt) || !Number.isFinite(usedAt)) return false;
  return true;
}

// Missing pages are an empty cache. A malformed manifest is treated as corrupt
// and rewritten from valid entries; invalid entries are dropped here and their
// page files are removed by prune or overwritten when the page is stored again.
async function readManifest(dir) {
  let text;
  try {
    const file = await (await dir.getFileHandle(MANIFEST_FILE)).getFile();
    if (file.size > MAX_MANIFEST_BYTES) return { manifest: emptyManifest(), changed: true, dropped: [] };
    text = await file.text();
  } catch (error) {
    if (MISSING_ERRORS.has(error?.name)) return { manifest: emptyManifest(), changed: false, dropped: [] };
    return { manifest: emptyManifest(), changed: true, dropped: [] };
  }
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { manifest: emptyManifest(), changed: true, dropped: [] }; }
  if (!parsed || parsed.format !== GEOMETRY_PAGE_FORMAT || parsed.version !== GEOMETRY_PAGE_VERSION
      || !parsed.pages || typeof parsed.pages !== 'object' || Array.isArray(parsed.pages)) {
    return { manifest: emptyManifest(), changed: true, dropped: [] };
  }
  const pages = {};
  const dropped = [];
  let changed = false;
  for (const key of Object.keys(parsed.pages)) {
    const entry = parsed.pages[key];
    if (!validEntry(key, entry)) {
      changed = true;
      // Only derives a safe page file name; an arbitrary entry.file is never used.
      if (KEY_RE.test(key)) dropped.push(key);
      continue;
    }
    pages[key] = {
      file: entry.file, bytes: entry.bytes, sourceBytes: entry.sourceBytes, displayBytes: entry.displayBytes,
      savedAt: entry.savedAt, usedAt: entry.usedAt
    };
  }
  return { manifest: { format: GEOMETRY_PAGE_FORMAT, version: GEOMETRY_PAGE_VERSION, pages }, changed, dropped };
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

async function writeManifest(dir, manifest) {
  const bytes = encoder.encode(JSON.stringify(manifest));
  if (bytes.byteLength > MAX_MANIFEST_BYTES) throw new Error('Geometry page manifest is too large.');
  await writeFileAtomic(dir, MANIFEST_FILE, bytes);
}

async function getCacheRoot(folder, create) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle(GEOMETRY_PAGE_DIR, { create });
}

// All manifest read-modify-write cycles for one project folder are serialized.
// Page files are written outside the lock; their names are deterministic, so a
// concurrent writer of the same content cannot create a duplicate.
const folderQueues = new WeakMap();
function withFolderLock(folder, task) {
  const previous = folderQueues.get(folder) || Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  folderQueues.set(folder, next.catch(() => {}));
  return next;
}

// Content keys referenced by a live page for this folder object. Prune never
// evicts them, even when live geometry temporarily exceeds the cache budget.
const activePages = new WeakMap();
function activeFor(folder) {
  let map = activePages.get(folder);
  if (!map) { map = new Map(); activePages.set(folder, map); }
  return map;
}
function activate(folder, key) {
  const map = activeFor(folder);
  map.set(key, (map.get(key) || 0) + 1);
}
function deactivate(folder, key) {
  const map = activePages.get(folder);
  if (!map) return;
  const next = (map.get(key) || 0) - 1;
  if (next > 0) map.set(key, next); else map.delete(key);
}

function isFolder(folder) {
  return Boolean(folder) && typeof folder.getDirectoryHandle === 'function';
}

async function pruneLocked(folder, dir, options = {}) {
  const {
    budget = GEOMETRY_PAGE_BUDGET, maxEntries = GEOMETRY_PAGE_ENTRIES,
    orphanAgeMs = GEOMETRY_PAGE_ORPHAN_AGE_MS, now = Date.now(), keepKeys = []
  } = options;
  const state = await readManifest(dir);
  const manifest = state.manifest;
  let changed = state.changed;
  const active = activePages.get(folder) || new Map();
  const removed = [];
  // Entries rejected by the manifest parser still name a safe, content-keyed
  // page file. Remove that file now unless a live page still references it.
  for (const key of state.dropped || []) {
    if (active.has(key)) continue;
    try { await dir.removeEntry(pageName(key)); } catch {}
    if (!removed.includes(key)) removed.push(key);
  }

  // Structural validation: drop entries whose file is missing, truncated or
  // does not match the header. The full payload hash is checked when a page is
  // actually reused; scanning hundreds of pages must stay cheap.
  for (const key of Object.keys(manifest.pages)) {
    const entry = manifest.pages[key];
    let valid = validEntry(key, entry);
    if (valid) {
      try {
        const file = await (await dir.getFileHandle(entry.file)).getFile();
        const header = await readPageHeader(file);
        valid = file.size === entry.bytes && Boolean(header)
          && header.key === key && header.sourceBytes === entry.sourceBytes
          && header.displayBytes === entry.displayBytes;
      } catch { valid = false; }
    }
    if (!valid) {
      delete manifest.pages[key];
      changed = true;
      if (!active.has(key)) {
        try { await dir.removeEntry(pageName(key)); } catch {}
        removed.push(key);
      }
    }
  }

  // LRU retention: live pages and explicitly kept keys are fixed; everything
  // else is retained while it fits the remaining byte and entry budgets.
  const keep = new Set(keepKeys || []);
  const keys = Object.keys(manifest.pages);
  const fixed = keys.filter((key) => active.has(key) || keep.has(key));
  const fixedSet = new Set(fixed);
  const candidates = keys.filter((key) => !fixedSet.has(key)).sort((a, b) =>
    (manifest.pages[b].usedAt - manifest.pages[a].usedAt)
    || (manifest.pages[b].savedAt - manifest.pages[a].savedAt) || a.localeCompare(b));
  let bytes = 0;
  for (const key of fixed) bytes += manifest.pages[key].bytes;
  let slots = Math.max(0, maxEntries - fixed.length);
  const kept = [...fixed];
  for (const key of candidates) {
    const entry = manifest.pages[key];
    if (slots > 0 && bytes + entry.bytes <= budget) {
      kept.push(key);
      bytes += entry.bytes;
      slots--;
    } else {
      delete manifest.pages[key];
      changed = true;
      try { await dir.removeEntry(entry.file); } catch {}
      removed.push(key);
    }
  }

  // Unreferenced files come from interrupted writes or a lost manifest. They
  // stay for the orphan window so a concurrent writer can still commit them.
  const referenced = new Set(Object.values(manifest.pages).map((entry) => entry.file));
  try {
    for await (const [name, handle] of dir.entries()) {
      if (handle?.kind !== 'file' || name === MANIFEST_FILE || referenced.has(name)) continue;
      const match = PAGE_FILE_RE.exec(name);
      if (match && active.has(match[1])) continue;
      let modified = 0;
      try { modified = Number((await handle.getFile()).lastModified) || 0; } catch {}
      if (now - modified >= orphanAgeMs) {
        try { await dir.removeEntry(name); removed.push(name); } catch {}
      }
    }
  } catch { /* A partial scan still prunes the entries it read. */ }

  if (changed) {
    try { await writeManifest(dir, manifest); } catch { /* retried on the next prune/store */ }
  }
  return { kept: kept.sort(), removed, bytes };
}

// Removes invalid and least-recently-used pages, plus orphan files older than
// the orphan window. Called by the project store when the model list changes,
// and after page writes through createGeometryPageCache().
export async function pruneGeometryPageCache(folder, options = {}) {
  if (!isFolder(folder)) return { kept: [], removed: [], bytes: 0 };
  return withFolderLock(folder, async () => {
    let dir;
    try { dir = await getCacheRoot(folder, false); } catch { return { kept: [], removed: [], bytes: 0 }; }
    return pruneLocked(folder, dir, {
      budget: GEOMETRY_PAGE_BUDGET, maxEntries: GEOMETRY_PAGE_ENTRIES,
      orphanAgeMs: GEOMETRY_PAGE_ORPHAN_AGE_MS, now: Date.now(), ...options
    });
  });
}

export function createGeometryPageCache({
  folder, budget = GEOMETRY_PAGE_BUDGET, maxEntries = GEOMETRY_PAGE_ENTRIES,
  orphanAgeMs = GEOMETRY_PAGE_ORPHAN_AGE_MS, now = () => Date.now(), autoPrune = true
} = {}) {
  if (!isFolder(folder)) throw new TypeError('A project folder handle is required for the geometry page cache.');
  const clock = typeof now === 'function' ? now : () => Date.now();
  const metrics = { hits: 0, misses: 0, writes: 0, reusedBytes: 0, writtenBytes: 0 };
  let pruneTimer = null;

  function schedulePrune() {
    if (!autoPrune || pruneTimer !== null) return;
    pruneTimer = setTimeout(() => {
      pruneTimer = null;
      prune().catch(() => {});
    }, 200);
    pruneTimer?.unref?.();
  }

  function makeHandle(file, key, sourceBytes, displayBytes) {
    const total = sourceBytes + displayBytes;
    let released = false;
    return {
      key, sourceBytes, displayBytes, size: total,
      slice(start = 0, end = total) {
        const from = Math.max(0, Math.min(total, Math.trunc(start) || 0));
        const to = Math.max(from, Math.min(total, end === undefined ? total : Math.trunc(end) || 0));
        return file.slice(GEOMETRY_PAGE_HEADER_BYTES + from, GEOMETRY_PAGE_HEADER_BYTES + to);
      },
      async arrayBuffer() {
        return await file.slice(GEOMETRY_PAGE_HEADER_BYTES, GEOMETRY_PAGE_HEADER_BYTES + total).arrayBuffer();
      },
      release() {
        if (released) return;
        released = true;
        deactivate(folder, key);
        schedulePrune();
      }
    };
  }

  async function prune(options = {}) {
    return await withFolderLock(folder, async () => {
      let dir;
      try { dir = await getCacheRoot(folder, false); } catch { return { kept: [], removed: [], bytes: 0 }; }
      return pruneLocked(folder, dir, {
        budget, maxEntries, orphanAgeMs, now: clock(), ...options
      });
    });
  }

  // store(blob, { split, sourceArrays, displayArrays })
  // Returns a Blob-like handle (size + slice + optional release) whose payload
  // is exactly the page payload in blob. Reuses a validated page of the same
  // content, otherwise writes a new page file and commits the manifest last.
  async function store(blob, meta = {}) {
    if (!(blob instanceof Blob)) throw new TypeError('Geometry page payload must be a Blob.');
    const split = meta?.split;
    if (!Number.isSafeInteger(split) || split <= 0 || split >= blob.size) {
      throw new TypeError('Geometry page source split is invalid.');
    }
    const displayBytes = blob.size - split;
    const bytes = blob.size + GEOMETRY_PAGE_HEADER_BYTES;
    if (bytes > MAX_PAGE_BYTES) throw new RangeError('Geometry page exceeds the maximum page size.');
    let key;
    if (Array.isArray(meta.sourceArrays) && Array.isArray(meta.displayArrays)) {
      // The key covers the arrays exactly as geometry-stream.js put them in the
      // Blob; reject mismatched metadata instead of writing an unverifiable page.
      let sourceTotal = 0;
      for (const array of meta.sourceArrays) sourceTotal += array.byteLength;
      if (sourceTotal !== split) throw new TypeError('Geometry page source arrays do not match the split.');
      let total = sourceTotal;
      for (const array of meta.displayArrays) total += array.byteLength;
      if (total !== blob.size) throw new TypeError('Geometry page arrays do not match the payload size.');
      key = geometryPageKey(meta.sourceArrays, meta.displayArrays, split);
    } else {
      key = await hashBlobPayload(blob, split);
    }
    const expected = { key, sourceBytes: split, displayBytes };
    const name = pageName(key);

    // 1. Validate and reuse a page of the same content, touching its LRU stamp.
    const reused = await withFolderLock(folder, async () => {
      let dir;
      try { dir = await getCacheRoot(folder, true); } catch { return null; }
      const state = await readManifest(dir);
      const manifest = state.manifest;
      let changed = state.changed;
      const existing = manifest.pages[key];
      let file = null;
      try { file = await (await dir.getFileHandle(name)).getFile(); } catch {}
      const valid = Boolean(file) && file.size === bytes && await verifyPageFile(file, expected);
      if (valid) {
        const stamp = clock();
        const previous = existing && validEntry(key, existing) && existing.bytes === bytes
          && existing.sourceBytes === split && existing.displayBytes === displayBytes ? existing : null;
        manifest.pages[key] = previous
          ? { ...previous, usedAt: stamp }
          : { file: name, bytes, sourceBytes: split, displayBytes, savedAt: stamp, usedAt: stamp };
        await writeManifest(dir, manifest);
        activate(folder, key);
        metrics.hits++;
        metrics.reusedBytes += blob.size;
        try { await pruneLocked(folder, dir, { budget, maxEntries, orphanAgeMs, now: clock(), keepKeys: [key] }); } catch {}
        return makeHandle(file, key, split, displayBytes);
      }
      if (existing) { delete manifest.pages[key]; changed = true; }
      if (file) { try { await dir.removeEntry(name); } catch {} }
      if (changed) { try { await writeManifest(dir, manifest); } catch {} }
      return null;
    });
    if (reused) return reused;

    // 2. Write the page file. FileSystemWritableFileStream swaps the file on
    // close(), so readers see either the previous file or the complete new one.
    const dir = await getCacheRoot(folder, true);
    const pageHandle = await dir.getFileHandle(name, { create: true });
    const writable = await pageHandle.createWritable();
    try {
      await writable.write(makePageHeader(key, split, displayBytes));
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch {}
      throw error;
    }
    const file = await (await dir.getFileHandle(name)).getFile();
    let header = null;
    try { header = await readPageHeader(file); } catch {}
    if (file.size !== bytes || !header || header.key !== key
        || header.sourceBytes !== split || header.displayBytes !== displayBytes) {
      try { await dir.removeEntry(name); } catch {}
      throw new Error('Geometry page write validation failed.');
    }

    // 3. Commit the manifest entry and prune under the same lock. The new page
    // is active before prune runs, so the cache budget cannot evict it.
    activate(folder, key);
    try {
      await withFolderLock(folder, async () => {
        const state = await readManifest(dir);
        const stamp = clock();
        state.manifest.pages[key] = {
          file: name, bytes, sourceBytes: split, displayBytes, savedAt: stamp, usedAt: stamp
        };
        await writeManifest(dir, state.manifest);
        try { await pruneLocked(folder, dir, { budget, maxEntries, orphanAgeMs, now: clock(), keepKeys: [key] }); } catch {}
      });
    } catch (error) {
      deactivate(folder, key);
      throw error;
    }
    metrics.misses++;
    metrics.writes++;
    metrics.writtenBytes += blob.size;
    return makeHandle(file, key, split, displayBytes);
  }

  async function stats() {
    return await withFolderLock(folder, async () => {
      let dir;
      try { dir = await getCacheRoot(folder, false); } catch { return { count: 0, bytes: 0, keys: [] }; }
      const state = await readManifest(dir);
      const keys = Object.keys(state.manifest.pages);
      return {
        count: keys.length,
        bytes: keys.reduce((sum, key) => sum + state.manifest.pages[key].bytes, 0),
        keys
      };
    });
  }

  return { folder, store, prune, stats, metrics };
}
