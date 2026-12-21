import { BufferAttribute, BufferGeometry, Mesh, LineSegments } from 'three';
import { populateVertices } from './spatial-pages.js';

const pages = new WeakMap();
const MiB = 1024 * 1024;

// Use IndexedDB's immutable file-backed Blobs in both file:// and loopback
// projects. Read back after commit, then delete the directory entry. The Blob
// handle keeps its contents alive until the last scene reference goes away.
// A crash between transactions can leave an orphan, reclaimed on next open.
async function openStorage() {
  const db = await new Promise((resolve,reject)=>{
    const request = indexedDB.open('tectum-geometry-stream-v1',1);
    request.onupgradeneeded = () => request.result.createObjectStore('pages');
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(Error('Geometry storage blocked'));
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const stale = db.transaction('pages','readwrite');
  stale.objectStore('pages').delete(IDBKeyRange.upperBound([Date.now()-86400000]));
  return db;
}

function transaction(db, run) {
  return new Promise((resolve,reject)=>{
    const tx = db.transaction('pages','readwrite');
    tx.onabort = () => reject(tx.error || Error('Geometry storage unavailable'));
    const result = run(tx.objectStore('pages'));
    tx.oncomplete = () => resolve(result.result);
  });
}

async function persist(db, blob) {
  const key = [Date.now(),crypto.randomUUID()];
  await transaction(db, store=>store.put(blob,key));
  const handle = await transaction(db, store=>{
    const request = store.get(key);
    store.delete(key);
    return request;
  });
  if (!(handle instanceof Blob) || handle.size !== blob.size ||
      (await handle.slice(-1).arrayBuffer()).byteLength !== 1) throw Error('Geometry write failed');
  return handle;
}

// Put all positions first so every Float32 view is aligned. Indices stay
// resident for synchronous filter edits. Shared source solids are never detached.
function pack(geometries) {
  const arrays = [];
  for (const key of ['position','normal']) {
    for (const g of geometries) if (g.attributes[key]) arrays.push(g.attributes[key].array);
  }
  return arrays;
}

function attach(geometries, buffer) {
  let offset = 0;
  for (const key of ['position','normal']) {
    const Type = key === 'position' ? Float32Array : Int8Array;
    for (const geometry of geometries) {
      const attr = geometry.attributes[key];
      if (!attr) continue;
      attr.array = new Type(buffer,offset,attr.count*3);
      offset += attr.array.byteLength;
    }
  }
}

function makePage(batch, sources, file, split) {
  let pins = 0, reading, displaying;
  const page = {
    get display() { return batch.mesh.geometry.attributes.position; },
    offset(part) { return batch.slots.find(slot=>slot.part===part)?.vertexOffset; },
    get cold() { return !sources[0].attributes.position.array; },
    pin() { pins++; },
    unpin() { pins--; page.release(); },
    release() {
      if (batch.stream !== page || pins || page.cold || batch.breakout) return;
      for (const g of sources) {
        g.dispose();
        g.attributes.position.array = null;
        if (g.attributes.normal) g.attributes.normal.array = null;
      }
    },
    restoreSource() {
      if (!page.cold) return Promise.resolve();
      return reading ??= file.slice(0,split,'application/x-tectum-source').arrayBuffer()
        .then(buffer=>attach(sources,buffer)).finally(()=>{reading=null;});
    },
    restoreDisplay() {
      const geometry = batch.mesh.geometry;
      if (geometry.attributes.position) return Promise.resolve();
      return displaying ??= file.slice(split,file.size,'application/x-tectum-display').arrayBuffer()
        .then(buffer=>{
          const count = batch.vertexCount*3;
          const position = new BufferAttribute(new Float32Array(buffer,0,count),3);
          const normal = batch.mesh.isLineSegments ? null :
            new BufferAttribute(new Int8Array(buffer,count*4,count),3,true);
          for (const target of [geometry,batch.motion?.geometry]) {
            if (!target) continue;
            target.setAttribute('position',position);
            if (normal) target.setAttribute('normal',normal);
          }
        }).finally(()=>{displaying=null;});
    },
    detach() {
      for (const g of sources) pages.delete(g);
      batch.stream = null;
      try { file?.release?.(); } catch {}
    }
  };
  for (const g of sources) pages.set(g,page);
  batch.stream = page;
}

// Storage is an optimization. A denied, unavailable or full database must
// leave every uncommitted page usable entirely in memory.
export async function storeGeometryPages(batches, geometries, {
  threshold = 8*MiB, store, progress, assertCurrent, fallback = false
} = {}) {
  const candidates = batches.filter(b=>b.bounds && !b.mesh.isInstancedMesh &&
    b.bytes >= Math.min(threshold,64*1024));
  const total = candidates.reduce((sum,b)=>sum+b.bytes,0);
  if (!total || total < threshold) return 0;
  const unique = new Set(), shared = new Set();
  for (const g of geometries) {
    if (unique.has(g)) shared.add(g);
    unique.add(g);
  }
  let db, bytes = 0, done = 0;
  let fallbackStore = null, fallbackFailed = false;
  const customStore = Boolean(store);
  // A supplied store is preferred (the project-folder cache in folder projects).
  // With fallback=true a failed custom write falls back to IndexedDB Blobs so a
  // full, read-only or unsupported folder cache cannot disable CPU release.
  async function savePage(blob, meta) {
    try {
      const handle = await store(blob, meta);
      if (handle && typeof handle.slice === 'function' && handle.size === blob.size) return handle;
    } catch {}
    if (!customStore || !fallback || fallbackFailed) return null;
    try {
      if (!fallbackStore) {
        db ??= await openStorage();
        fallbackStore = value => persist(db, value);
      }
      return await fallbackStore(blob);
    } catch {
      fallbackFailed = true;
      return null;
    }
  }
  try {
    if (!store) {
      try { db = await openStorage(); }
      catch { return 0; }
      store = blob=>persist(db,blob);
    }
    // Bound temporary serialization and the number of concurrent writes.
    for (let i=0; i<candidates.length; i+=4) {
      assertCurrent?.();
      const results = await Promise.all(candidates.slice(i,i+4).map(async batch=>{
        const sources = batch.slots.map(s=>s.part.geometry).filter(g=>!shared.has(g));
        if (!sources.length) return 0;
        for (const g of sources) if (!g.boundingSphere) g.computeBoundingSphere();
        populateVertices(batch);
        const sourceArrays = pack(sources);
        const split = sourceArrays.reduce((sum,a)=>sum+a.byteLength,0);
        const displayArrays = pack([batch.mesh.geometry]);
        const blob = new Blob([...sourceArrays,...displayArrays],{type:'application/x-tectum-page'});
        // A folder-backed store hashes the exact arrays (split + source + display)
        // to derive its content key; the IndexedDB fallback ignores the extra meta.
        const handle = await savePage(blob, { split, sourceArrays, displayArrays });
        if (!handle) return -1;
        makePage(batch,sources,handle,split);
        batch.stream.release();
        return split;
      }));
      for (const result of results) if (result>0) bytes+=result;
      done += results.length;
      progress?.(done,candidates.length);
      if (results.includes(-1)) break;
    }
    return bytes;
  } finally { db?.close(); }
}

// Automatic camera placement is synchronous. For its occlusion heuristic
// use the displayed triangle positions while the local originals are cold.
// Actual picking and measurements always await the original coordinates.
export function occluderParts(parts) {
  const available = [];
  for (const part of parts) {
    const g = part.geometry;
    if (g.attributes.position.array) {
      available.push(part);
      continue;
    }
    const page = pages.get(g);
    if (!page?.display) continue;
    const start = page.offset(part)*3;
    const array = page.display.array.subarray(start,start+g.attributes.position.count*3);
    const copy = new BufferGeometry();
    copy.setAttribute('position',new BufferAttribute(array,3));
    copy.setIndex(g.index);
    const Shape = part.isLineSegments ? LineSegments : Mesh;
    available.push(new Shape(copy,part.material));
  }
  return available;
}

export function withOriginals(parts, run) {
  const needed = new Set();
  for (const part of parts) {
    const page = pages.get(part.geometry);
    if (page) needed.add(page);
  }
  if (!needed.size) return run();
  for (const page of needed) page.pin();
  return Promise.all([...needed].map(page=>page.restoreSource()))
    .then(run).finally(()=>{for (const page of needed) page.unpin();});
}

export async function restoreSplitPages(batches, removed) {
  const affected = batches.filter(b=>b.stream && b.slots.some(s=>removed.has(s.part)));
  const keep = affected.filter(b=>b.slots.some(s=>!removed.has(s.part))).map(b=>b.stream);
  // Avoid dropping a restored source if a redraw occurs while waiting for
  // the other pages. Fully removed pages need no I/O.
  for (const page of keep) page.pin();
  try {
    await Promise.all(keep.map(page=>page.restoreSource()));
    for (const batch of affected) batch.stream?.detach();
  } finally {
    for (const page of keep) page.unpin();
  }
}
