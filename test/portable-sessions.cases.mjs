import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { ifcGrid } from './scene-load-fixture.mjs';
import {
  portableHtml, demoIfc, servePortableHtml, waitForOpfsCatalog, waitForPageValue,
  expectShownCount
} from './portable-fixtures.mjs';

test('Portable OPFS adopts a previously loaded NWD branch from cache/nwd-branches, repairs corruption and keys LOD', { timeout: 180000 }, async (t) => {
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
  const readBranchCache = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    try {
      const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
      const files = [];
      for await (const [name, handle] of dir.entries()) files.push({ name, size: (await handle.getFile()).size });
      const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
      return { files: files.sort((a, b) => a.name.localeCompare(b.name)), manifest };
    } catch (error) { return { error: error?.name || String(error) }; }
  });
  // waitForPageValue has no argument form, so use an inline predicate per step.
  const waitOneEntry = () => waitForPageValue(page, async () => {
    const root = await navigator.storage.getDirectory();
    try {
      const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
      const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
      return Object.keys(manifest.entries).length === 1 ? true : false;
    } catch { return false; }
  }, 30000);
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const firstPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(firstPosts.includes('nwLoad'), 'the first cold branch load decodes in the worker');
  assert.equal(firstPosts.includes('nwAdopt'), false, 'nothing is adopted before a page is persisted');
  await waitOneEntry();
  const first = await readBranchCache();
  assert.equal(first.manifest.format, 1);
  assert.equal(first.manifest.version, 1);
  const firstEntries = Object.values(first.manifest.entries);
  assert.equal(firstEntries.length, 1);
  const firstEntry = firstEntries[0];
  assert.equal(firstEntry.contentHash, fixtureHash);
  assert.equal(firstEntry.lod, 1);
  assert.equal(firstEntry.sourceTriangles, 12);
  assert.equal(firstEntry.effectiveTriangles, 12);
  assert.equal(firstEntry.elementCount, 1);
  assert.match(firstEntry.file, /^branch-[0-9a-f]{64}-[a-z0-9-]+\.bin\.gz$/);
  assert.equal(first.files.find((file) => file.name === firstEntry.file).size, firstEntry.bytes);
  assert.deepEqual(first.files.map((file) => file.name).sort(), ['index.json', firstEntry.file].sort());
  console.log('NWD branch cache OPFS page bytes: ' + firstEntry.bytes);

  // Warm reopen: the branch is still unloaded on open, and loading it adopts the page.
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.locator('#portable-open-opfs').click();
  await waitForOpfsCatalog(page);
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
  await expectShownCount(page, 'В кадре 0 объектов', 'a warm reopen still starts with the branch unloaded');
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const warmPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(warmPosts.includes('nwAdoptPlan'), 'a warm reopen asks the worker for the exact plan');
  assert.ok(warmPosts.includes('nwAdopt'), 'the branch is adopted into loaded bookkeeping');
  assert.equal(warmPosts.includes('nwLoad'), false, 'no full NWD record decode on a warm hit');
  assert.equal(warmPosts.includes('nwNext'), false, 'no geometry is streamed from record decode');
  assert.equal(warmPosts.includes('nwCommit'), false, 'adoption replaces nwCommit');
  const loaded = await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].elements, 1);
  assert.equal(loaded[0].triangles, 12);
  assert.match(await page.locator('#nwd-tree-meta').textContent(), /^12\s*\//);
  assert.match(await page.locator('#shown-count').innerText(), /1/);

  // Same-size corruption of the page must reject the descriptor and fall back to the worker.
  await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
    const handle = await dir.getFileHandle(file);
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    bytes[bytes.length - 8] ^= 0xff;
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  }, firstEntry.file);
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.locator('#portable-open-opfs').click();
  await waitForOpfsCatalog(page);
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
  await page.evaluate(() => { window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const repairPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(repairPosts.includes('nwAdoptPlan'));
  assert.equal(repairPosts.includes('nwAdopt'), false, 'a corrupt page is never adopted');
  assert.ok(repairPosts.includes('nwLoad'), 'a corrupt page falls back to worker decode');
  assert.ok(repairPosts.includes('nwCommit'));
  const repaired = await waitForPageValue(page, async () => {
    const root = await navigator.storage.getDirectory();
    try {
      const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
      const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
      return Object.keys(manifest.entries).length === 1 ? manifest : null;
    } catch { return null; }
  }, 30000);
  const repairedEntry = Object.values(repaired.entries)[0];
  assert.notEqual(repairedEntry.file, firstEntry.file, 'the corrupt page was replaced by a new validated one');
  assert.equal(repairedEntry.lod, 1);
  const afterRepair = await readBranchCache();
  assert.equal(afterRepair.files.some((file) => file.name === firstEntry.file), false, 'the corrupt page file was removed');
  assert.equal((await page.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels()))[0].triangles, 12);

  // Changing the LOD setting is a different cache key: the full-detail page is not adopted at 0.5.
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
  await page.evaluate(() => { window.__TECTUM_RUNTIME__.getViewer().setNwdLod(0.5); window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const lodPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(lodPosts.includes('nwLoad'), 'a different LOD level does not reuse the full-detail page');
  assert.equal(lodPosts.includes('nwAdopt'), false);
  const twoEntries = await waitForPageValue(page, async () => {
    const root = await navigator.storage.getDirectory();
    try {
      const dir = await (await (await root.getDirectoryHandle('tectum-3d-project')).getDirectoryHandle('cache')).getDirectoryHandle('nwd-branches');
      const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
      const entries = Object.values(manifest.entries);
      return entries.length === 2 && entries.some((entry) => entry.lod === 0.5) ? manifest : null;
    } catch { return null; }
  }, 30000);
  const lodEntry = Object.values(twoEntries.entries).find((entry) => entry.lod === 0.5);
  assert.equal(lodEntry.contentHash, fixtureHash);
  assert.equal(lodEntry.lod, 0.5);
  // The tiny fixture is below the simplifier threshold, so both LOD pages render 12 triangles.
  assert.equal(lodEntry.effectiveTriangles, 12);
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
  await page.evaluate(() => { window.__TECTUM_RUNTIME__.getViewer().setNwdLod(1); window.nwdPosts = []; });
  await tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const backPosts = await page.evaluate(() => window.nwdPosts);
  assert.ok(backPosts.includes('nwAdopt'));
  assert.equal(backPosts.includes('nwLoad'), false, 'switching LOD back hits the matching LOD=1 page');
});

test('Portable memory/Desktop mode adopts a warm NWD branch from the IndexedDB fallback', { timeout: 120000 }, async (t) => {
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
  async function openMemoryPage() {
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(url);
    await page.waitForSelector('#portable-project-dialog[open]');
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    return page;
  }
  const page1 = await openMemoryPage();
  const tree1 = page1.locator('#tag-tree');
  await page1.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree1.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page1.evaluate(() => { window.nwdPosts = []; });
  await tree1.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree1.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const cached = await waitForPageValue(page1, async () => {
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
      if (!db.objectStoreNames.contains('branches')) return false;
      const records = await new Promise((resolve, reject) => {
        const request = db.transaction('branches', 'readonly').objectStore('branches').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return records.length ? records.map((record) => ({ key: record.key, contentHash: record.contentHash, lod: record.lod,
        bytes: record.bytes, blobSize: record.blob?.size, elementCount: record.elementCount })) : false;
    } finally { db.close(); }
  }, 30000);
  assert.equal(cached.length, 1);
  assert.match(cached[0].key, /^[0-9a-f]{64}$/);
  assert.equal(cached[0].contentHash, fixtureHash);
  assert.equal(cached[0].lod, 1);
  assert.equal(cached[0].blobSize, cached[0].bytes);
  assert.equal(cached[0].elementCount, 1);
  assert.ok(cached[0].bytes > 0);
  // No project folder exists in memory mode, so the second page can only hit IndexedDB.
  assert.equal(await page1.evaluate(() => window.__TECTUM_RUNTIME__.store.getState().hasFolder), false);
  await page1.close();

  const page2 = await openMemoryPage();
  const tree2 = page2.locator('#tag-tree');
  await page2.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree2.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page2.evaluate(() => { window.nwdPosts = []; });
  await tree2.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await tree2.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  const posts = await page2.evaluate(() => window.nwdPosts);
  assert.ok(posts.includes('nwAdoptPlan'));
  assert.ok(posts.includes('nwAdopt'));
  assert.equal(posts.includes('nwLoad'), false, 'IndexedDB fallback adoption does not decode NWD records');
  assert.equal(posts.includes('nwNext'), false);
  const loaded = await page2.evaluate(() => window.__TECTUM_RUNTIME__.getViewer().getLoadedModels());
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].elements, 1);
  assert.equal(loaded[0].triangles, 12);
  assert.match(await page2.locator('#nwd-tree-meta').textContent(), /^12\s*\//);
});


test('Portable switches recent project folders from the header and remembers them after reload', { timeout: 120000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({
    channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge',
    args:['--disable-background-networking','--disable-component-update','--disable-sync',
      '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(20000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{ if (/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin) errors.push(r.url()); });
  await page.addInitScript(()=>{
    // Track live global listeners without holding references to their closures.
    const keys=new WeakMap(), active=new Set();
    let serial=0;
    for(const target of [window,document]) {
      for(const method of ['addEventListener','removeEventListener']) {
        const original=target[method];
        target[method]=function(type,fn,options) {
          if (fn && !options?.once && !options?.signal) {
            if (!keys.has(fn)) keys.set(fn,++serial);
            const capture=typeof options==='boolean'?options:Boolean(options?.capture);
            const key=[target===window,type,keys.get(fn),capture].join('/');
            if (method==='addEventListener') active.add(key); else active.delete(key);
          }
          return original.call(this,type,fn,options);
        };
      }
    }
    window.listenerCounts=()=>[...active].map(key=>key.split('/').slice(0,2).join('/')).sort();
  });
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for (const name of ['recent-a', 'recent-b']) {
      const dir = await root.getDirectoryHandle(name, { create: true });
      for await (const [child] of dir.entries()) await dir.removeEntry(child, { recursive: true });
    }
    window.__pickName = 'recent-a';
    window.showDirectoryPicker = async () => root.getDirectoryHandle(window.__pickName);
  });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.store.getState().folderName === 'recent-a');
  const populated=process.env.IFC_SWITCH_MODELS==='1';
  const seed=async count=>{
    await page.waitForFunction(()=>!document.querySelector('#ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input',{name:'equipment.ifc', mimeType:'application/octet-stream',buffer:ifcGrid(count)});
    await page.getByRole('button',{name:'Позже',exact:true}).click();
    await page.evaluate(()=>window.__TECTUM_RUNTIME__.saveNow());
  };
  if(populated)await seed(100);
  await page.locator('#portable-project-btn').click();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.evaluate(() => { window.__pickName = 'recent-b'; });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.store.getState().folderName === 'recent-b');
  if(populated)await seed(101);
  await waitForPageValue(page, () => document.querySelectorAll('#portable-recent-folders option').length === 3);
  assert.deepEqual(await page.locator('#portable-recent-folders option').allTextContents(),
    ['Недавние папки…', 'recent-b', 'recent-a']);
  await page.locator('#portable-recent-folders').selectOption({ label: 'recent-a' });
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.store.getState().folderName === 'recent-a');

  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  const afterReload = await page.locator('#portable-recent-folders option').allTextContents();
  assert.deepEqual(afterReload, ['Недавние папки…', 'recent-a', 'recent-b']);
  await page.getByRole('button', { name: /Продолжить работу с «recent-a»/ }).click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.store.getState().folderName === 'recent-a');
  // A resumed folder is initialized asynchronously; wait until the app is ready before switching again.
  await page.waitForFunction(() => document.getElementById('connection').dataset.state === 'ready' && !document.getElementById('portable-project-dialog').open);
  await page.locator('#portable-recent-folders').selectOption({ label: 'recent-b' });
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.store.getState().folderName === 'recent-b');
  const ready=()=>page.waitForFunction(()=>document.querySelector('#connection').dataset.state==='ready' &&
    !document.querySelector('#portable-project-dialog').open && !document.querySelector('#portable-recent-folders').disabled);
  const counts=()=>page.evaluate(()=>({listeners:window.listenerCounts(),canvases:document.querySelectorAll('canvas').length}));
  await ready();
  const before=await counts();
  const debuggerSession=await page.context().newCDPSession(page);
  async function memory() {
    await debuggerSession.send('HeapProfiler.collectGarbage');
    return debuggerSession.send('Runtime.getHeapUsage');
  }
  async function verifyScene(expected){
    if(!populated)return;
    await page.waitForFunction(count=>{
      const viewer=window.__TECTUM_RUNTIME__.getViewer();
      return viewer?.getLoadedModels().length===1 && viewer.getLoadedGuids().length===count;
    },expected,{timeout:6000});
  }
  await verifyScene(101);
  const samples=[await memory()];
  for (let i=0;i<(populated?40:10);i++){
    const folder=i%2?'recent-b':'recent-a';
    await page.locator('#portable-recent-folders').selectOption({label:folder});
    await page.waitForFunction(name=>window.__TECTUM_RUNTIME__.store.getState().folderName===name,folder);
    await ready();
    await verifyScene(i%2?101:100);
    assert.deepEqual(await counts(),before,'Listeners and canvas count after switch '+(i+1));
    samples.push(await memory());
  }
  console.log('Project switches', JSON.stringify({populated,before,samples}));
  await debuggerSession.detach();
  assert.deepEqual(errors,[]);
});

