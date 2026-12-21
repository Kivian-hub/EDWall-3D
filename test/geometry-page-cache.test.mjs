import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OrthographicCamera } from 'three';
import { buildIfcBatches } from '../src/ifc-render-batches.js';
import { createSpatialRenderer } from '../src/spatial-pages.js';
import { storeGeometryPages, withOriginals } from '../src/geometry-stream.js';
import {
  createGeometryPageCache, pruneGeometryPageCache, geometryPageKey,
  GEOMETRY_PAGE_FORMAT, GEOMETRY_PAGE_VERSION, GEOMETRY_PAGE_HEADER_BYTES,
  GEOMETRY_PAGE_BUDGET, GEOMETRY_PAGE_ENTRIES
} from '../src/geometry-page-cache.js';

// Minimal in-memory FileSystemDirectoryHandle contract (as in nwd-session.test.mjs):
// directory/file handles, atomic write-on-close, recursive removal, async iteration.
function fakeFolder(name = 'root', hooks = {}, path = '') {
  const files = new Map();
  // One shared write log so tests can observe writes in nested cache/geometry dirs.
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
            entry.file = new File(parts, key, { lastModified: hooks.lastModified ?? Date.now() });
            state = 'closed';
          },
          async abort() { state = 'aborted'; parts = []; }
        };
      }
    };
  }
  const folder = {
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
  return folder;
}

async function geometryDir(folder, create = true) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle('geometry', { create });
}

async function listGeometryFiles(folder) {
  const dir = await geometryDir(folder, false);
  const names = [];
  for await (const [name] of dir.entries()) names.push(name);
  return names.sort();
}

async function readManifest(folder) {
  const dir = await geometryDir(folder, false);
  return JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
}

async function writeCacheFile(folder, name, bytes) {
  const dir = await geometryDir(folder, true);
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();
}

async function readCacheFile(folder, name) {
  const dir = await geometryDir(folder, false);
  return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
}

async function sceneWithCache(folder, { cache, mutate, threshold = 0, fallback = false } = {}) {
  const material = new MeshBasicMaterial(), group = new Group();
  const parts = [0, 1, 2, 3].map((x) => {
    const part = new Mesh(new BoxGeometry(), material);
    part.matrix.makeTranslation(x + 0.3, 0, 1);
    return part;
  });
  mutate?.(parts);
  const { batches } = await buildIfcBatches([{ parts }], group, 1e6, async () => {}, { spatial: true });
  const pageCache = cache || createGeometryPageCache({ folder, autoPrune: false });
  const bytes = await storeGeometryPages(batches, parts.map((part) => part.geometry), {
    store: pageCache.store, threshold, fallback
  });
  return { parts, group, batches, batch: batches[0], bytes, cache: pageCache };
}

function pageWrites(folder) {
  return folder.writes.filter((path) => /\/page-[0-9a-f]{32}\.bin$/.test(path));
}

test('the content key covers payload and split, and mismatched page metadata is rejected', async () => {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i;
  const source = [bytes.subarray(0, 32)], display = [bytes.subarray(32)];
  const key = geometryPageKey(source, display, 32);
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(geometryPageKey([bytes.subarray(0, 32)], [bytes.subarray(32)], 32), key, 'deterministic');
  assert.notEqual(geometryPageKey(source, [bytes.subarray(32)], 16), key, 'the source/display split is part of the key');
  const changed = bytes.slice(); changed[40] ^= 1;
  assert.notEqual(geometryPageKey([changed.subarray(0, 32)], [changed.subarray(32)], 32), key, 'payload bytes are part of the key');

  const folder = fakeFolder('project');
  const cache = createGeometryPageCache({ folder, autoPrune: false });
  const payload = new Blob([new Uint8Array(32)]);
  await assert.rejects(cache.store(payload, { split: 16, sourceArrays: [new Uint8Array(8)], displayArrays: [new Uint8Array(24)] }), /split/);
  await assert.rejects(cache.store(payload, { split: 16, sourceArrays: [new Uint8Array(16)], displayArrays: [new Uint8Array(8)] }), /payload size/);
  await assert.rejects(cache.store(payload, { split: 0 }), /split/);
  await assert.rejects(cache.store(payload, { split: 32 }), /split/);
  assert.equal((await cache.stats()).count, 0, 'rejected metadata never writes a manifest entry');
});

