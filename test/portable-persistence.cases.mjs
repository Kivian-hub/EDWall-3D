import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import {
  root, portableHtml, servePortableHtml, waitForOpfsCatalog, waitForPageValue,
  expectShownCount
} from './portable-fixtures.mjs';

test('Portable OPFS keeps validated content-addressed geometry pages and reuses them after reload', { timeout: 150000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(30000);
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  // The single-file CSP allows blob: scripts but not network module imports, so
  // the dependency-free helper source is imported from a blob URL for this test.
  const helperSource = readFileSync(join(root, 'src', 'geometry-page-cache.js'), 'utf8');
  const first = await page.evaluate(async (helperSource) => {
    const mod = await import(URL.createObjectURL(new Blob([helperSource], { type: 'text/javascript' })));
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle('geometry-pages-opfs', { create: true });
    for await (const [name] of folder.entries()) await folder.removeEntry(name, { recursive: true });
    const cache = mod.createGeometryPageCache({ folder, autoPrune: false });
    const one = new Blob([new Uint8Array(8 * 1024 * 1024).fill(1)]);
    const two = new Blob([new Uint8Array(4 * 1024 * 1024).fill(2)]);
    const split = 4 * 1024 * 1024;
    const coldStart = performance.now();
    const first = await cache.store(one, { split });
    const firstMs = performance.now() - coldStart;
    const secondStart = performance.now();
    const second = await cache.store(two, { split: split / 2 });
    const secondMs = performance.now() - secondStart;
    const source = new Uint8Array(await first.slice(0, split).arrayBuffer());
    const display = new Uint8Array(await first.slice(split, first.size).arrayBuffer());
    await first.release();
    await second.release();
    const geometry = await (await folder.getDirectoryHandle('cache')).getDirectoryHandle('geometry');
    const files = [];
    for await (const [name, handle] of geometry.entries()) files.push({ name, size: (await handle.getFile()).size });
    const manifest = JSON.parse(await (await (await geometry.getFileHandle('index.json')).getFile()).text());
    const pageFile = await (await geometry.getFileHandle('page-' + first.key + '.bin')).getFile();
    const header = [...new Uint8Array(await pageFile.slice(0, 4).arrayBuffer())];
    return {
      keys: [first.key, second.key], restored: [source[0], source[source.length - 1], display[0], display[display.length - 1]],
      files: files.sort((a, b) => a.name.localeCompare(b.name)), manifest, header, stats: await cache.stats(),
      timings: { firstMs: Math.round(firstMs), secondMs: Math.round(secondMs) }
    };
  }, helperSource);
  assert.match(first.keys[0], /^[0-9a-f]{32}$/);
  assert.deepEqual(first.restored, [1, 1, 1, 1]);
  assert.deepEqual(first.header, [0x4b, 0x47, 0x50, 0x31]);
  assert.deepEqual(first.files.map((file) => file.name).sort(), ['index.json', 'page-' + first.keys[0] + '.bin', 'page-' + first.keys[1] + '.bin'].sort());
  assert.equal(first.manifest.format, 1);
  assert.equal(first.manifest.version, 1);
  for (const key of first.keys) {
    const entry = first.manifest.pages[key];
    assert.equal(entry.file, 'page-' + key + '.bin');
    assert.equal(entry.sourceBytes + entry.displayBytes + 48, entry.bytes);
    assert.equal(first.files.find((file) => file.name === entry.file).size, entry.bytes);
  }
  assert.equal(first.stats.count, 2);

  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  const second = await page.evaluate(async ({ helperSource, firstKey }) => {
    const mod = await import(URL.createObjectURL(new Blob([helperSource], { type: 'text/javascript' })));
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle('geometry-pages-opfs');
    const geometry = await (await folder.getDirectoryHandle('cache')).getDirectoryHandle('geometry');
    const readManifest = async () => JSON.parse(await (await (await geometry.getFileHandle('index.json')).getFile()).text());
    const before = await readManifest();
    const name = 'page-' + firstKey + '.bin';
    const beforeFile = await (await geometry.getFileHandle(name)).getFile();
    const cache = mod.createGeometryPageCache({ folder, autoPrune: false });
    const split = 4 * 1024 * 1024;
    const blob = new Blob([new Uint8Array(8 * 1024 * 1024).fill(1)]);
    const warmStart = performance.now();
    const warm = await cache.store(blob, { split });
    const warmMs = performance.now() - warmStart;
    const warmMetrics = { hits: cache.metrics.hits, misses: cache.metrics.misses, writes: cache.metrics.writes };
    const afterWarm = await readManifest();
    const notRewritten = (await (await geometry.getFileHandle(name)).getFile()).lastModified === beforeFile.lastModified;
    await warm.release();
    // Same-size corruption must be found by the verified read path.
    const writable = await (await geometry.getFileHandle(name)).createWritable();
    await writable.write(new Uint8Array(beforeFile.size));
    await writable.close();
    const repairCache = mod.createGeometryPageCache({ folder, autoPrune: false });
    const repairStart = performance.now();
    const repaired = await repairCache.store(blob, { split });
    const repairMs = performance.now() - repairStart;
    const repairedSource = new Uint8Array(await repaired.slice(0, split).arrayBuffer());
    const repair = {
      hits: repairCache.metrics.hits, misses: repairCache.metrics.misses, writes: repairCache.metrics.writes,
      first: repairedSource[0], last: repairedSource[repairedSource.length - 1],
      size: (await (await geometry.getFileHandle(name)).getFile()).size
    };
    await repaired.release();
    const beforePrune = await readManifest();
    const pruneStart = performance.now();
    const pruned = await mod.pruneGeometryPageCache(folder, {
      budget: beforePrune.pages[firstKey].bytes, maxEntries: 1, orphanAgeMs: 0
    });
    const pruneMs = performance.now() - pruneStart;
    const after = await readManifest();
    const files = [];
    for await (const [file] of geometry.entries()) files.push(file);
    return {
      warmMetrics, notRewritten, warmUsedAt: afterWarm.pages[firstKey].usedAt > before.pages[firstKey].usedAt,
      warmSavedAt: afterWarm.pages[firstKey].savedAt === before.pages[firstKey].savedAt,
      repair, prunedKept: pruned.kept, finalKeys: Object.keys(after.pages), files: files.sort(), records: before.pages[firstKey],
      timings: { warmMs: Math.round(warmMs), repairMs: Math.round(repairMs), pruneMs: Math.round(pruneMs) }
    };
  }, { helperSource, firstKey: first.keys[0] });
  assert.deepEqual(second.warmMetrics, { hits: 1, misses: 0, writes: 0 });
  assert.equal(second.notRewritten, true, 'a warm hit does not rewrite the page file');
  assert.equal(second.warmUsedAt, true);
  assert.equal(second.warmSavedAt, true);
  assert.equal(second.repair.hits, 0, 'a same-size corrupt page is not reused');
  assert.equal(second.repair.misses, 1);
  assert.equal(second.repair.writes, 1);
  assert.deepEqual([second.repair.first, second.repair.last], [1, 1]);
  assert.equal(second.repair.size, second.records.bytes);
  assert.equal(second.prunedKept.length, 1);
  assert.equal(second.finalKeys.length, 1);
  assert.equal(second.finalKeys[0], first.keys[0], 'the touched and repaired page is newer than the untouched one');
  assert.equal(second.files.includes('page-' + first.keys[1] + '.bin'), false, 'the older LRU page file is removed');
  console.log('Geometry page cache OPFS timings (ms): cold 8 MiB ' + first.timings.firstMs
    + ', cold 4 MiB ' + first.timings.secondMs + ', warm validated 8 MiB ' + second.timings.warmMs
    + ', corrupt repair ' + second.timings.repairMs + ', prune ' + second.timings.pruneMs);
});


