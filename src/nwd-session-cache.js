// Bump this version when the session index layout or the parsing rules change.
export const INDEX_VERSION = 6;
export const CACHE_BUDGET = 640 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 1536 * 1024 * 1024;
const STREAM_CHUNK = 256 * 1024;
const STORE = 'indexes';
const INDEX_TABLES = {
  occ: {
    parent: Int32Array, depth: Uint32Array, tag: Uint8Array, childStart: Int32Array,
    children: Int32Array, guidOff: Int32Array, nameOff: Uint32Array, nameLen: Uint32Array,
    classOff: Uint32Array, x: Int32Array
  },
  names: { nameBlob: Uint8Array, classBlob: Uint8Array, guidBlob: Uint8Array },
  properties: { nodes: Uint32Array, offsets: Uint32Array, refs: Int32Array },
  geometry: {
    recLen: Int32Array, recOff: Float64Array, recTris: Int32Array, recBounds: Float32Array,
    chunkStart: Float64Array
  }
};

// Project-folder cache layout:
//   <project>/cache/nwd/<contentHash>/index.json         manifest (commit point)
//   <project>/cache/nwd/<contentHash>/payload-*.bin      concatenated gzip table streams
//   <project>/cache/nwd/<contentHash>/inline-*.jsonl.gz  gzipped NDJSON property tabs
// The large property-tab array stays out of index.json and is streamed as NDJSON,
// so huge models do not build one giant JSON string in memory. Payloads use
// unique names and index.json is written last: a reader sees either the previous
// complete set or the new complete set. Files without a manifest are never
// trusted and are removed only after they have gone stale.
export const FOLDER_INDEX_FORMAT = 1;
export const FOLDER_CACHE_ENTRIES = 2;
export const FOLDER_CACHE_DIR = 'nwd';
const MANIFEST_FILE = 'index.json';
const PAYLOAD_FILE_RE = /^payload-[a-z0-9-]{8,80}\.bin$/i;
const INLINE_FILE_RE = /^inline-[a-z0-9-]{8,80}\.jsonl\.gz$/i;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
const CACHE_KEY_RE = /^[0-9a-f]{64}$/;
const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MISSING_ERRORS = new Set(['NotFoundError', 'TypeMismatchError']);

function compressTable(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let offset = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (offset === bytes.length) {
        controller.close();
        return;
      }
      const end = Math.min(offset + STREAM_CHUNK, bytes.length);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    }
  });
  return new Response(source.pipeThrough(new CompressionStream('gzip'))).blob();
}

async function restoreTable(blob, Type, length) {
  const array = new Type(length);
  const bytes = new Uint8Array(array.buffer);
  const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, offset);
      offset += value.length;
    }
    if (offset !== bytes.length) throw new Error('Incomplete NWD index table');
    return array;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function packNwdSessionIndex({ seg, unitScale, hier, geometry }, sourceSize) {
  const { count, occ, nameBlob, classBlob, guidBlob, properties } = hier;
  const { counts, externalSlots, inline } = properties;
  const tables = { occ, names: { nameBlob, classBlob, guidBlob }, properties, geometry };
  const parts = [];
  const lengths = {};
  const sizes = {};
  let unpackedBytes = 0;
  let compressedBytes = 0;
  for (const [group, fields] of Object.entries(INDEX_TABLES)) {
    lengths[group] = {};
    sizes[group] = {};
    for (const name of Object.keys(fields)) {
      const array = tables[group][name];
      unpackedBytes += array.byteLength;
      if (unpackedBytes > MAX_UNPACKED_BYTES) return null;
      const compressed = await compressTable(array);
      compressedBytes += compressed.size;
      if (compressedBytes > CACHE_BUDGET) return null;
      parts.push(compressed);
      lengths[group][name] = array.length;
      sizes[group][name] = compressed.size;
    }
  }
  const record = {
    version: INDEX_VERSION, sourceSize, seg, unitScale, count, counts, externalSlots, inline,
    lengths, sizes, blob: new Blob(parts)
  };
  // Never persist a record that could not be restored by the reader.
  return validIndexHeader(record, sourceSize) && record.blob.size === compressedBytes ? record : null;
}