test('project-folder pages back CPU release and exact restore after originals are detached', async () => {
  const folder = fakeFolder('project');
  const cache = createGeometryPageCache({ folder, autoPrune: false });
  const { parts, batch, bytes } = await sceneWithCache(folder, { cache });
  assert.ok(bytes > 0);
  assert.ok(batch.stream);
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  assert.ok(parts.every((part) => part.geometry.attributes.normal.array === null));
  const originals = parts.map((part) => {
    const geo = new BoxGeometry();
    return geo.attributes.position.array;
  });

  assert.deepEqual(await listGeometryFiles(folder).then((names) => names.length), 2);
  const manifest = await readManifest(folder);
  assert.equal(manifest.format, GEOMETRY_PAGE_FORMAT);
  assert.equal(manifest.version, GEOMETRY_PAGE_VERSION);
  const [key] = Object.keys(manifest.pages);
  assert.match(key, /^[0-9a-f]{32}$/);
  const entry = manifest.pages[key];
  assert.equal(entry.file, 'page-' + key + '.bin');
  assert.equal(entry.sourceBytes + entry.displayBytes + GEOMETRY_PAGE_HEADER_BYTES, entry.bytes);
  const page = await readCacheFile(folder, entry.file);
  assert.equal(page.length, entry.bytes);
  assert.deepEqual([...page.slice(0, 4)], [0x4b, 0x47, 0x50, 0x31], 'page has the KGP1 header');
  assert.equal(cache.metrics.hits, 0);
  assert.equal(cache.metrics.misses, 1);
  assert.equal(cache.metrics.writes, 1);
  assert.equal(cache.metrics.writtenBytes, entry.sourceBytes + entry.displayBytes);

  // Display restore reads only the display half from the project folder.
  const display = batch.mesh.geometry.attributes.position.array.slice();
  batch.mesh.geometry.deleteAttribute('position');
  batch.mesh.geometry.deleteAttribute('normal');
  await batch.stream.restoreDisplay();
  assert.deepEqual(batch.mesh.geometry.attributes.position.array, display);
  assert.equal(parts[0].geometry.attributes.position.array, null);

  // Exact picking/measurement coordinates come back from the source half.
  let seen = 0;
  await withOriginals(parts, () => {
    seen++;
    for (const [i, part] of parts.entries()) {
      assert.deepEqual(part.geometry.attributes.position.array, originals[i]);
      assert.equal(part.geometry.attributes.position.array.byteLength, part.geometry.attributes.position.count * 12);
    }
  });
  assert.equal(seen, 1);
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  await batch.stream.restoreSource();
  assert.deepEqual(parts[0].geometry.attributes.position.array, originals[0]);
  batch.stream.release();
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  batch.stream.detach();
});