test('Portable OPFS stores and adopts a forced-chunked NWD branch and falls back when a chunk is corrupt or missing', { timeout: 180000 }, async (t) => {
  const { createHash } = await import('node:crypto');
  const url = await servePortableHtml(t);
  const fixtureBytes = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const fixtureHash = createHash('sha256').update(fixtureBytes).digest('hex');
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.addInitScript(() => { Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true }); });
  await page.addInitScript(() => {
    window.nwdPosts = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message && typeof message === 'object' && typeof message.type === 'string') window.nwdPosts.push(message.type);
      return post.call(this, message, ...rest);
    };
  });
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('tectum-3d-project', { create: true });
    for await (const [name] of dir.entries()) await dir.removeEntry(name, { recursive: true });
  });
  await page.locator('#portable-open-opfs').click();
  await waitForOpfsCatalog(page);
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const tree = page.locator('#tag-tree');
  const waitChunkedEntry = async (previousFile = null) => {
    // Return the directory+manifest snapshot from the same page evaluation.
    // A separate read after the wait can still race Chromium's atomic manifest
    // replacement (index.json can be briefly unavailable).
    return await waitForPageValue(page, async (prev) => {
      const root = await navigator.storage.getDirectory();
      try {
        const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
        const files = [];
        for await (const [name, handle] of dir.entries()) {
          // FileSystemWritableFileStream.close() can leave Chromium's internal
          // *.crswap file visible for a moment. Wait until the directory is stable.
          if (name.endsWith('.crswap')) return null;
          files.push({ name, size: (await handle.getFile()).size });
        }
        const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
        const entries = Object.values(manifest.entries);
        if (entries.length !== 1) return null;
        const entry = entries[0];
        if (!(entry.kind === 'chunked' && Array.isArray(entry.chunks) && entry.chunks.length > 0
            && (!prev || !entry.chunks.some((chunk) => chunk.file === prev)))) return null;
        return { files: files.sort((a, b) => a.name.localeCompare(b.name)), manifest };
      } catch { return null; }
    }, 30000, previousFile);
  };
  const openOpfsPage = async () => {
    await page.reload();
    await page.waitForSelector('#portable-project-dialog[open]');
    await page.waitForSelector('#portable-open-opfs');
    await page.locator('#portable-open-opfs').click();
    await waitForOpfsCatalog(page);
    await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
  };
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().setNwdBranchCacheOptions({ forceChunked: true }));
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const coldPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(coldPosts.includes('nwLoad'), 'the first forced-chunked branch load decodes normally');
  const first = await waitChunkedEntry();
  const firstEntry = Object.values(first.manifest.entries)[0];
  assert.equal(first.manifest.format, 1);
  assert.equal(first.manifest.version, 1);
  assert.equal(firstEntry.kind, 'chunked');
  assert.equal(firstEntry.contentHash, fixtureHash);
  assert.equal(firstEntry.lod, 1);
  assert.equal(firstEntry.sourceTriangles, 12);
  assert.equal(firstEntry.effectiveTriangles, 12);
  assert.equal(firstEntry.elementCount, 1);
  assert.equal(firstEntry.geometryCount, 1);
  assert.equal(firstEntry.partCount, 1);
  assert.equal(firstEntry.chunkCount, 1, 'the single-element fixture needs one chunk page');
  assert.equal(firstEntry.chunks.length, 1);
  const firstChunk = firstEntry.chunks[0];
  assert.equal(firstChunk.index, 0);
  assert.equal(firstChunk.firstElement, 0);
  assert.equal(firstChunk.elementCount, 1);
  assert.ok(firstChunk.file.endsWith('-c0000.bin.gz'));
  assert.equal(firstEntry.bytes, firstChunk.bytes);
  assert.equal(firstEntry.payloadBytes, firstChunk.payloadBytes);
  assert.deepEqual(first.files.map((file) => file.name).sort(), ['index.json', firstChunk.file].sort());
  assert.equal(first.files.find((file) => file.name === firstChunk.file).size, firstChunk.bytes);

  // Warm reopen: the branch is unloaded until enabled, then adopted without worker decode.
  await openOpfsPage();
  await expectShownCount(page, 'В кадре 0 объектов');
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const warmPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(warmPosts.includes('nwAdoptPlan'), 'a chunked warm hit asks the worker for the exact plan');
  assert.ok(warmPosts.includes('nwAdopt'));
  assert.equal(warmPosts.includes('nwLoad'), false, 'chunked adoption does not run nwLoad');
  assert.equal(warmPosts.includes('nwNext'), false);
  assert.equal(warmPosts.includes('nwCommit'), false);
  let loaded = await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].elements, 1);
  assert.equal(loaded[0].triangles, 12);

  // Same-size corruption of the chunk page must reject it and fall back to nwLoad.
  await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
    const handle = await dir.getFileHandle(file);
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    bytes[bytes.length - 8] ^= 0xff;
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  }, firstChunk.file);
  await openOpfsPage();
  await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().setNwdBranchCacheOptions({ forceChunked: true }));
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const repairPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(repairPosts.includes('nwAdoptPlan'));
  assert.equal(repairPosts.includes('nwAdopt'), false, 'a corrupt chunk page is never adopted');
  assert.ok(repairPosts.includes('nwLoad'), 'a corrupt chunk page falls back to worker decode');
  const repaired = await waitChunkedEntry(firstChunk.file);
  const repairedEntry = Object.values(repaired.manifest.entries)[0];
  assert.notEqual(repairedEntry.chunks[0].file, firstChunk.file, 'the corrupt chunk set is replaced by a new one');
  assert.equal(repaired.files.some((file) => file.name === firstChunk.file), false, 'the corrupt chunk file is removed');
  assert.equal(repairedEntry.sourceTriangles, 12);

  // A missing chunk file is also rejected and falls back cleanly.
  await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
    await dir.removeEntry(file);
  }, repairedEntry.chunks[0].file);
  await openOpfsPage();
  await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().setNwdBranchCacheOptions({ forceChunked: true }));
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const missingPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(missingPosts.includes('nwLoad'), 'a missing chunk falls back to worker decode');
  assert.equal(missingPosts.includes('nwAdopt'), false);
  const afterMissing = await waitChunkedEntry(repairedEntry.chunks[0].file);
  const afterMissingEntry = Object.values(afterMissing.manifest.entries)[0];
  assert.notEqual(afterMissingEntry.chunks[0].file, repairedEntry.chunks[0].file);
  assert.equal(afterMissing.files.some((file) => file.name === repairedEntry.chunks[0].file), false);
  loaded = await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded[0].elements, 1);
  assert.equal(loaded[0].triangles, 12);
});

