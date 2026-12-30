import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import {
  portableHtml, demoIfc, servePortableHtml, waitForOpfsCatalog, waitForPageValue,
  installNwdOpenProbe, waitForNwdFolderCache, clearNwdSessionIndexIdb
} from './portable-fixtures.mjs';

test('Portable isolates folder saves, preserves registry in ZIP and handles IndexedDB loss',async t=>{
  const browser=await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge'});
  t.after(()=>browser.close());
  const page=await browser.newPage({ locale: 'ru-RU', offline:true});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.waitForSelector('#portable-project-dialog[open]');
const results=await page.evaluate(async()=>{
const rt=window.__TECTUM_RUNTIME__,s=rt.store,wait=ms=>new Promise(r=>setTimeout(r,ms));
function dir(name){
 const files=new Map(),missing=()=>{throw new DOMException('missing','NotFoundError')};
 return {kind:'directory',name,queryPermission:async()=>'granted',requestPermission:async()=>'granted',keys:()=>files.keys(),entries:()=>files.entries(),
 async getDirectoryHandle(n,opt){if(!files.has(n)&&opt?.create)files.set(n,dir(n));return files.get(n)??missing()},
 async getFileHandle(n,opt){if(!files.has(n)&&opt?.create){let blob=new File([],n);files.set(n,{kind:'file',name:n,getFile:async()=>blob,createWritable:async()=>({write:async data=>{blob=new File([data],n)},close:async()=>{}})})}return files.get(n)??missing()}
 };
}
const root=dir('fake');
const A=await root.getDirectoryHandle('ProjectA',{create:true}),B=await root.getDirectoryHandle('ProjectB',{create:true});
const names=async d=>{const a=[];for await (const n of d.keys())a.push(n);return a.sort()};
const out={};
const idbKeys=()=>new Promise((resolve,reject)=>{const rq=indexedDB.open('3d-portal-portable');rq.onerror=()=>reject(rq.error);rq.onsuccess=()=>{const db=rq.result;const tx=db.transaction('kv','readonly');const q=tx.objectStore('kv').getAllKeys();q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=()=>{db.close();reject(q.error)}}});
window.showDirectoryPicker=async()=>A;
await rt.openFolder();
const db=rt.getCatalog().exportBytes();
const registry=new File(['Tag,Value\nP-01,12\n'],'audit.csv');
await s.saveRegistryFile(registry);
out.registryBefore=(await s.listRegistryFiles()).map(f=>f.path);
const zip=await s.buildBackupZip(db,[]);
await rt.saveNow();
out.A=await names(A);
// Folder saves must not duplicate the full database into IndexedDB.
out.idbAfterA=await idbKeys();
out.snapshotAfterA=(await s.loadIdbSnapshot())===null;
out.snapshotMetaAfterA=await s.loadIdbSnapshotMeta();
window.showDirectoryPicker=async()=>B;
await rt.openFolder();
out.afterSwitch={snapshotIsNull:(await s.loadIdbSnapshot())===null,filesInB:await names(B),status:document.querySelector('#portable-save-status').textContent};
await rt.saveNow();
out.B=await names(B);
out.idbAfterB=await idbKeys();
out.recents=(await s.getRecentFolders()).map(f=>({name:f.name,permission:f.permission}));
await s.restoreBackup(zip);
out.registryAfter=(await s.listRegistryFiles()).map(f=>f.path);
const slow=dir('slow'),other=dir('other');
await s.openFolderHandle(slow);
const writeA=s.saveDbBytes(db);
await s.openFolderHandle(other);
await writeA;await wait(150);
out.inFlight={A:await names(slow),B:await names(other)};
if(out.inFlight.B.includes('project.sqlite')){
 const written=new Uint8Array(await (await (await other.getFileHandle('project.sqlite')).getFile()).arrayBuffer());
 out.inFlight.BreceivedA=written.length===db.length&&db.every((v,i)=>written[i]===v)
}

Object.defineProperty(window,'indexedDB',{value:undefined,configurable:true});
await s.openInMemory({name:'no-snapshot'});
try {await s.saveDbBytes(db)} catch(error) {out.error=error.message}
out.unsaved=s.getState().dirty;
return out;
});
assert.equal(results.snapshotAfterA,true,'folder save must not keep a full IndexedDB snapshot');
assert.equal(results.idbAfterA.includes('project-snapshot-v2'),false);
assert.equal(results.idbAfterA.includes('project-db-snapshot'),false);
assert.equal(results.idbAfterA.includes('project-snapshot-meta'),true);
assert.match(results.snapshotMetaAfterA?.name || '',/ProjectA/);
assert.equal(results.afterSwitch.snapshotIsNull,true);
assert.deepEqual(results.afterSwitch.filesInB,[]);
assert.notEqual(results.afterSwitch.status,'Сохранено');
assert.equal(results.idbAfterB.includes('project-snapshot-v2'),false);
assert.deepEqual(results.recents.map(f=>f.name),['ProjectB','ProjectA']);
assert(results.A.includes('project.bak1.sqlite'));
assert(results.B.includes('project.bak1.sqlite'));
assert.equal(results.registryAfter.length,1);
assert.deepEqual(results.inFlight.B,[]);
assert(results.inFlight.A.includes('project.sqlite'));
assert.match(results.error,/IndexedDB/);
assert(results.unsaved);
});