test('warm reopen validates and reuses identical pages without rewriting, and stores changed geometry under a new key', async () => {
  const folder = fakeFolder('project');
  let clock = 1000;
  const newCache = () => createGeometryPageCache({ folder, autoPrune: false, now: () => clock });
  const cold = await sceneWithCache(folder, { cache: newCache() });
  const coldKey = Object.keys((await readManifest(folder)).pages)[0];
  const coldFile = await readCacheFile(folder, 'page-' + coldKey + '.bin');
  const pageWriteCount = pageWrites(folder).length;
  assert.equal(pageWriteCount, 1);
  const original = new BoxGeometry().attributes.position.array;
  cold.batch.stream.detach();

  clock = 5000;
  const warmCache = newCache();
  const warm = await sceneWithCache(folder, { cache: warmCache });
  assert.equal(warm.bytes, cold.bytes);
  assert.equal(warmCache.metrics.hits, 1, 'the validated page is reused');
  assert.equal(warmCache.metrics.misses, 0);
  assert.equal(warmCache.metrics.writes, 0);
  assert.equal(warmCache.metrics.reusedBytes, coldFile.length - GEOMETRY_PAGE_HEADER_BYTES);
  assert.equal(pageWrites(folder).length, pageWriteCount, 'no page file is rewritten on a warm reopen');
  assert.deepEqual(await listGeometryFiles(folder), ['index.json', 'page-' + coldKey + '.bin']);
  const manifest = await readManifest(folder);
  assert.equal(Object.keys(manifest.pages).length, 1);
  assert.equal(manifest.pages[coldKey].savedAt, 1000);
  assert.equal(manifest.pages[coldKey].usedAt, 5000, 'a reuse touches the LRU stamp');
  assert.ok(warm.parts.every((part) => part.geometry.attributes.position.array === null));
  await withOriginals(warm.parts, () => {
    assert.deepEqual(warm.parts[0].geometry.attributes.position.array, original);
  });
  warm.batch.stream.detach();

  // Different displayed vertices cannot reuse the old page even though the
  // source arrays are unchanged: the key covers source, display and split.
  clock = 6000;
  const changedCache = newCache();
  const changed = await sceneWithCache(folder, {
    cache: changedCache,
    mutate: (parts) => { parts[0].matrix.makeTranslation(8.3, 0, 1); }
  });
  assert.equal(changedCache.metrics.hits, 0);
  assert.equal(changedCache.metrics.misses, 1);
  assert.equal(changedCache.metrics.writes, 1);
  assert.equal(pageWrites(folder).length, 2);
  const pages = Object.keys((await readManifest(folder)).pages);
  assert.equal(pages.length, 2, 'the old page remains cached until the LRU budget evicts it');
  assert.ok(pages.includes(coldKey));
  assert.ok(pages.some((key) => key !== coldKey), 'changed geometry is stored under a distinct key');
  assert.ok(changed.bytes > 0);
  changed.batch.stream.detach();
});

test('corrupt, truncated or unreadable page files are rejected and rewritten; a lost manifest is re-adopted', async () => {
  const folder = fakeFolder('project');
  const coldCache = createGeometryPageCache({ folder, autoPrune: false });
  const cold = await sceneWithCache(folder, { cache: coldCache });
  const key = Object.keys((await readManifest(folder)).pages)[0];
  const name = 'page-' + key + '.bin';
  const good = await readCacheFile(folder, name);
  const original = new BoxGeometry().attributes.position.array;
  cold.batch.stream.detach();

  // Same-size corruption inside the payload must fail the full-content check.
  const corrupt = good.slice();
  corrupt[GEOMETRY_PAGE_HEADER_BYTES + 4] ^= 0xff;
  await writeCacheFile(folder, name, corrupt);
  const repairedCache = createGeometryPageCache({ folder, autoPrune: false });
  const repaired = await sceneWithCache(folder, { cache: repairedCache });
  assert.equal(repairedCache.metrics.hits, 0, 'a corrupt payload is not reused');
  assert.equal(repairedCache.metrics.misses, 1);
  assert.equal(repairedCache.metrics.writes, 1);
  assert.deepEqual(await readCacheFile(folder, name), good, 'the page file is rebuilt');
  await withOriginals(repaired.parts, () => {
    assert.deepEqual(repaired.parts[0].geometry.attributes.position.array, original);
  });
  repaired.batch.stream.detach();

  // A truncated page is rejected for its size and rewritten the same way.
  await writeCacheFile(folder, name, good.slice(0, good.length - 1));
  const truncCache = createGeometryPageCache({ folder, autoPrune: false });
  await sceneWithCache(folder, { cache: truncCache });
  assert.equal(truncCache.metrics.hits, 0);
  assert.equal(truncCache.metrics.misses, 1);
  assert.deepEqual(await readCacheFile(folder, name), good);

  // A damaged manifest does not force a rewrite: the verified content-named
  // file is re-adopted and the manifest is restored from it.
  await writeCacheFile(folder, 'index.json', new TextEncoder().encode('{'));
  const adoptCache = createGeometryPageCache({ folder, autoPrune: false });
  const adopted = await sceneWithCache(folder, { cache: adoptCache });
  assert.equal(adoptCache.metrics.hits, 1, 'a verified page file survives manifest loss');
  assert.equal(adoptCache.metrics.writes, 0);
  const restored = await readManifest(folder);
  assert.equal(restored.format, GEOMETRY_PAGE_FORMAT);
  assert.ok(restored.pages[key]);
  assert.deepEqual(await readCacheFile(folder, name), good);
  adopted.batch.stream.detach();

  // Manifest entries with bad paths or mismatched sizes are never trusted.
  const tampered = await readManifest(folder);
  tampered.pages[key].file = '../index.json';
  await writeCacheFile(folder, 'index.json', new TextEncoder().encode(JSON.stringify(tampered)));
  const tamperedCache = createGeometryPageCache({ folder, autoPrune: false });
  const after = await sceneWithCache(folder, { cache: tamperedCache });
  assert.equal(tamperedCache.metrics.hits, 1, 'the valid content-named file is re-adopted');
  assert.equal((await readManifest(folder)).pages[key].file, name);
  assert.deepEqual(await readCacheFile(folder, name), good);
  after.batch.stream.detach();
});