function validIndexMetadata(record, sourceSize, requireInline = true) {
  if (record?.version !== INDEX_VERSION || record.sourceSize !== sourceSize
      || !Number.isSafeInteger(record.count) || record.count < 1
      || ![1, 0.3048].includes(record.unitScale)) return false;
  const { seg, lengths } = record;
  const inSource = (offset, length) => Number.isSafeInteger(offset) && offset >= 0
    && Number.isSafeInteger(length) && length > 0 && length <= sourceSize - offset;
  const stream = (entry) => entry && inSource(entry.offset, entry.compressedLength);
  if (!stream(seg?.fragments) || !Array.isArray(seg.chunks) || !seg.chunks.every(stream)
      || (seg.guidStore && !stream(seg.guidStore)) || (seg.sharedNodes && !stream(seg.sharedNodes))
      || (seg.properties && !inSource(seg.properties.offset, seg.properties.length))
      || !Array.isArray(record.counts) || (requireInline && !Array.isArray(record.inline))) return false;

  const occ = lengths?.occ;
  const props = lengths?.properties;
  const geo = lengths?.geometry;
  return occ && props && geo && Object.keys(INDEX_TABLES.occ).every((key) => {
    if (key === 'childStart') return occ[key] === record.count + 1;
    if (key === 'children') return occ[key] === record.count - 1;
    return occ[key] === record.count;
  }) && props.offsets === props.nodes + 1 && geo.recOff === geo.recLen && geo.recTris === geo.recLen
    && geo.recBounds === 6 * geo.recLen && geo.chunkStart === seg.chunks.length + 1;
}

function validIndexHeader(record, sourceSize) {
  return record?.blob instanceof Blob && record.blob.size <= CACHE_BUDGET
    && validIndexMetadata(record, sourceSize);
}

export async function unpackNwdSessionIndex(record, sourceSize) {
  if (!validIndexHeader(record, sourceSize)) return null;
  const tables = {};
  let offset = 0;
  let unpackedBytes = 0;
  for (const [group, fields] of Object.entries(INDEX_TABLES)) {
    tables[group] = {};
    for (const [name, Type] of Object.entries(fields)) {
      const length = record.lengths[group]?.[name];
      const size = record.sizes?.[group]?.[name];
      if (!Number.isSafeInteger(length) || length < 0 || !Number.isSafeInteger(size) || size <= 0) return null;
      unpackedBytes += length * Type.BYTES_PER_ELEMENT;
      const end = offset + size;
      if (end > record.blob.size || unpackedBytes > MAX_UNPACKED_BYTES) return null;
      tables[group][name] = { Type, length, offset, end };
      offset = end;
    }
  }
  if (offset !== record.blob.size) return null;
  for (const fields of Object.values(tables)) {
    for (const [name, { Type, length, offset, end }] of Object.entries(fields)) {
      fields[name] = await restoreTable(record.blob.slice(offset, end), Type, length);
    }
  }
  return {
    seg: record.seg, unitScale: record.unitScale,
    hier: {
      count: record.count, occ: tables.occ, ...tables.names,
      properties: { ...tables.properties, counts: record.counts, externalSlots: record.externalSlots, inline: record.inline }
    },
    geometry: tables.geometry
  };
}

let connection;
function openDatabase() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('portal-nwd-session-index', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'hash' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    connection = null;
    throw error;
  });
  return connection;
}

export async function readNwdSessionIndex(hash, sourceSize) {
  const db = await openDatabase();
  const record = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(hash);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return unpackNwdSessionIndex(record, sourceSize);
}

async function writeNwdSessionIndexToIndexedDb(hash, packed) {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(STORE);
    const existing = store.getAll();
    existing.onsuccess = () => {
      let remaining = CACHE_BUDGET - packed.blob.size;
      let entries = 1;
      for (const record of existing.result.sort((a, b) => b.savedAt - a.savedAt)) {
        if (record.hash === hash) continue;
        if (record.version !== INDEX_VERSION || !(record.blob instanceof Blob)
            || entries >= 2 || record.blob.size > remaining) {
          store.delete(record.hash);
        } else {
          remaining -= record.blob.size;
          entries++;
        }
      }
      store.put({ ...packed, hash, savedAt: Date.now() });
    };
    existing.onerror = () => reject(existing.error);
  });
}

export async function saveNwdSessionIndex(hash, sourceSize, index) {
  const packed = await packNwdSessionIndex(index, sourceSize);
  if (!packed) return false;
  await writeNwdSessionIndexToIndexedDb(hash, packed);
  return true;
}

function isCacheKey(hash) {
  return typeof hash === 'string' && CACHE_KEY_RE.test(hash);
}

function newRandomId() {
  return globalThis.crypto?.randomUUID?.()
    || `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 12)}`;
}

async function getFolderCacheRoot(folder, create) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle(FOLDER_CACHE_DIR, { create });
}