test('Portable memory/Desktop mode stores and adopts a forced-chunked NWD branch from IndexedDB', { timeout: 150000 }, async (t) => {
  const { createHash } = await import('node:crypto');
  const url = pathToFileURL(portableHtml).href;
  const fixtureBytes = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const fixtureHash = createHash('sha256').update(fixtureBytes).digest('hex');
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await context.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await context.addInitScript(() => {
    window.nwdPosts = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message && typeof message === 'object' && typeof message.type === 'string') window.nwdPosts.push(message.type);
      return post.call(this, message, ...rest);
    };
  });
  const openMemoryPage = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(url);
    await page.waitForSelector('#portable-project-dialog[open]');
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    return page;
  };
  const readDb = (page) => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tectum-nwd-branch-cache');
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('branches')) request.result.createObjectStore('branches', { keyPath: 'key' });
        if (!request.result.objectStoreNames.contains('branch-chunks')) request.result.createObjectStore('branch-chunks', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const all = await new Promise((resolve, reject) => {
        const request = db.transaction('branches', 'readonly').objectStore('branches').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const chunks = await new Promise((resolve, reject) => {
        const request = db.transaction('branch-chunks', 'readonly').objectStore('branch-chunks').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return {
        records: all.map((record) => ({
          key: record.key, kind: record.kind, contentHash: record.contentHash, lod: record.lod,
          bytes: record.bytes, payloadBytes: record.payloadBytes, chunkCount: record.chunkCount,
          elementCount: record.elementCount, sourceTriangles: record.sourceTriangles,
          effectiveTriangles: record.effectiveTriangles, sha256: record.sha256, blobSize: record.blob?.size,
          chunks: record.chunks?.map((chunk) => ({ index: chunk.index, file: chunk.file, bytes: chunk.bytes,
            payloadBytes: chunk.payloadBytes, sha256: chunk.sha256, firstElement: chunk.firstElement,
            elementCount: chunk.elementCount, sourceTriangles: chunk.sourceTriangles }))
        })),
        chunkRecords: chunks.map((record) => ({ key: record.key, index: record.index, bytes: record.bytes,
          payloadBytes: record.payloadBytes, sha256: record.sha256, blobSize: record.blob?.size }))
      };
    } finally { db.close(); }
  });
  const page1 = await openMemoryPage();
  const tree1 = page1.locator('#tag-tree');
  await page1.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree1.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page1.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().setNwdBranchCacheOptions({ forceChunked: true }));
  await page1.evaluate(() => { window.nwdPosts = []; });
  await tree1.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree1.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  await page1.waitForFunction(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tectum-nwd-branch-cache');
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('branches')) request.result.createObjectStore('branches', { keyPath: 'key' });
        if (!request.result.objectStoreNames.contains('branch-chunks')) request.result.createObjectStore('branch-chunks', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const all = await new Promise((resolve, reject) => {
        const request = db.transaction('branches', 'readonly').objectStore('branches').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const chunks = await new Promise((resolve, reject) => {
        const request = db.transaction('branch-chunks', 'readonly').objectStore('branch-chunks').getAllKeys();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return all.length === 1 && all[0].kind === 'chunked' && chunks.length === all[0].chunkCount;
    } catch { return false; } finally { db.close(); }
  }, null, { timeout: 30000 });
  // The cache store runs in the background. A fresh read can briefly race a
  // still-settling IndexedDB snapshot; wait for the checkpoint we are about to
  // assert instead of sampling it once.
  let stored = await readDb(page1);
  for (let attempt = 0; stored.records.length === 0 && attempt < 20; attempt++) {
    await page1.waitForTimeout(100);
    stored = await readDb(page1);
  }
  assert.equal(stored.records.length, 1);
  const record = stored.records[0];
  assert.equal(record.kind, 'chunked');
  assert.equal(record.contentHash, fixtureHash);
  assert.equal(record.lod, 1);
  assert.equal(record.elementCount, 1);
  assert.equal(record.sourceTriangles, 12);
  assert.equal(record.effectiveTriangles, 12);
  assert.equal(record.chunkCount, 1);
  assert.equal(record.chunks.length, 1);
  assert.equal(record.chunks[0].file, undefined, 'IndexedDB chunk descriptors do not need folder file names');
  assert.equal(record.blobSize, undefined, 'the chunked manifest record carries no single page blob');
  assert.equal(record.bytes, record.chunks[0].bytes);
  assert.equal(stored.chunkRecords.length, 1);
  assert.equal(stored.chunkRecords[0].index, 0);
  assert.equal(stored.chunkRecords[0].bytes, record.chunks[0].bytes);
  assert.equal(stored.chunkRecords[0].payloadBytes, record.chunks[0].payloadBytes);
  assert.equal(stored.chunkRecords[0].blobSize, record.chunks[0].bytes);
  assert.equal(stored.chunkRecords[0].sha256, record.chunks[0].sha256);
  await page1.close();

  // A second page in memory mode can only hit IndexedDB; chunked adoption must not decode records.
  const page2 = await openMemoryPage();
  const tree2 = page2.locator('#tag-tree');
  await page2.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree2.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page2.evaluate(() => { window.nwdPosts = []; });
  await tree2.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree2.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const adoptPosts = await page2.evaluate(() => window.nwdPosts);
  assert.ok(adoptPosts.includes('nwAdoptPlan'));
  assert.ok(adoptPosts.includes('nwAdopt'));
  assert.equal(adoptPosts.includes('nwLoad'), false, 'IndexedDB chunked adoption does not decode NWD records');
  assert.equal(adoptPosts.includes('nwNext'), false);
  const loaded2 = await page2.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded2.length, 1);
  assert.equal(loaded2[0].elements, 1);
  assert.equal(loaded2[0].triangles, 12);

  // Corrupt the stored chunk blob at the same size; the next open falls back to nwLoad.
  await page2.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tectum-nwd-branch-cache');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      // Read and mutate the blob before opening the write transaction: awaiting
      // inside an IndexedDB transaction lets it auto-commit too early.
      const chunk = await new Promise((resolve, reject) => {
        const request = db.transaction('branch-chunks', 'readonly').objectStore('branch-chunks').getAll();
        request.onsuccess = () => resolve(request.result[0]); request.onerror = () => reject(request.error);
      });
      const bytes = new Uint8Array(await chunk.blob.arrayBuffer());
      bytes[bytes.length - 8] ^= 0xff;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('branch-chunks', 'readwrite');
        tx.objectStore('branch-chunks').put({ ...chunk, blob: new Blob([bytes]) });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('corrupt chunk transaction aborted'));
      });
    } finally { db.close(); }
  });
  await page2.close();
  const page3 = await openMemoryPage();
  const tree3 = page3.locator('#tag-tree');
  await page3.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree3.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page3.evaluate(() => { window.nwdPosts = []; });
  await tree3.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree3.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const fallbackPosts = await page3.evaluate(() => window.nwdPosts);
  assert.ok(fallbackPosts.includes('nwLoad'), 'a corrupt IndexedDB chunk falls back to worker decode');
  assert.equal(fallbackPosts.includes('nwAdopt'), false);
  await page3.waitForFunction(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tectum-nwd-branch-cache');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const all = await new Promise((resolve, reject) => {
        const request = db.transaction('branches', 'readonly').objectStore('branches').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      const chunks = await new Promise((resolve, reject) => {
        const request = db.transaction('branch-chunks', 'readonly').objectStore('branch-chunks').getAllKeys();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return all.length === 1 && all[0].kind !== 'chunked' && chunks.length === 0;
    } catch { return false; } finally { db.close(); }
  }, null, { timeout: 30000 });
  const repaired = await readDb(page3);
  assert.equal(repaired.records.length, 1);
  assert.equal(repaired.records[0].kind, undefined, 'the fallback stores a normal single page again');
  assert.equal(repaired.chunkRecords.length, 0, 'the corrupt chunk record is removed with its entry');
  assert.equal(repaired.records[0].blobSize, repaired.records[0].bytes);
  const loaded3 = await page3.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded3[0].elements, 1);
  assert.equal(loaded3[0].triangles, 12);
});