test('page and manifest write failures keep the previous cache and in-memory originals intact', async () => {
  const hooks = {};
  const folder = fakeFolder('project', hooks);
  let failManifest = false;
  let failPage = false;
  hooks.failClose = (name) => (name === 'index.json' && failManifest) || (/^page-/.test(name) && failPage);

  // A failed page write commits nothing and leaves the originals usable.
  failPage = true;
  const firstCache = createGeometryPageCache({ folder, autoPrune: false });
  const failed = await sceneWithCache(folder, { cache: firstCache });
  assert.equal(failed.bytes, 0);
  assert.equal(failed.batch.stream, undefined);
  assert.ok(failed.parts.every((part) => part.geometry.attributes.position.array));
  assert.equal(failed.cache.metrics.writes, 0);
  failPage = false;

  // A failed manifest commit after the page file exists is not a committed
  // page: the page becomes an orphan, the caller keeps its originals and a
  // later store re-adopts the file after validating its content.
  failManifest = true;
  const commitCache = createGeometryPageCache({ folder, autoPrune: false });
  const uncommitted = await sceneWithCache(folder, { cache: commitCache });
  assert.equal(uncommitted.bytes, 0);
  assert.equal(uncommitted.batch.stream, undefined);
  assert.ok(uncommitted.parts.every((part) => part.geometry.attributes.position.array));
  const orphanNames = (await listGeometryFiles(folder)).filter((name) => name.startsWith('page-'));
  assert.equal(orphanNames.length, 1, 'the page data file exists, but nothing committed it to the manifest');
  let committedPages = null;
  try { committedPages = (await readManifest(folder)).pages; } catch { committedPages = null; }
  assert.equal(committedPages === null || Object.keys(committedPages).length === 0, true,
    'a failed manifest write never exposes a committed page');
  failManifest = false;

  const retryCache = createGeometryPageCache({ folder, autoPrune: false });
  const retried = await sceneWithCache(folder, { cache: retryCache });
  assert.equal(retryCache.metrics.hits, 1, 'the committed-later file is verified and adopted');
  assert.equal(retryCache.metrics.writes, 0);
  assert.ok(retried.bytes > 0);
  assert.ok(retried.parts.every((part) => part.geometry.attributes.position.array === null));
  assert.equal((await readManifest(folder)).pages[orphanNames[0].slice(5, -4)] !== undefined, true);
  retried.batch.stream.detach();

  // A later failed manifest update keeps the previous complete entry usable.
  const before = await readManifest(folder);
  const beforeFiles = await listGeometryFiles(folder);
  failManifest = true;
  const replaceCache = createGeometryPageCache({ folder, autoPrune: false });
  const replaced = await sceneWithCache(folder, {
    cache: replaceCache,
    mutate: (parts) => { parts[1].matrix.makeTranslation(9, 0, 1); }
  });
  assert.equal(replaced.bytes, 0);
  assert.ok(replaced.parts.every((part) => part.geometry.attributes.position.array));
  assert.deepEqual(await readManifest(folder), before, 'the previous manifest survives a failed commit');
  const afterFiles = await listGeometryFiles(folder);
  assert.deepEqual(afterFiles.filter((name) => beforeFiles.includes(name)), beforeFiles);
  failManifest = false;
  const restorable = await sceneWithCache(folder, { cache: createGeometryPageCache({ folder, autoPrune: false }), mutate: (parts) => { parts[0].matrix.makeTranslation(0.3, 0, 1); } });
  assert.ok(restorable.bytes > 0);
  restorable.batch.stream.detach();
});