async function writeFileAtomically(dir, name, data) {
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

// NDJSON keeps the large inline property-tab array out of the JSON manifest and
// avoids materialising the whole array as one string while writing or reading.
function inlineTabsStream(tabs) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index >= tabs.length) {
        controller.close();
        return;
      }
      const end = Math.min(index + 256, tabs.length);
      let text = '';
      for (; index < end; index++) text += JSON.stringify(tabs[index]) + '\n';
      controller.enqueue(new TextEncoder().encode(text));
    }
  });
}

async function writeInlineTabsAtomically(dir, name, tabs) {
  // The streamed NDJSON keeps write memory bounded; only the compressed blob
  // (much smaller than the tab array) is held before the atomic file write.
  const compressed = await new Response(inlineTabsStream(tabs).pipeThrough(new CompressionStream('gzip'))).blob();
  await writeFileAtomically(dir, name, compressed);
}

async function restoreInlineTabs(file, count) {
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder();
  const tabs = [];
  const accept = (line) => {
    if (!line) return;
    if (tabs.length >= count) throw new Error('Too many inline NWD property tabs');
    const tab = JSON.parse(line);
    if (!tab || typeof tab.name !== 'string' || !Array.isArray(tab.properties)) {
      throw new Error('Invalid inline NWD property tab');
    }
    tabs.push(tab);
  };
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = rest.indexOf('\n')) >= 0) {
        accept(rest.slice(0, newline));
        rest = rest.slice(newline + 1);
      }
    }
    rest += decoder.decode();
    accept(rest);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (tabs.length !== count) throw new Error('Inline NWD property tab count does not match the manifest');
  return tabs;
}

async function deleteFolderNwdSessionDir(folder, hash) {
  if (!isCacheKey(hash)) return false;
  try {
    const root = await getFolderCacheRoot(folder, false);
    await root.removeEntry(hash, { recursive: true });
    return true;
  } catch { return false; }
}

export async function deleteFolderNwdSessionIndex(folder, hash) {
  return deleteFolderNwdSessionDir(folder, hash);
}

function validFolderManifest(manifest, hash, sourceSize) {
  if (!manifest || manifest.format !== FOLDER_INDEX_FORMAT || manifest.hash !== hash
      || manifest.sourceSize !== sourceSize || manifest.version !== INDEX_VERSION) return null;
  const record = manifest.index;
  const payload = manifest.payload;
  const inline = manifest.inline;
  if (!record || !payload || !inline
      || !PAYLOAD_FILE_RE.test(payload.file || '') || !INLINE_FILE_RE.test(inline.file || '')
      || !Number.isSafeInteger(payload.bytes) || payload.bytes <= 0 || payload.bytes > CACHE_BUDGET
      || !Number.isSafeInteger(inline.bytes) || inline.bytes <= 0 || inline.bytes > CACHE_BUDGET
      || !Number.isSafeInteger(inline.count) || inline.count < 0
      || !Number.isFinite(manifest.savedAt)) return null;
  // The inline array is restored from its own stream, so the JSON half cannot
  // be validated for it yet; its count and file size are checked here.
  if (!validIndexMetadata(record, sourceSize, false)) return null;
  return {
    record, payloadFile: payload.file, payloadBytes: payload.bytes,
    inlineFile: inline.file, inlineBytes: inline.bytes, inlineCount: inline.count,
    savedAt: manifest.savedAt
  };
}

function validFolderManifestForScan(manifest, hash) {
  if (!manifest || manifest.format !== FOLDER_INDEX_FORMAT || manifest.hash !== hash) return null;
  const sourceSize = manifest.sourceSize;
  if (!Number.isSafeInteger(sourceSize) || sourceSize <= 0) return null;
  return validFolderManifest(manifest, hash, sourceSize);
}

async function inspectFolderNwdEntry(dir, hash) {
  let manifestBlob;
  try {
    manifestBlob = await (await dir.getFileHandle(MANIFEST_FILE)).getFile();
  } catch (error) {
    return { state: MISSING_ERRORS.has(error?.name) ? 'uncommitted' : 'invalid' };
  }
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(await manifestBlob.arrayBuffer())); }
  catch { return { state: 'invalid' }; }
  const parsed = validFolderManifestForScan(manifest, hash);
  if (!parsed) return { state: 'invalid' };
  let payload;
  let inline;
  try {
    payload = await (await dir.getFileHandle(parsed.payloadFile)).getFile();
    inline = await (await dir.getFileHandle(parsed.inlineFile)).getFile();
  }
  catch { return { state: 'invalid' }; }
  if (!(payload instanceof Blob) || payload.size !== parsed.payloadBytes
      || !(inline instanceof Blob) || inline.size !== parsed.inlineBytes) return { state: 'invalid' };
  return {
    state: 'valid', savedAt: parsed.savedAt,
    payloadFile: parsed.payloadFile, inlineFile: parsed.inlineFile,
    bytes: payload.size + inline.size + (manifestBlob.size || 0)
  };
}