test('Portable falls back to OPFS persistent browser storage without a folder picker', { timeout: 150000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.addInitScript(() => { Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true }); });
  await page.addInitScript(() => {
    window.meshPosts = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message && typeof message === 'object') window.meshPosts.push(message.type);
      return send.call(this, message, ...rest);
    };
  });
  page.setDefaultTimeout(20000);
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.locator('#portable-open-opfs').click();
  await waitForOpfsCatalog(page);
  assert.equal(await page.evaluate(() => window.__TECTUM_RUNTIME__.store.getState().canUseFolderApi), false);
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.setInputFiles('#ifc-upload-input', demoIfc);
  await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
  await page.evaluate(async () => {
    await window.__TECTUM_RUNTIME__.saveNow();
    await window.__TECTUM_RUNTIME__.store.saveAttachment('note.txt', new TextEncoder().encode('note'), 'text/plain');
  });
  await waitForPageValue(page, async () => (await window.__TECTUM_RUNTIME__.store.listP3dmCache()).length > 0);
  const layout = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('tectum-3d-project');
    const names = [];
    for await (const [name] of dir.entries()) names.push(name);
    return names.sort();
  });
  for (const required of ['project.sqlite', 'models', 'attachments', 'cache']) {
    assert.ok(layout.includes(required), 'OPFS must contain ' + required);
  }

  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.locator('#portable-open-opfs').click();
  await waitForOpfsCatalog(page);
  await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
  assert.deepEqual((await page.evaluate(() => window.meshPosts)).filter((type) => type === 'mesh'), [], 'OPFS geometry cache is reused after reload');
  await page.waitForFunction(() => document.getElementById('shown-count').textContent.includes('128'));
  assert.match(await page.locator('#shown-count').innerText(), /128/);
  const restored = await page.evaluate(async () => {
    const store = window.__TECTUM_RUNTIME__.store;
    const models = await store.listModelFiles();
    const attachment = await store.readAttachment('note.txt');
    return { models: models.map((model) => model.filename), attachment: new TextDecoder().decode(attachment) };
  });
  assert.deepEqual(restored.models, ['models/plant-room.ifc']);
  assert.equal(restored.attachment, 'note');
});