test('cache stays within byte and entry budgets, evicts LRU pages, and never evicts live pages', async () => {
  const folder = fakeFolder('project');
  let clock = 1;
  const payload = (fill, size = 1024) => { const bytes = new Uint8Array(size); bytes.fill(fill); return bytes; };
  const blob = (fill) => new Blob([payload(fill)]);
  const entryBytes = 1024 + GEOMETRY_PAGE_HEADER_BYTES;
  const cache = createGeometryPageCache({
    folder, budget: entryBytes * 2, maxEntries: 10, autoPrune: false, now: () => clock
  });
  const a = blob(1), b = blob(2), c = blob(3);
  const handleA = await cache.store(a, { split: 512 });
  clock = 2;
  const handleB = await cache.store(b, { split: 512 });
  const keyA = handleA.key, keyB = handleB.key;
  assert.equal(cache.metrics.hits, 0);
  assert.equal(cache.metrics.writes, 2);
  assert.equal((await cache.stats()).count, 2);
  await handleA.release();
  await handleB.release();

  // Touch A so B is the least recently used page, then add C: B must go.
  clock = 3;
  const touchedA = await cache.store(a, { split: 512 });
  assert.equal(cache.metrics.hits, 1);
  assert.equal(touchedA.key, keyA);
  clock = 4;
  const handleC = await cache.store(c, { split: 512 });
  const stats = await cache.stats();
  assert.equal(stats.count, 2);
  assert.ok(stats.keys.includes(keyA));
  assert.ok(stats.keys.includes(handleC.key));
  assert.ok(!stats.keys.includes(keyB));
  assert.equal(stats.bytes, entryBytes * 2);
  const names = await listGeometryFiles(folder);
  assert.ok(names.includes('page-' + keyA + '.bin'));
  assert.ok(!names.includes('page-' + keyB + '.bin'), 'the LRU page file is removed');
  await handleC.release();

  // Entry cap: with a large byte budget the oldest entries still go.
  const cappedFolder = fakeFolder('capped');
  let capClock = 1;
  const capped = createGeometryPageCache({
    folder: cappedFolder, budget: GEOMETRY_PAGE_BUDGET, maxEntries: 2, autoPrune: false, now: () => capClock
  });
  const handles = [];
  for (let i = 1; i <= 3; i++) { capClock = i; handles.push(await capped.store(blob(i + 10), { split: 512 })); await handles.at(-1).release(); }
  assert.equal((await capped.stats()).count, 2);
  await capped.prune();
  assert.deepEqual((await capped.stats()).keys.sort(), [handles[1].key, handles[2].key].sort());

  // Live pages may temporarily exceed the budget; after release prune trims.
  const liveFolder = fakeFolder('live');
  let liveClock = 1;
  const live = createGeometryPageCache({ folder: liveFolder, budget: entryBytes, maxEntries: 1, autoPrune: false, now: () => liveClock });
  const liveA = await live.store(blob(21), { split: 512 });
  liveClock = 2;
  const liveB = await live.store(blob(22), { split: 512 });
  assert.equal((await live.stats()).count, 2, 'active pages are never evicted to meet the budget');
  await liveA.release();
  await liveB.release();
  await live.prune();
  const liveStats = await live.stats();
  assert.equal(liveStats.count, 1);
  assert.deepEqual(liveStats.keys, [liveB.key], 'after release the newest page survives');
  assert.equal((await listGeometryFiles(liveFolder)).includes('page-' + liveA.key + '.bin'), false);

  // Orphan files survive the default window and are removed once it expires.
  const orphanFolder = fakeFolder('orphans');
  const orphanCache = createGeometryPageCache({ folder: orphanFolder, autoPrune: false });
  const kept = await orphanCache.store(blob(31), { split: 512 });
  await kept.release();
  const orphanName = 'page-' + 'f'.repeat(32) + '.bin';
  await writeCacheFile(orphanFolder, orphanName, new Uint8Array(64));
  await writeCacheFile(orphanFolder, 'unrelated.tmp', new Uint8Array(4));
  await orphanCache.prune();
  let orphanFiles = await listGeometryFiles(orphanFolder);
  assert.ok(orphanFiles.includes(orphanName), 'a fresh orphan can still belong to a concurrent writer');
  const pruned = await orphanCache.prune({ orphanAgeMs: 0 });
  orphanFiles = await listGeometryFiles(orphanFolder);
  assert.equal(orphanFiles.includes(orphanName), false);
  assert.equal(orphanFiles.includes('unrelated.tmp'), false);
  assert.ok(orphanFiles.includes('page-' + kept.key + '.bin'));
  assert.ok(pruned.removed.includes(orphanName));
});

