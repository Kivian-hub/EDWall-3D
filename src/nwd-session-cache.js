// Bump this version when the session index layout or the parsing rules change.
const INDEX_VERSION = 6;
const CACHE_BUDGET = 640 * 1024 * 1024;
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
  return {
    version: INDEX_VERSION, sourceSize, seg, unitScale, count, counts, externalSlots, inline,
    lengths, sizes, blob: new Blob(parts)
  };
}

function validIndexHeader(record, sourceSize) {
  if (record?.version !== INDEX_VERSION || record.sourceSize !== sourceSize
      || !(record.blob instanceof Blob) || record.blob.size > CACHE_BUDGET
      || !Number.isSafeInteger(record.count) || record.count < 1
      || ![1, 0.3048].includes(record.unitScale)) return false;
  const { seg, lengths } = record;
  const inSource = (offset, length) => Number.isSafeInteger(offset) && offset >= 0
    && Number.isSafeInteger(length) && length > 0 && length <= sourceSize - offset;
  const stream = (entry) => entry && inSource(entry.offset, entry.compressedLength);
  if (!stream(seg?.fragments) || !Array.isArray(seg.chunks) || !seg.chunks.every(stream)
      || (seg.guidStore && !stream(seg.guidStore)) || (seg.sharedNodes && !stream(seg.sharedNodes))
      || (seg.properties && !inSource(seg.properties.offset, seg.properties.length))
      || !Array.isArray(record.counts) || !Array.isArray(record.inline)) return false;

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

export async function saveNwdSessionIndex(hash, sourceSize, index) {
  const db = await openDatabase();
  const packed = await packNwdSessionIndex(index, sourceSize);
  if (!packed) return;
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
  });
}
