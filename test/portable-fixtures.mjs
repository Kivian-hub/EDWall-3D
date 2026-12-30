import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const portableHtml = process.env.IFC_PORTABLE_HTML || join(root, 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
const demoIfc = join(root, 'data', 'plant-room.ifc');
const demoXlsx = join(root, 'test', 'fixtures', 'registry.xlsx');

// Serves the portable HTML from a loopback origin so OPFS is available
// (file:// pages cannot use navigator.storage.getDirectory in Chromium).
async function servePortableHtml(t) {
  const html = readFileSync(portableHtml);
  const server = createServer((req, res) => {
    if (req.url === '/EDWall-3D.html' || req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + server.address().port + '/EDWall-3D.html';
}

// Selecting OPFS precedes loading the SQLite catalog and its external blobs.
async function waitForOpfsCatalog(page) {
  await page.waitForFunction(() => {
    const runtime = window.__TECTUM_RUNTIME__;
    return runtime.store.getState().mode === 'opfs' && runtime.isReady;
  });
}

async function waitForPageValue(page, fn, timeout = 20000, arg = undefined) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = arg === undefined ? await page.evaluate(fn) : await page.evaluate(fn, arg);
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the page: ' + fn.toString().slice(0, 100));
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

// Assert after the label has actually rendered. A reload can leave the
// element in the DOM with an empty innerText for a moment, so an immediate
// equality check races the UI update.
async function expectShownCount(page, expected, message) {
  await page.waitForFunction((text) =>
    (document.querySelector('#shown-count')?.innerText || '').trim() === text,
  expected, { timeout: 30000 });
  assert.equal((await page.locator('#shown-count').innerText()).trim(), expected, message);
}

async function installNwdOpenProbe(page) {
  await page.addInitScript(() => {
    window.nwdStages = [];
    window.nwOpenResults = [];
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      const message = args[0] || {};
      if (message.type === 'nwOpen') {
        const stages = [];
        window.nwdStages.push(stages);
        const onProgress = ({ data }) => {
          if (data.id !== message.id) return;
          if (data.progress) stages.push(data.progress.message);
          else {
            window.nwOpenResults.push(data.ok === true ? { ...data.result, stages } : { error: data.error, stages });
            this.removeEventListener('message', onProgress);
          }
        };
        this.addEventListener('message', onProgress);
      }
      return postMessage.apply(this, args);
    };
  });
}

async function readNwdFolderCache(page, folderName, hash) {
  return await page.evaluate(async ({ folderName, hash }) => {
    const root = await navigator.storage.getDirectory();
    const project = await root.getDirectoryHandle(folderName);
    try {
      const nwd = await (await project.getDirectoryHandle('cache')).getDirectoryHandle('nwd');
      const dir = await nwd.getDirectoryHandle(hash);
      const files = [];
      for await (const [name, handle] of dir.entries()) files.push({ name, size: (await handle.getFile()).size });
      const manifest = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text());
      const payload = await (await dir.getFileHandle(manifest.payload.file)).getFile();
      const payloadHead = [...new Uint8Array(await payload.slice(0, 2).arrayBuffer())];
      return { files, manifest, payloadHead };
    } catch (error) {
      return { error: error?.name || String(error) };
    }
  }, { folderName, hash });
}

async function waitForNwdFolderCache(page, folderName, hash, ready = (value) => Boolean(value.manifest), timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await readNwdFolderCache(page, folderName, hash);
    if (ready(value)) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for the folder NWD index cache: ' + JSON.stringify(value).slice(0, 300));
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function clearNwdSessionIndexIdb(page) {
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('portal-nwd-session-index');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (db.objectStoreNames.contains('indexes')) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('indexes', 'readwrite');
        tx.objectStore('indexes').clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    }
    db.close();
  });
}

export {
  root, portableHtml, demoIfc, demoXlsx, servePortableHtml, waitForOpfsCatalog,
  waitForPageValue, expectShownCount, installNwdOpenProbe, readNwdFolderCache,
  waitForNwdFolderCache, clearNwdSessionIndexIdb
};