async function newestFileTime(dir) {
  let newest = null;
  try {
    for await (const [, handle] of dir.entries()) {
      if (handle?.kind !== 'file') continue;
      try {
        const file = await handle.getFile();
        if (Number.isFinite(file.lastModified)) newest = Math.max(newest ?? 0, file.lastModified);
      } catch {}
    }
  } catch {}
  return newest;
}

async function removeUnreferencedFiles(dir, keepFiles) {
  try {
    for await (const [name, handle] of dir.entries()) {
      if (handle?.kind !== 'file' || name === MANIFEST_FILE || keepFiles.includes(name)) continue;
      try { await dir.removeEntry(name); } catch {}
    }
  } catch {}
}

// Keeps at most FOLDER_CACHE_ENTRIES validated hashes and at most CACHE_BUDGET
// compressed bytes in <project>/cache/nwd. Corrupt committed entries, payloads
// left by an interrupted write and files not referenced by a manifest are removed.
export async function pruneFolderNwdSessionCache(folder, options = {}) {
  const {
    keepHash = null, budget = CACHE_BUDGET, maxEntries = FOLDER_CACHE_ENTRIES,
    orphanAgeMs = ORPHAN_MAX_AGE_MS, now = Date.now()
  } = options;
  const result = { kept: [], removed: [] };
  if (!folder || typeof folder.getDirectoryHandle !== 'function') return result;
  let root;
  try { root = await getFolderCacheRoot(folder, false); } catch { return result; }

  const entries = [];
  const invalid = [];
  try {
    for await (const [name, handle] of root.entries()) {
      if (handle?.kind !== 'directory' || !isCacheKey(name)) { invalid.push(name); continue; }
      const inspected = await inspectFolderNwdEntry(handle, name);
      if (inspected.state === 'valid') {
        entries.push({ name, dir: handle, ...inspected });
      } else if (inspected.state === 'invalid') {
        invalid.push(name);
      } else {
        const newest = await newestFileTime(handle);
        if (newest !== null && now - newest > orphanAgeMs) invalid.push(name);
      }
    }
  } catch { /* A partial scan still prunes the entries it read. */ }
  for (const name of invalid) {
    try { await root.removeEntry(name, { recursive: true }); result.removed.push(name); } catch {}
  }

  const current = keepHash ? entries.find((entry) => entry.name === keepHash) : null;
  const others = entries
    .filter((entry) => entry.name !== keepHash)
    .sort((a, b) => (b.savedAt - a.savedAt) || a.name.localeCompare(b.name));
  const kept = [];
  const dropped = [];
  let remaining = budget - (current?.bytes || 0);
  let slots = Math.max(0, maxEntries - (current ? 1 : 0));
  for (const entry of others) {
    if (slots <= 0 || entry.bytes > remaining) { dropped.push(entry.name); continue; }
    kept.push(entry);
    remaining -= entry.bytes;
    slots--;
  }
  for (const name of dropped) {
    try { await root.removeEntry(name, { recursive: true }); result.removed.push(name); } catch {}
  }
  result.kept.push(...kept.map((entry) => entry.name));
  if (current) {
    result.kept.push(current.name);
    // Only the hash this prune was called for is known not to have a concurrent
    // writer; cleaning other entries here could delete a payload being written.
    await removeUnreferencedFiles(current.dir, [current.payloadFile, current.inlineFile]);
  }
  return result;
}