test('Portable keeps document bytes in external blobs across IDB snapshot restore', { timeout: 90000 }, async () => {
  assert.ok(existsSync(portableHtml), 'Run npm run build:portable first');
  const channel = process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge';
  const browser = await chromium.launch({ channel });
  const context = await browser.newContext({ locale: 'ru-RU' });
  await context.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  try {
    const pdf = new PDFDocument(), parts = [];
    const pdfBuffer = new Promise(resolve => { pdf.on('data', part => parts.push(part)); pdf.on('end', () => resolve(Buffer.concat(parts))); });
    pdf.text('PV-001 portable external document blob.');
    pdf.end();
    const buffer = await pdfBuffer;
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.evaluate(() => window.__TECTUM_DOCUMENT_WORKSPACE__.show());
    await page.locator('#documents-dialog').waitFor();
    await page.locator('#documents-file').setInputFiles({ name: 'portable-blob.pdf', mimeType: 'application/pdf', buffer });
    await page.locator('#documents-submit').click();
    await page.locator('#documents-list button').filter({ hasText: 'portable-blob.pdf' }).waitFor({ timeout: 35000 });
    const stored = await page.evaluate(async () => {
      const c = window.__TECTUM_RUNTIME__.getCatalog();
      const row = c.db.prepare('SELECT id,length(bytes) AS len FROM project_documents').get();
      const blobs = await window.__TECTUM_RUNTIME__.store.listDocumentBlobs();
      return { id: row.id, len: row.len, blobCount: blobs.size, blobSizes: [...blobs.values()].map(v => v.byteLength), external: c.documents.externalBlobs().length };
    });
    assert.equal(stored.len, 0, 'document bytes must not stay in SQLite');
    assert.equal(stored.blobCount, 1);
    assert.equal(stored.external, 1);
    assert.equal(stored.blobSizes[0], buffer.length);
    const backupBytes = await page.evaluate(async () => {
      const rt = window.__TECTUM_RUNTIME__, c = rt.getCatalog();
      return Array.from(await rt.store.buildBackupZip(c.exportBytes(), c.attachments.listAll()));
    });
    const backup = await JSZip.loadAsync(Buffer.from(backupBytes));
    assert.ok(Object.keys(backup.files).some(name => /^document-blobs\/[0-9a-f]{64}$/.test(name)), 'backup includes external document blobs');
    await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
    await page.reload();
    await page.waitForSelector('#portable-project-dialog[open]', { timeout: 10000 });
    await page.getByRole('button', { name: /Восстановить последний снимок/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled, null, { timeout: 15000 });
    const restored = await page.evaluate(() => {
      const c = window.__TECTUM_RUNTIME__.getCatalog();
      const doc = c.documents.list()[0];
      const bytes = c.documents.file(doc.id).bytes;
      return { count: c.documents.list().length, byteLength: bytes.byteLength, head: String.fromCharCode(...bytes.slice(0, 5)) };
    });
    assert.deepEqual(restored, { count: 1, byteLength: buffer.length, head: '%PDF-' });
    assert.deepEqual(pageErrors, []);
  } finally { await browser.close(); }
});


test('Portable OPFS stores document blobs in the project folder and reuses them after reload', { timeout: 90000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    const pdf = new PDFDocument(), parts = [];
    const pdfBuffer = new Promise(resolve => { pdf.on('data', part => parts.push(part)); pdf.on('end', () => resolve(Buffer.concat(parts))); });
    pdf.text('PV-001 OPFS document blob.');
    pdf.end();
    const buffer = await pdfBuffer;
    await page.goto(url);
    await page.waitForSelector('#portable-project-dialog[open]');
    await page.locator('#portable-open-opfs').click();
    await waitForOpfsCatalog(page);
    const upload = async () => {
      await page.evaluate(() => window.__TECTUM_DOCUMENT_WORKSPACE__.show());
      await page.locator('#documents-dialog').waitFor();
      await page.locator('#documents-file').setInputFiles({ name: 'opfs-blob.pdf', mimeType: 'application/pdf', buffer });
      await page.locator('#documents-submit').click();
      await page.locator('#documents-list button').filter({ hasText: 'opfs-blob.pdf' }).waitFor({ timeout: 30000 });
    };
    const readOpfs = async () => page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const project = await root.getDirectoryHandle('tectum-3d-project');
      const dir = await project.getDirectoryHandle('document-blobs');
      const names = []; for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') names.push(name);
      names.sort();
      const c = window.__TECTUM_RUNTIME__.getCatalog();
      const row = c.db.prepare('SELECT length(bytes) AS len FROM project_documents').get();
      const doc = c.documents.list()[0];
      return { names, len: row.len, count: c.documents.list().length, fileLength: c.documents.file(doc.id).bytes.byteLength };
    });
    await upload();
    const stored = await readOpfs();
    assert.equal(stored.names.length, 1);
    assert.match(stored.names[0], /^[0-9a-f]{64}$/);
    assert.equal(stored.len, 0);
    assert.equal(stored.count, 1);
    assert.equal(stored.fileLength, buffer.length);
    await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
    await page.reload();
    await page.waitForSelector('#portable-project-dialog[open]');
    await page.locator('#portable-open-opfs').click();
    await waitForOpfsCatalog(page);
    const reopened = await readOpfs();
    assert.deepEqual(reopened, stored);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