test('Portable reuses cache/*.p3dm.gz on reload, rebuilds a corrupt cache, and invalidates only the affected model', { timeout: 150000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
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
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('portal-cache-folder', { create: true });
    for await (const [name] of dir.entries()) await dir.removeEntry(name, { recursive: true });
    window.showDirectoryPicker = async () => dir;
  });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.setInputFiles('#ifc-upload-input', demoIfc);
  await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
  const entries = await waitForPageValue(page, async () => {
    const list = await window.__TECTUM_RUNTIME__.store.listP3dmCache();
    return list.length ? list : null;
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].modelFilename, 'models/plant-room.ifc');
  assert.match(entries[0].file, /^[0-9a-f]{32}\.p3dm\.gz$/);
  assert.match(entries[0].options, /^v8-1-/);
  assert.ok(entries[0].bytes > 0);
  assert.ok((await page.evaluate(() => window.meshPosts)).includes('mesh'), 'first load parses the source');
  const layout = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('portal-cache-folder');
    const cache = await dir.getDirectoryHandle('cache');
    const names = [];
    for await (const [name] of cache.entries()) names.push(name);
    return names;
  });
  assert.ok(layout.includes('index.json'));
  assert.ok(layout.includes(entries[0].file));

  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
  assert.deepEqual((await page.evaluate(() => window.meshPosts)).filter((type) => type === 'mesh'), [], 'second open must use the cached P3DM without parsing');
  await page.locator('#tag-tree').getByRole('button', { name: 'Раскрыть EDWall-3D Lab', exact: true }).waitFor();
  await page.waitForFunction(() => document.getElementById('shown-count').textContent.includes('128'));
  assert.match(await page.locator('#shown-count').innerText(), /128/);

  // Damage the gzip payload but keep its size and manifest entry: it must count as a miss.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('portal-cache-folder');
    const cache = await dir.getDirectoryHandle('cache');
    for await (const [name, handle] of cache.entries()) {
      if (!name.endsWith('.p3dm.gz')) continue;
      const size = (await handle.getFile()).size;
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(size));
      await writable.close();
    }
    window.meshPosts = [];
  });
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
  const corruptPosts = await page.evaluate(() => window.meshPosts);
  assert.equal(corruptPosts.filter((type) => type === 'mesh').length, 1, 'corrupt cache must not be treated as ready geometry');
  await page.waitForFunction(() => document.getElementById('shown-count').textContent.includes('128'));
  assert.match(await page.locator('#shown-count').innerText(), /128/);
  const rebuilt = await waitForPageValue(page, async () => {
    const list = await window.__TECTUM_RUNTIME__.store.listP3dmCache();
    return list.length ? list : null;
  });
  assert.equal(rebuilt.length, 1);
  const rebuiltMagic = await page.evaluate(async (file) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('portal-cache-folder');
    const cache = await dir.getDirectoryHandle('cache');
    const fileHandle = await cache.getFileHandle(file);
    const head = new Uint8Array(await (await fileHandle.getFile()).slice(0, 2).arrayBuffer());
    return [...head];
  }, rebuilt[0].file);
  assert.deepEqual(rebuiltMagic, [0x1f, 0x8b], 'the rebuilt cache is a fresh gzip file');

  const invalidation = await page.evaluate(async () => {
    const store = window.__TECTUM_RUNTIME__.store;
    await store.addModelFile('second.ifc', new File(['SECOND'], 'second.ifc'), 'ifc');
    await store.writeProjectCache('second-key', new Uint8Array([1, 2, 3]), {
      modelFilename: 'models/second.ifc', revision: 'r-second', options: 'o'
    });
    const names = async () => (await store.listP3dmCache()).map((entry) => entry.modelFilename).sort();
    const out = { both: await names() };
    await store.addModelFile('second.ifc', new File(['SECOND REPLACED'], 'second.ifc'), 'ifc');
    out.afterReplace = await names();
    await store.removeModelFile('models/plant-room.ifc');
    out.afterRemove = await names();
    await store.writeProjectCache('stale-key', new Uint8Array([4]), {
      modelFilename: 'models/second.ifc', revision: 'old-revision', options: 'o'
    });
    await store.syncP3dmCache([{ filename: 'models/second.ifc', revision: 'new-revision' }]);
    out.afterSync = await names();
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('portal-cache-folder');
    const cache = await dir.getDirectoryHandle('cache');
    out.cacheFiles = [];
    for await (const [name] of cache.entries()) out.cacheFiles.push(name);
    return out;
  });
  assert.deepEqual(invalidation.both, ['models/plant-room.ifc', 'models/second.ifc']);
  assert.deepEqual(invalidation.afterReplace, ['models/plant-room.ifc']);
  assert.deepEqual(invalidation.afterRemove, []);
  assert.deepEqual(invalidation.afterSync, []);
  assert.equal(invalidation.cacheFiles.some((name) => name.endsWith('.p3dm.gz')), false);
});