export async function readFolderNwdSessionIndex(folder, hash, sourceSize) {
  if (!folder || typeof folder.getDirectoryHandle !== 'function' || !isCacheKey(hash)) return null;
  let dir;
  try {
    const root = await getFolderCacheRoot(folder, false);
    dir = await root.getDirectoryHandle(hash, { create: false });
  } catch { return null; }
  let manifestBlob;
  try { manifestBlob = await (await dir.getFileHandle(MANIFEST_FILE)).getFile(); }
  catch { return null; }
  let parsed;
  try {
    const manifest = JSON.parse(new TextDecoder().decode(await manifestBlob.arrayBuffer()));
    parsed = validFolderManifest(manifest, hash, sourceSize);
  } catch { parsed = null; }
  if (!parsed) { await deleteFolderNwdSessionDir(folder, hash); return null; }
  try {
    let payload;
    let inlineFile;
    try {
      payload = await (await dir.getFileHandle(parsed.payloadFile)).getFile();
      inlineFile = await (await dir.getFileHandle(parsed.inlineFile)).getFile();
    }
    catch { await deleteFolderNwdSessionDir(folder, hash); return null; }
    if (!(payload instanceof Blob) || payload.size !== parsed.payloadBytes
        || !(inlineFile instanceof Blob) || inlineFile.size !== parsed.inlineBytes) {
      await deleteFolderNwdSessionDir(folder, hash);
      return null;
    }
    let inline = null;
    try { inline = await restoreInlineTabs(inlineFile, parsed.inlineCount); }
    catch { inline = null; }
    if (!inline) { await deleteFolderNwdSessionDir(folder, hash); return null; }
    let restored = null;
    try { restored = await unpackNwdSessionIndex({ ...parsed.record, inline, blob: payload }, sourceSize); }
    catch { restored = null; }
    if (!restored) { await deleteFolderNwdSessionDir(folder, hash); return null; }
    return restored;
  } catch { return null; }
}

async function writePackedNwdSessionToFolder(folder, hash, sourceSize, packed) {
  if (!folder || typeof folder.getDirectoryHandle !== 'function' || !isCacheKey(hash)) return false;
  if (!validIndexHeader(packed, sourceSize)) return false;
  const { blob, inline, ...record } = packed;
  const payloadName = `payload-${newRandomId()}.bin`;
  const inlineName = `inline-${newRandomId()}.jsonl.gz`;
  const manifest = {
    format: FOLDER_INDEX_FORMAT, hash, sourceSize, version: INDEX_VERSION, savedAt: 0,
    payload: { file: payloadName, bytes: blob.size },
    inline: { file: inlineName, bytes: 0, count: inline.length },
    index: record
  };
  let dir = null;
  try {
    const root = await getFolderCacheRoot(folder, true);
    dir = await root.getDirectoryHandle(hash, { create: true });
    await writeFileAtomically(dir, payloadName, blob);
    await writeInlineTabsAtomically(dir, inlineName, inline);
    manifest.inline.bytes = (await (await dir.getFileHandle(inlineName)).getFile()).size;
    manifest.savedAt = Date.now();
    const encoded = new TextEncoder().encode(JSON.stringify(manifest));
    if (encoded.byteLength > MAX_MANIFEST_BYTES
        || encoded.byteLength + blob.size + manifest.inline.bytes > CACHE_BUDGET) {
      throw new Error('NWD session index folder entry exceeds the cache budget');
    }
    await writeFileAtomically(dir, MANIFEST_FILE, encoded);
  } catch {
    // A failed payload/inline write or manifest commit leaves the previous
    // complete set untouched; remove the new unreferenced files.
    if (dir) {
      for (const name of [payloadName, inlineName]) { try { await dir.removeEntry(name); } catch {} }
    }
    return false;
  }
  try { await pruneFolderNwdSessionCache(folder, { keepHash: hash }); } catch {}
  return true;
}

export async function saveFolderNwdSessionIndex(folder, hash, sourceSize, index) {
  const packed = await packNwdSessionIndex(index, sourceSize);
  if (!packed) return false;
  return writePackedNwdSessionToFolder(folder, hash, sourceSize, packed);
}

// Packs once and stores the same validated record in IndexedDB and, when the
// project has a folder/OPFS store, in <project>/cache/nwd/<contentHash>/. Each
// destination is independent: an IndexedDB failure never blocks the folder copy
// and vice versa. Returns which destinations accepted the record.
export async function cacheNwdSessionIndex(hash, sourceSize, index, { folder = null } = {}) {
  const packed = await packNwdSessionIndex(index, sourceSize);
  if (!packed) return { packed: null, indexeddb: false, folder: false };
  const [indexeddb, folderResult] = await Promise.allSettled([
    writeNwdSessionIndexToIndexedDb(hash, packed),
    folder ? writePackedNwdSessionToFolder(folder, hash, sourceSize, packed) : Promise.resolve(false)
  ]);
  return {
    packed,
    indexeddb: indexeddb.status === 'fulfilled',
    folder: folderResult.status === 'fulfilled' && folderResult.value === true
  };
}