test('standalone prune enforces the budget and drops corrupt entries, and project-store sync invokes it', async () => {
  const folder = fakeFolder('project');
  const cache = createGeometryPageCache({ folder, autoPrune: false });
  let clock = 1;
  for (let i = 0; i < 3; i++) {
    const bytes = new Uint8Array(1024); bytes.fill(i + 1);
    const handle = await cache.store(new Blob([bytes]), { split: 512 });
    handle.release();
  }
  const entryBytes = 1024 + GEOMETRY_PAGE_HEADER_BYTES;
  const pruned = await pruneGeometryPageCache(folder, { budget: entryBytes * 2, maxEntries: 10 });
  assert.equal(pruned.kept.length, 2);
  assert.equal(pruned.bytes, entryBytes * 2);
  assert.equal((await cache.stats()).count, 2);
  assert.equal((await pruneGeometryPageCache(null)).kept.length, 0);
  assert.equal((await pruneGeometryPageCache({})).kept.length, 0);

  // Remove one page file behind the manifest: prune drops the dangling entry.
  const manifest = await readManifest(folder);
  const danglingKey = Object.keys(manifest.pages)[0];
  const dir = await geometryDir(folder, false);
  await dir.removeEntry(manifest.pages[danglingKey].file);
  const repaired = await pruneGeometryPageCache(folder);
  assert.ok(repaired.removed.includes(danglingKey));
  assert.equal((await cache.stats()).count, 1);

  // project-store syncP3dmCache() calls pruneGeometryPageCache(): corrupt an
  // entry's recorded size and check the sync removes it from the manifest.
  const storeModule = await import('../src/project-store.js');
  const store = storeModule.createProjectStore();
  await store.openFolderHandle(folder);
  const current = await readManifest(folder);
  const [key] = Object.keys(current.pages);
  current.pages[key].bytes += 1;
  await writeCacheFile(folder, 'index.json', new TextEncoder().encode(JSON.stringify(current)));
  await store.syncP3dmCache([]);
  assert.equal(Object.keys((await readManifest(folder)).pages).length, 0);
  assert.equal((await listGeometryFiles(folder)).includes('page-' + key + '.bin'), false);
});

test('folder-backed pages survive GPU vertex eviction and restore display and source separately', async () => {
  const folder = fakeFolder('project');
  const cache = createGeometryPageCache({ folder, autoPrune: false });
  const { parts, batch } = await sceneWithCache(folder, { cache });
  const batchBytes = batch.bytes;
  const camera = new OrthographicCamera(-6, 6, 6, -6, 0.1, 100);
  camera.position.z = 10;
  const draw = createSpatialRenderer(0);
  const layer = { visible: true, batches: [batch] };
  let reads = null;
  draw([layer], camera, false, (requests) => { reads = requests; return requests; });
  assert.equal(reads.length, 0);
  const display = batch.mesh.geometry.attributes.position.array.slice();
  // Move away: with a zero GPU cache both display and CPU vertex copies go.
  camera.position.x = 100;
  draw([layer], camera, false, () => {});
  assert.equal(batch.mesh.geometry.attributes.position, undefined);
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  camera.position.x = 0;
  draw([layer], camera, false, (requests) => { reads = requests; return requests; });
  assert.equal(reads.length, 1, 'the display half is scheduled from cache/geometry');
  await reads[0]();
  assert.deepEqual(batch.mesh.geometry.attributes.position.array, display);
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  await withOriginals(parts, () => {
    assert.ok(parts.every((part) => part.geometry.attributes.position.array));
  });
  assert.ok(parts.every((part) => part.geometry.attributes.position.array === null));
  assert.ok(batchBytes > 0);
});