test('Portable stores and restores the NWD session index in cache/nwd before IndexedDB and repairs a corrupt payload', { timeout: 180000 }, async (t) => {
  const { createHash } = await import('node:crypto');
  const { INDEX_VERSION, FOLDER_INDEX_FORMAT } = await import('../src/nwd-session-cache.js');
  const url = await servePortableHtml(t);
  const fixtureBytes = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const fixtureHash = createHash('sha256').update(fixtureBytes).digest('hex');
  const folderName = 'portal-nwd-index-folder';
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(30000);
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await installNwdOpenProbe(page);
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.evaluate(async (folderName) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folderName, { create: true });
    for await (const [name] of dir.entries()) await dir.removeEntry(name, { recursive: true });
    window.showDirectoryPicker = async () => dir;
  }, folderName);
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const tree = page.locator('#tag-tree');
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page.waitForFunction(() => window.nwOpenResults.some((result) => result.indexCache === 'rebuilt'));
  const cache = await waitForNwdFolderCache(page, folderName, fixtureHash);
  const manifest = cache.manifest;
  assert.equal(manifest.format, FOLDER_INDEX_FORMAT);
  assert.equal(manifest.version, INDEX_VERSION);
  assert.equal(manifest.hash, fixtureHash);
  assert.equal(manifest.sourceSize, fixtureBytes.length);
  assert.equal('inline' in manifest.index, false, 'large inline tabs live in a streamed sidecar');
  assert.match(manifest.payload.file, /^payload-[a-z0-9-]+\.bin$/i);
  assert.match(manifest.inline.file, /^inline-[a-z0-9-]+\.jsonl\.gz$/i);
  assert.deepEqual(cache.files.map((file) => file.name).sort(),
    ['index.json', manifest.inline.file, manifest.payload.file].sort());
  assert.equal(cache.files.find((file) => file.name === manifest.payload.file).size, manifest.payload.bytes);
  assert.equal(cache.files.find((file) => file.name === manifest.inline.file).size, manifest.inline.bytes);
  assert.deepEqual(cache.payloadHead, [0x1f, 0x8b], 'the table payload is a gzip stream');

  // Remove the IndexedDB fallback so only the project-folder copy can hit.
  await clearNwdSessionIndexIdb(page);
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForFunction(() => window.nwOpenResults.some((result) => result.indexCache === 'folder'));
  const cachedOpen = await page.evaluate(() => window.nwOpenResults.find((result) => result.indexCache === 'folder'));
  assert.ok(cachedOpen.stages.includes('Сохранённый индекс Navisworks загружен.'));
  assert.equal(cachedOpen.stages.includes('Записи геометрии (счётчики)…'), false, 'cached open skips geometry index parsing');
  assert.equal(cachedOpen.stages.includes('Иерархия (компактный индекс)…'), false, 'cached open skips hierarchy parsing');
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).click({ timeout: 5000 });
  await page.locator('#tag-card').getByRole('heading', { name: 'TestPlant', exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('portal-nwd-session-index');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = await new Promise((resolve, reject) => {
      const request = db.transaction('indexes', 'readonly').objectStore('indexes').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return count;
  }), 0, 'a folder cache hit does not need to write or read the IndexedDB fallback');

  // Damage the gzip payload but keep its size: the reader must drop the entry,
  // rebuild from the verified NWD bytes and store a fresh folder copy.
  await page.evaluate(async ({ folderName, hash }) => {
    const root = await navigator.storage.getDirectory();
    const project = await root.getDirectoryHandle(folderName);
    const dir = await (await (await project.getDirectoryHandle('cache')).getDirectoryHandle('nwd')).getDirectoryHandle(hash);
    const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
    const handle = await dir.getFileHandle(manifest.payload.file);
    const size = (await handle.getFile()).size;
    const writable = await handle.createWritable();
    await writable.write(new Uint8Array(size));
    await writable.close();
  }, { folderName, hash: fixtureHash });
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForFunction(() => window.nwOpenResults.some((result) => result.indexCache === 'rebuilt'), null, { timeout: 30000 });
  const rebuiltOpen = await page.evaluate(() => window.nwOpenResults.find((result) => result.indexCache === 'rebuilt'));
  assert.ok(rebuiltOpen.stages.includes('Записи геометрии (счётчики)…'), 'a corrupt folder payload forces a fresh parse');
  assert.equal(rebuiltOpen.stages.includes('Сохранённый индекс Navisworks загружен.'), false);
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  const repaired = await waitForNwdFolderCache(page, folderName, fixtureHash,
    (value) => value.manifest && value.payloadHead?.[0] === 0x1f && value.payloadHead?.[1] === 0x8b);
  assert.equal(repaired.manifest.hash, fixtureHash);
  assert.deepEqual(repaired.payloadHead, [0x1f, 0x8b], 'the rebuilt cache is a fresh gzip payload');
});

test('Portable OPFS project persists the NWD session index under cache/nwd', { timeout: 150000 }, async (t) => {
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
  await installNwdOpenProbe(page);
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
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: fixtureBytes });
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  await page.waitForFunction(() => window.nwOpenResults.some((result) => result.indexCache === 'rebuilt'));
  const cache = await waitForNwdFolderCache(page, 'tectum-3d-project', fixtureHash);
  assert.equal(cache.manifest.hash, fixtureHash);
  assert.equal(cache.manifest.sourceSize, fixtureBytes.length);
  assert.deepEqual(cache.payloadHead, [0x1f, 0x8b]);

  await clearNwdSessionIndexIdb(page);
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.waitForSelector('#portable-open-opfs');
  await page.locator('#portable-open-opfs').click();
  await page.waitForFunction(() => window.nwOpenResults.some((result) => result.indexCache === 'folder'));
  const cachedOpen = await page.evaluate(() => window.nwOpenResults.find((result) => result.indexCache === 'folder'));
  assert.ok(cachedOpen.stages.includes('Сохранённый индекс Navisworks загружен.'));
  await waitForOpfsCatalog(page);
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
});
