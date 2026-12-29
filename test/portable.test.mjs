import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import readXlsxFile from 'read-excel-file/node';
import { buildWorkbookBytes } from '../core/excel/excel-export.mjs';
import { ifcGrid } from './scene-load-fixture.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';
import { nwdObjectHeaders, nwdPropertyHeaders } from '../core/excel/excel-nwd-workbook.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { DatabaseSync } from 'node:sqlite';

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


test('Portable restores local decisions and checked file receipts from the project ZIP without network access', { timeout: 90000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, locale: 'en-US', viewport: { width: 390, height: 820 } });
  const external = [];
  page.on('request', request => { if (/^https?:/i.test(request.url())) external.push(request.url()); });
  await page.goto(pathToFileURL(portableHtml).href + '?lang=en');
  await page.click('.portable-name summary');
  await page.fill('#portable-project-name', 'PS-01');
  await page.getByRole('button', { name: /New empty project/ }).click();
  await page.locator('#portable-project-dialog').waitFor({ state: 'hidden' });
  await page.click('#portable-project-btn');
  await page.click('#portable-history-open');
  const history = page.locator('#portable-history');
  await history.getByText('New proposal', { exact: true }).click();
  await history.locator('[name=author]').fill('Alex');
  await history.locator('[name=topic]').fill('Check tag');
  await history.getByRole('button', { name: 'Record proposal' }).click();
  await history.getByText('Record a decision').click();
  await history.locator('[name=reviewer]').fill('Анна');
  await history.locator('[name=reason]').fill('Совпадает');
  await history.getByRole('button', { name: 'Accept proposal' }).click();
  await history.getByText('Review a training package', { exact: true }).click();
  const fixture = join(root, 'test/fixtures/au8-wire/AU8-E11-01');
  const manifest = readFileSync(join(fixture, 'manifest.json'));
  const files = Object.fromEntries(JSON.parse(manifest).files.map(({ path }) =>
    [path, readFileSync(join(fixture, 'files', path)).toString('base64')]));
  const packet = { kind: 'E11', manifest: manifest.toString('base64'), files };
  await history.locator('[type=file]').setInputFiles({
    name: 'transfer.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(packet))
  });
  await history.getByRole('button', { name: 'Record package' }).click();
  await history.getByText(/AU8-E11-01/).waitFor();
  assert.equal(await history.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), true);
  await history.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#portable-project-dialog [data-i18n="common.close"]').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#portable-backup-quick')]);
  const archive = await download.path();
  // Restore into a separate browser context with no recovery snapshot.
  const fresh = await browser.newPage({ offline: true, locale: 'ru-RU' });
  fresh.on('request', request => { if (/^https?:/i.test(request.url())) external.push(request.url()); });
  await fresh.goto(pathToFileURL(portableHtml).href + '?lang=ru');
  await fresh.locator('#portable-project-dialog[open]').waitFor();
  await fresh.setInputFiles('#portable-open-file', {
    name: 'copy.edwall.zip', mimeType: 'application/zip', buffer: readFileSync(archive)
  });
  await fresh.locator('#portable-project-dialog').waitFor({ state: 'hidden' });
  await fresh.click('#portable-project-btn');
  await fresh.click('#portable-history-open');
  const restored = fresh.locator('#portable-history');
  await restored.getByText('История проекта', { exact: true }).waitFor();
  assert.equal(await restored.locator('section').count(), 2);
  const text = await restored.innerText();
  for (const value of ['PS-01', 'Check tag', 'Анна', 'Совпадает', 'AU8-E11-01']) assert.ok(text.includes(value), value);
  const [file] = await Promise.all([fresh.waitForEvent('download'), restored.getByText('Сохранить комплект в JSON').click()]);
  assert.deepEqual(JSON.parse(readFileSync(await file.path())), packet);
  assert.deepEqual(external, []);
});

test('Portable search badges remain readable before and after exact selection in EN and RU', { timeout: 60000 }, async (t) => {
  const browser = await chromium.launch({
    channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge',
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, locale: 'en-US', viewport: { width: 1366, height: 844 } });
  const requests = [];
  page.on('request', request => {
    if (/^https?:/i.test(request.url())) requests.push(request.url());
  });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await page.getByText('Model loaded', { exact: true }).waitFor();
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').fill('V3_NE_HI');
  const row = page.locator('.tag-row').filter({ has: page.getByRole('button', { name: 'V3_NE_HI', exact: true }) });
  const assertReadable = async () => {
    const badge = row.locator('.project-search-badge');
    const reason = row.locator('.match-reason');
    await badge.waitFor();
    await reason.waitFor();
    const layout = await row.evaluate(element => {
      function bounds(selector) {
        const range = document.createRange();
        range.selectNodeContents(element.querySelector(selector));
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, top, bottom };
      }
      const badge = bounds('.project-search-badge');
      const reason = bounds('.match-reason');
      const { left, right } = element.getBoundingClientRect();
      return {
        contained: [badge, reason].every(text => text.left >= left && text.right <= right + 1),
        overlap: Math.min(badge.right, reason.right) > Math.max(badge.left, reason.left)
          && Math.min(badge.bottom, reason.bottom) > Math.max(badge.top, reason.top),
      };
    });
    assert.deepEqual(layout, { contained: true, overlap: false });
  };
  await assertReadable();
  await row.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.activeTag === 'V3_NE_HI'
    && window.__TECTUM_SCENE_DIAGNOSTICS__?.picked === 1);
  await assertReadable();
  await page.locator('#header-utilities .language-switch').click();
  await page.locator('html[lang="ru"]').waitFor({ state: 'attached' });
  assert.equal(await row.locator('.project-search-badge').innerText(), 'С 3D');
  assert.equal(await row.locator('.match-reason').innerText(), 'Тег · точный код');
  await assertReadable();
  await page.setViewportSize({ width: 390, height: 844 });
  // The resize listener collapses the drawer after switching to compact layout.
  await page.waitForFunction(() => window.innerWidth === 390 && !document.querySelector('.workspace.expanded-rail'));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  if (!await row.isVisible()) await page.locator('#catalog-toggle-search').click();
  await assertReadable();
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.locator('#header-utilities .language-switch').click();
  assert.equal(await row.locator('.project-search-badge').innerText(), 'With 3D');
  assert.equal(await row.locator('.match-reason').innerText(), 'Tag · exact code');
  await assertReadable();
  assert.equal(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.activeTag), 'V3_NE_HI');
  assert.deepEqual(requests, []);
});

test('Portable deletes archived workbook sheets and saves the deletion in the browser snapshot', { timeout: 90000 }, async (t) => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(7000);
  const externalRequests = [];
  page.on('request', request => {
    if (/^https?:/i.test(request.url())) externalRequests.push(request.url());
  });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.locator('#catalog-toggle-data').click();
  const data = page.getByRole('region', { name: 'Таблицы и данные', exact: true });
  await data.getByRole('button', { name: 'Импорт Excel', exact: true }).click();
  const importer = page.getByRole('dialog', { name: 'Импорт реестра из Excel' });
  await importer.getByLabel('Файл Excel').setInputFiles(demoXlsx);
  await importer.getByLabel('Лист', { exact: true }).selectOption({ label: 'Реестр' });
  await importer.getByLabel('Строка заголовков').fill('2');
  await importer.getByLabel('Столбец с тегом').selectOption('1');
  await importer.getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
  await page.locator('#submit-set').click();
  await importer.waitFor({ state: 'hidden' });
  await data.getByRole('link', { name: 'Скачать registry.xlsx', exact: true }).waitFor();
  const saved = page.locator('#portable-save-status[data-state=saved]');
  await saved.waitFor();
  await data.getByRole('button', { name: 'Удалить файл registry.xlsx', exact: true }).click();
  await page.getByRole('dialog', { name: 'Удалить файл?' }).getByRole('button', { name: 'Удалить', exact: true }).click();
  await data.getByText('Загруженных файлов нет.', { exact: true }).waitFor();
  await saved.waitFor();
  await page.reload();
  await page.getByRole('button', { name: /Восстановить последний снимок/i }).click();
  if (!await data.isVisible()) await page.locator('#catalog-toggle-data').click();
  await data.getByText('Загруженных файлов нет.', { exact: true }).waitFor();
  assert.equal(await data.getByRole('link', { name: 'Скачать registry.xlsx', exact: true }).count(), 0);
  assert.deepEqual(externalRequests, []);
});

test('portable shows conflicting field sources and opens the exact original row', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portal-value-sources-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'project.sqlite');
  const catalog = createCatalog(openNodeDatabase(database));
  const common = { sheet: 'Участок', tagColumn: 0, headerRow: 4, headers: ['Тег','Статус','Модуль'], mapping: { 2: 'module' } };
  catalog.importExcel({ ...common, name: 'Поставка', source: 'supply.xlsx', rows: [['P-01','Готов','N']] });
  catalog.importExcel({ ...common, name: 'Монтаж', source: 'site.xlsx', rows: [['P-01','Задержан','S']] });
  catalog.close();
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1440,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.goto(pathToFileURL(portableHtml).href);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),
    page.getByRole('button', {name:/Открыть файл project\.sqlite/}).click()]);
  await chooser.setFiles(database);
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-library details').filter({hasText:'site.xlsx'}).getByRole('button', {name:'Участок'}).click();
  await page.locator('#excel-sheet-table tbody').getByRole('button', {name:/P-01/}).click();
  await page.locator('#tag-card summary').filter({hasText:'Источники значений'}).click({timeout:4500});
  const status = page.locator('#tag-card .value-origin-field').filter({has: page.getByRole('heading',{name:'Статус',exact:true})});
  await status.getByText('Разные значения', { exact:true }).waitFor();
  await status.getByRole('button',{name:/Выбрать.*supply.xlsx/}).click({timeout:4000});
  await page.locator('#tag-card summary').filter({hasText:'Источники значений'}).click();
  await status.getByText(/В карточке: Готов/).waitFor({timeout:4000});
  await status.getByRole('button',{name:/^supply\.xlsx.*B5/}).click();
  await page.waitForFunction(() => document.querySelector('#excel-table-choice').selectedOptions[0].textContent.includes('supply.xlsx'));
  assert.equal(await page.locator('#excel-sheet-table tbody tr[aria-current=true]').getAttribute('data-row'),'5');
  assert.match(await page.locator('#excel-sheet-table tbody tr[aria-current=true]').textContent(), /Готов/);
});

test('portable follows a verified NWD property and restores its filtered page and row', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portal-nwd-sheet-nav-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'project.sqlite');
  const catalog = createCatalog(openNodeDatabase(database));
  const prefix = ['mem/plant.nwd', 2, 'V-101'];
  const property = [...prefix, 'PDMS', 'Масса, кг', 0, null];
  catalog.importExcel({ kind: 'nwd-export', name: 'Export', source: 'plant.xlsx', sheets: [
    { sheet: 'Объекты NWD', headers: nwdObjectHeaders, headerRow: 1,
      rows: [[...prefix, 'TestElement', 'TestPlant › V-101', '0H4H4H8Y8pCqH4LLLLLLLL', null],
        ['mem/plant.nwd', 1, 'TestPlant', 'TestGroup', 'TestPlant', null, null]] },
    { sheet: 'Свойства NWD', headers: nwdPropertyHeaders, headerRow: 1,
      rows: [...Array(80).fill(property), [...prefix, 'PDMS', 'Материал', 'Устарело', null]] }
  ] });
  catalog.close();
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1440, height: 950 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.goto(pathToFileURL(portableHtml).href);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),
    page.getByRole('button', { name: /Открыть файл project\.sqlite/ }).click()]);
  await chooser.setFiles(database);
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    window.modelReads = 0;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message.type === 'nwOpen' && ++window.modelReads === 1) {
        window.releaseModelRead = () => send.call(this, message, ...rest);
        return;
      }
      return send.call(this, message, ...rest);
    };
  });
  await page.setInputFiles('#ifc-upload-input', { name: 'plant.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties() });
  await page.waitForFunction(() => typeof window.releaseModelRead === 'function');
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-library').getByRole('button', { name: 'Свойства NWD', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#excel-sheet-table tbody tr').first().waitFor();
  // The rows can already be visible before the resize event switches to the phone layout.
  await page.waitForFunction(() => document.documentElement.classList.contains('compact-ui'));
  const tableArea = await page.locator('#excel-table-viewport').evaluate(el => ({
    height: el.clientHeight, header: el.querySelector('thead').offsetHeight
  }));
  assert.ok(tableArea.height >= 844 * .55, 'Строки занимают большую часть экрана телефона');
  assert.ok((await page.locator('#excel-table-viewport').boundingBox()).width > 350);
  const filter = page.locator('#excel-table-filter');
  await filter.fill('Масса');
  await page.locator('#excel-table-range').getByText('1–75 из 80').waitFor();
  await page.locator('#excel-table-next').click();
  const row = page.locator('tr[data-row="79"]');
  const link = row.getByRole('button', { name: 'Показать на модели V-101 · узел 2' });
  await link.click({timeout: 5000});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => window.releaseModelRead());
  await page.getByText('Подсвечено 1 из 1', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.modelReads), 1, 'Ранний выбор ждёт уже загружаемый слой');
  assert.match(await page.locator('#scene-selected-object').innerText(), /V-101/);
  await page.getByRole('button', { name: 'Показать окружение', exact: true }).click();
  await page.getByRole('button', { name: 'Только объект', exact: true }).click();
  assert.ok((await page.locator('#viewer').boundingBox()).width > 360);
  await page.getByRole('button', { name: 'Вернуться к строке 79' }).click();
  await page.locator('#excel-table-range').getByText('76–80 из 80').waitFor();
  assert.equal(await filter.inputValue(), 'Масса');
  assert.equal(await row.getAttribute('aria-current'), 'true');
  assert.ok(await link.evaluate(el => el === document.activeElement));
  await filter.fill('Устарело');
  await page.locator('#excel-table-range').getByText('1–1 из 1').waitFor();
  await page.locator('#excel-sheet-table tbody button').click();
  await page.locator('#excel-tables-message').getByText(/не совпадает/).waitFor();
  assert.equal(await page.locator('#excel-return-row').isVisible(), false);
  const option = page.locator('#excel-table-choice option').filter({ hasText: 'Объекты NWD' });
  await page.locator('#excel-table-choice').selectOption(await option.getAttribute('value'));
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message.type === 'nwSelection' && message.payload.id === 1 && message.payload.includePath && !window.releaseNodePick) {
        window.releaseNodePick = () => new Promise(resolve => {
          const done = event => {
            if (event.data.id !== message.id) return;
            this.removeEventListener('message', done);
            resolve();
          };
          this.addEventListener('message', done);
          send.call(this, message, ...rest);
        });
        return;
      }
      return send.call(this, message, ...rest);
    };
  });
  await page.locator('tr[data-row="3"] .sheet-nwd-object').click();
  await page.waitForFunction(() => typeof window.releaseNodePick === 'function');
  await filter.fill('nonexistent');
  await page.locator('#excel-tables-message').getByText('Совпадений в листе нет.').waitFor();
  await page.evaluate(() => window.releaseNodePick());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(!(await page.locator('#tag-card h2, #tag-card h3, #tag-card h4').allTextContents()).includes('TestPlant'),
    'После смены фильтра отложенный выбор не открывает старый объект');
});

test('portable single-file HTML runs on file:// with zero network requests, Excel import, IFC 3D, and persistence', async () => {
  assert.ok(existsSync(portableHtml), 'Run npm run build:portable first');

  const channel = process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge';
  const browser = await chromium.launch({ channel });
  const context = await browser.newContext({ locale: 'ru-RU' });
  await context.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const page = await context.newPage();

  const pageErrors = [];
  const externalRequests = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:\/\//i.test(u)) externalRequests.push(u);
  });

  try {
    const fileUrl = pathToFileURL(portableHtml).href;
    await page.goto(fileUrl);

    // 1. Start screen appears and lets user open an empty project
    await page.waitForSelector('#portable-project-dialog[open]', { timeout: 10000 });
    await page.getByRole('dialog').getByRole('button', { name: 'Во весь экран' }).click();
    await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => document.getElementById('excel-open')?.disabled === false, null, { timeout: 15000 });
    await page.getByRole('button', { name: 'Выйти из полного экрана' }).click();
    await page.waitForFunction(() => !document.fullscreenElement);

    // 2. Load IFC file FIRST into 3D viewer via unified inline IIFE web-ifc worker on file://
    await page.setInputFiles('#ifc-upload-input', {name:'exact.ifc',mimeType:'application/octet-stream',
      buffer:Buffer.from(readFileSync(demoIfc,'utf8').replace('V3_NE_HI valve','V3_NE_HI'))});
    await page.waitForFunction(
      () => document.getElementById('connection')?.textContent?.includes('Модель загружена'),
      null,
      { timeout: 30000 }
    );
    await page.getByRole('dialog', { name: 'Импорт элементов IFC' }).getByRole('button', { name: 'Позже' }).click({ timeout: 3000 });

    // Only the exact name can be linked without review.
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Таблица', exact: true }).click();
    await page.click('#excel-open');
    const excelDialog = page.getByRole('dialog', { name: 'Импорт реестра из Excel', exact: true });
    await excelDialog.waitFor({ state: 'visible' });
    await excelDialog.getByLabel('Файл Excel', { exact: true }).setInputFiles(demoXlsx);
    await excelDialog.getByLabel('Лист', { exact: true }).selectOption({ label: 'Реестр' });
    await excelDialog.getByLabel('Строка заголовков', { exact: true }).fill('2');
    await excelDialog.getByLabel('Столбец с тегом', { exact: true }).selectOption('1');
    await page.locator('.excel-mapping > summary').click();
    await excelDialog.getByLabel('Поле для Наименование (F)', { exact: true }).selectOption('displayName');
    await excelDialog.getByLabel('Название источника', { exact: true }).fill('Portable реестр');
    assert.doesNotMatch(await excelDialog.locator('#excel-summary').innerText(),/без геометрии —/);
    assert.equal(await excelDialog.locator('#excel-link-preview details').count(),3);
    await excelDialog.locator('#excel-link-preview summary').first().click();
    await excelDialog.locator('#excel-link-preview details').first().getByText(/V3_NE_HI/).waitFor({timeout:4000});
    await excelDialog.getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
    await page.locator('#submit-set').click();
    await page.waitForFunction(() => !document.getElementById('excel-dialog')?.open, null, { timeout: 15000 });

    // Wait for automatic linking to complete and verify V3_NE_HI is linked to 3D automatically!
    await page.waitForFunction(
      () => window.__TECTUM_RUNTIME__?.getCatalog()?.tag('V3_NE_HI')?.geometryIds?.length > 0,
      null,
      { timeout: 10000 }
    );

    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Модель', exact: true }).click();
    // Click V3_NE_HI in tree -> verify card shows Excel attribute AND 3D highlights 1 of 1!
    const hierarchy = page.locator('#tag-tree');
    await hierarchy.getByRole('button', { name: 'Раскрыть EDWall-3D Lab', exact: true }).click();
    await hierarchy.getByRole('button', { name: 'Раскрыть Plant level', exact: true }).click();
    await hierarchy.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
    await page.getByRole('heading', { name: 'V3_NE_HI', exact: true }).waitFor();
    await page.getByText('Подсвечено 1 из 1').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('#selection-panel').getByText('Массово изменить').count(), 0);
    await page.locator('#object-actions > summary').click();
    await page.locator('#scene-quick-hide').click();
    await page.getByText('Подсвечено 0 из 1', {exact: true}).waitFor();
    await page.locator('#scene-tools-menu > summary').click();
    await page.locator('#show-hidden').click();
    await page.getByText('Подсвечено 1 из 1', {exact: true}).waitFor();
    await page.keyboard.press('Escape');

    const tagCountAfterImport = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tags().length);
    assert.ok(tagCountAfterImport > 0, 'Excel import should populate tags in sql.js');

    // 4. Open Tag-to-IFC Linking Wizard and verify IFC elements metadata were extracted
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Файлы моделей', exact: true }).click();
    await page.click('#link-wizard-open');
    await page.waitForSelector('#link-wizard-dialog[open]', { timeout: 10000 });
    const lwText = await page.$eval('#link-wizard-dialog', (el) => el.textContent);
    assert.ok(lwText.includes('элементов с метаданными'), 'Link wizard should scan IFC metadata');
    await page.locator('#link-wizard-dialog').getByRole('button', { name: 'Закрыть' }).click();

    // 5. Open Data Quality Dashboard and verify KPIs
    await page.click('#quality-open');
    await page.waitForSelector('#quality-dialog[open]', { timeout: 10000 });
    const qText = await page.$eval('#quality-dialog', (el) => el.textContent);
    assert.ok(qText.includes('Всего тегов'), 'Quality dashboard should show KPIs');
    await page.locator('#quality-dialog').getByRole('button', { name: 'Закрыть' }).click();

    // 6. Verify persistence across page reload (via IndexedDB snapshot)
    await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
    await page.reload();
    await page.waitForSelector('#portable-project-dialog[open]', { timeout: 10000 });
    await page.getByRole('button', { name: /Восстановить последний снимок/i }).click();
    await page.waitForFunction(() => document.getElementById('excel-open')?.disabled === false, null, { timeout: 15000 });

    const tagCountAfterReload = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tags().length);
    assert.equal(tagCountAfterReload, tagCountAfterImport, 'Tags should persist across reload');

    assert.deepEqual(externalRequests, [], 'Portable mode must make ZERO HTTP/HTTPS network requests');
    assert.deepEqual(pageErrors, [], 'Portable mode should have zero page errors');
  } finally {
    await browser.close();
  }
});

test('portable IFC import offers a property-set field and saves selected properties in SQLite', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.evaluate(() => {
      window.ifcProgress = [];
      const progress = document.getElementById('scene-progress-wrap');
      const fill = document.getElementById('scene-progress-fill');
      new MutationObserver(() => {
        if (!progress.hidden) window.ifcProgress.push(fill.style.width);
      }).observe(progress, { attributes: true, subtree: true });
    });
    const aveVa = readFileSync(demoIfc, 'utf8').replace(/ENDSEC;\s*END-ISO-10303-21;/, `
#99001=IFCPROPERTYSINGLEVALUE('Name',$,IFCLABEL('812-V-001'),$);
#99002=IFCPROPERTYSINGLEVALUE('Tag',$,IFCLABEL('=134237778/313'),$);
#99003=IFCPROPERTYSET('1000000000000000099003',$,'AVEVA_EntityParameters',$,(#99001,#99002));
#99004=IFCRELDEFINESBYPROPERTIES('1000000000000000099004',$,$,$,(#4102),#99003);
#99005=IFCDISCRETEACCESSORY('1000000000000000099005',$,'812-V-001-Parent',$,$,$,$,$,.NOTDEFINED.);
#99006=IFCRELAGGREGATES('1000000000000000099006',$,$,$,#99005,(#4102));
$&`);
    await page.setInputFiles('#ifc-upload-input', { name: 'demo-aveva.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(aveVa) });
    const dialog = page.getByRole('dialog', { name: 'Импорт элементов IFC' });
    const field = dialog.getByLabel('Источник имени элемента');
    const option = field.locator('option').filter({ hasText: 'AVEVA_EntityParameters.Name' });
    await option.waitFor({ state: 'attached', timeout: 3000 });
    await field.selectOption(await option.getAttribute('value'));
    await dialog.getByRole('checkbox', { name: 'Name', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'AVEVA_EntityParameters.Tag', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'Parent.Name', exact: true }).check();
    await dialog.getByRole('button', { name: 'Импортировать элементы' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok((await page.evaluate(() => window.ifcProgress)).some((pct) => parseFloat(pct) > 0 && parseFloat(pct) < 100));
    const tag = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tag('812-V-001'));
    assert.deepEqual(tag?.geometryIds, ['2Demo00000000000000003']);
    assert.equal(tag?.attributes.IFC.Name, 'V3_NE_HI valve');
    assert.equal(tag?.attributes.IFC['AVEVA_EntityParameters.Tag'], '=134237778/313');
    assert.equal(tag?.attributes.IFC['Parent.Name'], '812-V-001-Parent');
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    await page.locator('#search').fill('812-V-001');
    await page.getByRole('button', { name: '812-V-001', exact: true }).click();
    await page.getByText('Подсвечено 1 из 1').waitFor();
  } finally {
    await browser.close();
  }
});

test('portable viewer batches thousands of IFC parts on an orbit frame', async () => {
  const input = readFileSync(demoIfc, 'utf8');
  const valve = input.match(/^#4102=IFCVALVE\('([^']+)'[^\r\n]+/m);
  const copies = Array.from({ length: 2400 }, (_, i) => valve[0]
    .replace('#4102=', `#${20000 + i}=`)
    .replace(valve[1], `1${String(i).padStart(21, '0')}`));
  const buffer = Buffer.from(input.replace(/ENDSEC;\s*END-ISO-10303-21;/, `${copies.join('\n')}\n$&`));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.addInitScript(() => {
      window.ifcDraws = 0;
      const gl = WebGL2RenderingContext.prototype;
      for (const method of ['drawElements', 'drawArrays', 'drawElementsInstanced']) {
        const original = gl[method];
        gl[method] = function (...args) {
          window.ifcDraws++;
          return original.apply(this, args);
        };
      }
    });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'many-parts.ifc', mimeType: 'application/octet-stream', buffer });
    await page.waitForFunction(() => document.getElementById('connection').textContent.includes('Модель загружена'));
    const postpone = page.getByRole('dialog', { name: 'Импорт элементов IFC' }).getByRole('button', { name: 'Позже' });
    if (await postpone.isVisible()) await postpone.click();
    const visible = Number((await page.locator('#shown-count').textContent()).match(/\d+/)?.[0]);
    assert.ok(visible >= 2400, `Expected thousands of visible elements, got ${visible}`);
    const draws = await page.locator('#viewer canvas').evaluate(async (canvas) => {
      const nextFrame = () => new Promise(requestAnimationFrame);
      await nextFrame();
      await nextFrame();
      window.ifcDraws = 0;
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
      await nextFrame();
      await nextFrame();
      return window.ifcDraws;
    });
    assert.ok(draws > 0 && draws < 300, `Expected batched orbit frame, got ${draws} WebGL draw calls`);
    console.log(`Orbit frame with ${visible} visible IFC elements: ${draws} WebGL draw calls`);
  } finally {
    await browser.close();
  }
});

test('portable mode offers IFC attribute import for every uploaded and enabled layer and supports layer switching', async () => {
  const makeLayerIfc = ({ guid, name, x, y, z }) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('${name}.ifc','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#1=IFCPROJECT('0000000000000000000001',#2,'P',$,$,$,$,(#10),#7);
#2=IFCOWNERHISTORY(#3,#6,$,.NOCHANGE.,$,$,$,0);
#3=IFCPERSONANDORGANIZATION(#4,#5,$);
#4=IFCPERSON($,'U',$,$,$,$,$,$);
#5=IFCORGANIZATION($,'O',$,$,$);
#6=IFCAPPLICATION(#5,'1','A','A');
#7=IFCUNITASSIGNMENT((#8,#9));
#8=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#9=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#11,$);
#11=IFCAXIS2PLACEMENT3D(#12,$,$);
#12=IFCCARTESIANPOINT((0.,0.,0.));
#19=IFCCARTESIANPOINT((${x},${y},${z}));
#20=IFCAXIS2PLACEMENT3D(#19,$,$);
#21=IFCLOCALPLACEMENT($,#20);
#22=IFCSITE('0000000000000000000002',#2,'S',$,$,#21,$,$,.ELEMENT.,$,$,$,$,$);
#23=IFCRELAGGREGATES('0000000000000000000003',#2,$,$,#1,(#22));
#30=IFCRECTANGLEPROFILEDEF(.AREA.,$,#31,2.,2.);
#31=IFCAXIS2PLACEMENT2D(#32,$);
#32=IFCCARTESIANPOINT((0.,0.));
#33=IFCDIRECTION((0.,0.,1.));
#34=IFCEXTRUDEDAREASOLID(#30,#11,#33,2.);
#35=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#34));
#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37=IFCFLOWSEGMENT('${guid}',#2,'${name}',$,$,#21,#36,$);
#38=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000004',#2,$,$,(#37),#22);
ENDSEC;
END-ISO-10303-21;`;

  const layerA = Buffer.from(makeLayerIfc({ guid: '200000000000000000000A', name: '1012-ME-001', x: 500000, y: 6000000, z: 10 }));
  const layerB = Buffer.from(makeLayerIfc({ guid: '200000000000000000000B', name: '1012-MP-002', x: 500020, y: 6000010, z: 15 }));

  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);

    // Upload first IFC -> import dialog opens and imports 1012-ME-001
    await page.setInputFiles('#ifc-upload-input', { name: '1012-ME.ifc', mimeType: 'application/octet-stream', buffer: layerA });
    const dialog = page.getByRole('dialog', { name: 'Импорт элементов IFC' });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    await dialog.getByRole('button', { name: 'Импортировать элементы' }).click();
    await dialog.waitFor({ state: 'hidden' });

    // Upload second IFC -> import dialog MUST open again for 1012-MP, with layer selector visible and preselected to 1012-MP
    await page.setInputFiles('#ifc-upload-input', { name: '1012-MP.ifc', mimeType: 'application/octet-stream', buffer: layerB });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    const layerSelect = dialog.getByLabel('Слой IFC');
    await layerSelect.waitFor({ state: 'visible' });
    const selectedLabel = await layerSelect.evaluate((el) => el.options[el.selectedIndex]?.textContent || '');
    assert.ok(selectedLabel.includes('1012-MP'), `Expected layer selector to preselect 1012-MP, got "${selectedLabel}"`);
    await dialog.getByRole('button', { name: 'Импортировать элементы' }).click();
    await dialog.waitFor({ state: 'hidden' });

    const codes = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tags().map((t) => t.code));
    assert.ok(codes.includes('1012-ME-001'), 'First layer tag should be imported');
    assert.ok(codes.includes('1012-MP-002'), 'Second layer tag should be imported');
  } finally {
    await browser.close();
  }
});

test('Portable displays a wall-only RVM layer on first load', async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  offline: true });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const buffer = Buffer.from([
    'HEAD','1 2','PDMS','Walls','2026-12-15','test','MODL','1 1','TEST','WALLS',
    'CNTB','1 1','/WALL-01','0 0 0','1','PRIM','1 1','2',
    '1 0 0 0','0 1 0 0','0 0 1 0','-1 -1 -1','1 1 1','2 2 2',
    'CNTE','1 1','END:','1 1'
  ].join('\n'));
  await page.setInputFiles('#ifc-upload-input', { name: 'walls.rvm', mimeType: 'application/octet-stream', buffer });
  await page.waitForFunction(() => document.querySelector('#connection').textContent.includes('Модель загружена'));
  assert.match(await page.locator('#shown-count').textContent(), /В кадре 1 объект/);
});

test('portable mode loads paired RVM + ATT files in Web Worker and imports ATT attributes into SQLite', async () => {
  const rvmText = readFileSync(new URL('../examples/unit-02.rvm', import.meta.url));
  const attText = readFileSync(new URL('../examples/unit-02.att', import.meta.url));

  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);

    await page.click('#catalog-toggle-model');
    const panel=page.locator('#catalog-pane-model');
    assert.equal(await panel.locator('#audit-open').isVisible(),false);
    assert.equal(await panel.locator('#nwd-revisions-open').isVisible(),false);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),panel.getByRole('button',{name:'Загрузить RVM',exact:true}).click()]);
    await picker.setFiles([
      { name: 'unit-02.rvm', mimeType: 'application/octet-stream', buffer: rvmText },
      { name: 'unit-02.att', mimeType: 'text/plain', buffer: attText }
    ]);

    const dialog = page.getByRole('dialog', { name: 'Импорт элементов RVM' });
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    await dialog.getByLabel('ATT.SPEC', { exact: true }).check();
    await dialog.getByRole('button', { name: 'Импортировать элементы' }).click();
    await dialog.waitFor({ state: 'hidden' });

    const tag = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tag('V-205'));
    assert.ok(tag, 'RVM tag V-205 should be imported into SQLite');
    assert.equal(tag.ifcClass, 'VALV');
    assert.equal(tag.geometryIds.length, 1);
    assert.match(tag.geometryIds[0], /^RVM_[0-9A-Za-z_$]{18}$/);
    assert.equal(tag.attributes.IFC.Description, 'Задвижка байпаса');
    assert.equal(tag.attributes.IFC['ATT.SPEC'], '/A150');
    if (await page.locator('#catalog-toggle-model').getAttribute('aria-expanded') === 'false') await page.locator('#catalog-toggle-model').click();
    assert.equal(await panel.locator('#audit-open').isVisible(),false);
    assert.equal(await panel.locator('#nwd-revisions-open').isVisible(),false);
    assert.equal(await panel.locator('#link-wizard-open').innerText(),'Связать с RVM');
    await panel.locator('#link-wizard-open').click();
    await page.getByRole('dialog',{name:'Связать реестр с моделью RVM'}).waitFor({timeout:4000});
    await page.locator('#link-wizard-dialog').getByRole('button',{name:'Закрыть'}).click();
    await page.setInputFiles('#ifc-upload-input',demoIfc);
    const mixed=page.getByRole('dialog',{name:'Импорт элементов IFC'});
    await mixed.waitFor({timeout:10000});
    await mixed.getByRole('button',{name:'Позже'}).click();
    if (await page.locator('#catalog-toggle-model').getAttribute('aria-expanded') === 'false') await page.locator('#catalog-toggle-model').click();
    assert.equal(await panel.locator('#audit-open').isVisible(),true);
    assert.equal(await panel.locator('#link-wizard-open').innerText(),'Связать с IFC и RVM');
    await panel.locator('.model-fed-top input').first().uncheck();
    await page.waitForFunction(()=>document.querySelector('#link-wizard-open').textContent!=='Связать с IFC и RVM',null,{timeout:4000});
  } finally {
    await browser.close();
  }
});

test('portable режим открывает NWD/NWC встроенным парсером без .NET и сервера', async () => {
  const nwcBytes = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwc', mimeType: 'application/octet-stream', buffer: nwcBytes });

    // Успех разбора = mesh появился в IndexedDB-кэше (ошибочный разбор ничего не кэширует).
    await page.waitForFunction(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open('3d-portal-mesh-cache-v1');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
      if (!db || !db.objectStoreNames.contains('meshes')) {
        db?.close();
        return false;
      }
      const count = await new Promise((resolve) => {
        const req = db.transaction('meshes', 'readonly').objectStore('meshes').count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(0);
      });
      db.close();
      return count > 0;
    }, null, { timeout: 30000 });

    const models = await page.evaluate(() => window.__TECTUM_RUNTIME__.store.listModelFiles());
    assert.ok(models.some((m) => m.format === 'nwc' && /native-sample/.test(m.name)));
  } finally {
    await browser.close();
  }
});

test('portable режим отклоняет неполный NWD с большой таблицей геометрии без краша вкладки', async () => {
  const { deflateSync } = await import('node:zlib');
  const HEADER = Buffer.from('#LcUStream-V1.1 binary double release C lichunk-008\n', 'latin1');
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); return b; };
  const i64 = (v) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v), 0); return b; };
  const records = 500000;
  const toc = Buffer.alloc(8 + 4 * records);
  toc.writeInt32LE(records, 0);
  toc.writeInt32LE(0, 4);
  for (let k = 0; k < records; k++) toc.writeInt32LE(8, 8 + 4 * k);
  const tocZ = deflateSync(toc);
  const name = Buffer.from('cache\\LcOpNwdGeometry', 'utf8');
  // Секция 0 — потоки модели (TOC), секция 1 — директория DbCache.
  const offset = HEADER.length;
  const dir = Buffer.concat([
    i32(-1), i32(1),
    i32(name.length), name, Buffer.alloc(3),
    i32(1),
    i64(offset), i64(tocZ.length), i32(4), i32(tocZ.length)
  ]);
  const file = Buffer.concat([HEADER, tocZ, HEADER, deflateSync(dir)]);

  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'huge.nwd', mimeType: 'application/octet-stream', buffer: file });
    await page.waitForFunction(
      () => /слишком крупная для EDWall-3D/.test(document.getElementById('portal-toast')?.textContent || ''),
      null,
      { timeout: 30000 }
    );
    const toast = await page.locator('#portal-toast').textContent();
    assert.match(toast, /500\s*000/);
    assert.match(toast, /5 млн треугольников/);
  } finally {
    await browser.close();
  }
});

test('карточка выбранного узла показывает свойства из NWD', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', {
      name: 'properties.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties()
    });
    const tree = page.locator('#tag-tree');
    const card = page.locator('#tag-card');
    await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
    await tree.getByRole('button', { name: 'V-101', exact: true }).click();
    await card.getByRole('heading', { name: 'V-101', exact: true }).waitFor();
    await card.getByText('EQUI', { exact: true }).waitFor({ timeout: 5000 });
    await card.getByText('Сталь', { exact: true }).waitFor();
    await card.getByText('#B2B2B2', { exact: true }).waitFor();
    assert.equal(await card.locator('dt').filter({ hasText: /^Масса, кг$/ }).locator('..').locator('dd').textContent(), '0');
    await card.getByText('Встроенные', { exact: true }).click();
    await card.locator('dd').getByText('V-101', { exact: true }).waitFor();
    assert.equal(await card.getByText('ZONE', { exact: true }).count(), 0);
  } finally {
    await browser.close();
  }
});

test('portable выбирает NWD-объекты в основном дереве и переключает их геометрию', async () => {
  const buffer = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.addInitScript(() => {
      window.releasedBuffers = 0;
      const del = WebGL2RenderingContext.prototype.deleteBuffer;
      WebGL2RenderingContext.prototype.deleteBuffer = function (buffer) {
        window.releasedBuffers++;
        return del.call(this, buffer);
      };
    });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    // NWD/NWC share the same container. The .nwd name selects the tree path.
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
    const tree = page.locator('#tag-tree');
    const branchOn = tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
    await tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true }).waitFor();
    if (await branchOn.isVisible()) await branchOn.click();
    await tree.getByRole('button', { name: 'TestPlant', exact: true }).click({ timeout: 5000 });
    await page.locator('#tag-card').getByRole('heading', { name: 'TestPlant', exact: true }).waitFor();
    await page.getByText('Подсвечено 1 из 1').waitFor();
    await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
    const leaf = tree.getByRole('button', { name: 'V-101', exact: true });
    await leaf.click();
    await page.locator('#tag-card').getByRole('heading', { name: 'V-101', exact: true }).waitFor();
    assert.equal(await leaf.getAttribute('aria-current'), 'true');
    await page.locator('#scene-quick-isolate').click();
    assert.equal(await page.getByRole('button', { name: 'Вернуть остальные' }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Выключить элемент V-101' }).click();
    await page.getByText('В кадре 0 объектов').waitFor();
    await page.getByText('Геометрия выключена').waitFor();
    assert.equal(await leaf.getAttribute('aria-current'), 'true');
    await leaf.click();
    await page.getByText('Геометрия выключена').waitFor();
    const leafEye = tree.getByRole('button', { name: 'Включить элемент V-101', exact: true });
    assert.equal(await leafEye.getAttribute('aria-pressed'), 'false');
    await leafEye.click();
    await page.getByText('Подсвечено 1 из 1').waitFor();
    await page.getByRole('button', { name: 'Выключить ветку TestPlant' }).click();
    await page.getByRole('button', { name: 'Включить ветку TestPlant' }).click();
    await page.getByRole('button', { name: 'Выключить элемент V-101' }).waitFor();
    assert.match(await page.locator('#nwd-tree-meta').textContent(), /^12\s*\//);
    assert.ok(await page.evaluate(() => window.releasedBuffers >= 2));
    await tree.getByRole('button', { name: 'Свернуть TestPlant', exact: true }).click();
    assert.equal(await leaf.isVisible(), false);
    await page.locator('#viewer canvas').click();
    await leaf.waitFor();
    assert.equal(await leaf.getAttribute('aria-current'), 'true');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#mobile-bar button[data-sheet="catalog"]').click();
    await page.getByRole('button', { name: 'Выключить ветку TestPlant' }).click();
    await page.getByRole('button', { name: 'Включить элемент V-101' }).waitFor();
  } finally {
    await browser.close();
  }
});

test('одноимённый тег со старым GUID отображается и выбирается в строке NWD', async () => {
  const buffer = nwdWithProperties();
  const directory = mkdtempSync(join(tmpdir(), 'portal-nwd-tag-'));
  const database = join(directory, 'project.sqlite');
  const db = openNodeDatabase(database);
  const catalog = createCatalog(db);
  catalog.importIfc([
    { code: 'TestPlant', globalIds: ['0000000000000000000001'] },
    { code: 'V-101', globalIds: ['0000000000000000000002'] }
  ]);
  db.prepare('DELETE FROM tag_geometry WHERE tag_code = ?').run('V-101');
  const insert = db.prepare(`INSERT INTO tags (code, ifc_name, ifc_class, category, storey, module, pbs, discipline, attributes_json)
    VALUES (?, '', '', ?, '', '', '', '', ?)`);
  const attributes = JSON.stringify({ 'Ветка NWD': 'TestPlant', 'Имя объекта в NWD': 'V-101' });
  insert.run('NWD-REG-ALIAS', 'Точное', attributes);
  insert.run('NWD-REG-PARTIAL', 'Частичное', attributes);
  catalog.close();
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: /Открыть файл project\.sqlite/ }).click()
    ]);
    await chooser.setFiles(database);
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    const tree = page.locator('#tag-tree');
    const registryGroups = tree.getByRole('button', { name: /^Выбрать группу (Точное|Частичное)$/ });
    assert.equal(await registryGroups.count(), 0, 'Группы привязки не добавляются в дерево до загрузки NWD.');
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
    await tree.locator('.nwd-name').getByText('TestPlant', { exact: true }).waitFor();
    assert.equal(await registryGroups.count(), 0, 'Группы привязки не добавляются к загруженному дереву NWD.');
    await tree.getByRole('button', { name: 'TestPlant', exact: true }).click({ timeout: 5000 });
    await page.getByText('Действия с тегом', { exact: true }).click();
    await page.locator('#tag-card').getByRole('button', { name: 'Редактировать', exact: true }).waitFor();
    await page.locator('#tag-card').getByText('ZONE', { exact: true }).waitFor();
    await tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true }).check();
    await page.locator('#selection-panel').getByText('Элементов и веток NWD — 2 · тегов — 2', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole('button', { name: 'Экспорт XLSX', exact: true }).isEnabled(), true);
    const branchOn = tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
    if (await branchOn.isVisible()) await branchOn.click();
    await page.getByText('Подсвечено 1 из 1', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    const pane = page.getByRole('region', { name: 'Поиск', exact: true });
    const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
    await search.fill('NWD-REG-PARTIAL');
    await pane.getByRole('button', { name: 'NWD-REG-PARTIAL', exact: true }).waitFor();
    await search.fill('');
    await page.locator('.search-options > summary').click();
    await pane.getByText('Фильтры', { exact: true }).click();
    await pane.getByRole('combobox', { name: 'Геометрия', exact: true }).selectOption('linked');
    await pane.getByRole('button', { name: 'V-101', exact: true }).waitFor({ timeout: 4000 });
    await pane.getByRole('button', { name: 'Условия', exact: true }).click();
    const rules = page.getByRole('dialog', { name: 'Условия выборки' });
    await rules.getByLabel('Поле условия 1').selectOption('geometry');
    await rules.getByLabel('Значение условия 1').fill('С 3D');
    await rules.getByRole('button', { name: 'Применить', exact: true }).click();
    await pane.getByRole('button', { name: 'V-101', exact: true }).waitFor({ timeout: 4000 });
    await pane.getByRole('button', { name: 'Сохранить условия', exact: true }).click();
    const save = page.getByRole('dialog', { name: 'Сохранить поиск', exact: true });
    await save.getByLabel('Название поиска').fill('Объекты NWD');
    await save.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await pane.getByRole('button', { name: 'Объекты NWD', exact: true }).waitFor();
    await search.fill('NWD-REG-ALIAS');
    const alias = pane.locator('.tag-row').filter({hasText: 'NWD-REG-ALIAS'});
    await alias.getByText('С 3D', { exact: true }).waitFor({ timeout: 4000 });
    await page.locator('#project-search-actions summary').click();
    await pane.getByRole('button', { name: 'Изолировать найденные', exact: true }).click();
    await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
  } finally {
    await browser.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('единая выборка сохраняет ветку NWD и показывает её после повторного открытия набора', async () => {
  const buffer = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
    const tree = page.locator('#tag-tree');
    const branch = tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true });
    const child = tree.getByRole('checkbox', { name: 'Добавить в выборку V-101', exact: true });
    const selectionCount = page.locator('#selection-panel .selection-count').first();
    const eye = tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
    await branch.waitFor({ timeout: 5000 });
    const turnOff = tree.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true });
    if (await turnOff.isVisible()) await turnOff.click();
    await eye.waitFor({ timeout: 5000 });
    async function verifyBranchHint(loaded) {
      const name = tree.getByRole('button', { name: 'TestPlant', exact: true });
      const expected = 'Загружено элементов — ' + loaded + ' из 1';
      for (const control of [name, loaded ? turnOff : eye]) {
        await control.hover();
        assert.ok((await control.getAttribute('title')).includes(expected));
        assert.ok((await control.getAttribute('aria-description')).includes(expected));
      }
      assert.doesNotMatch(await tree.innerText(), /\d\s*\/\s*\d/);
    }
    await verifyBranchHint(0);
    await branch.check();
    await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
    assert.equal(await selectionCount.textContent(), 'Элементов и веток NWD — 2');
    await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
    assert.equal(await child.isChecked(), true, 'a child first opened after checking the branch is selected');
    await child.uncheck();
    assert.equal(await branch.evaluate(input => input.indeterminate), true);
    assert.equal(await selectionCount.textContent(), 'Элементов и веток NWD — 1');
    await eye.click();
    await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
    await verifyBranchHint(1);
    assert.equal(await child.isChecked(), false);
    await page.getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Сохранить набор' });
    await dialog.getByRole('textbox', { name: 'Название набора' }).fill('Ветка NWD');
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).click();
    await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
    await verifyBranchHint(0);
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Наборы', exact: true }).click();
    await page.getByRole('button', { name: 'Показать набор Ветка NWD', exact: true }).click();
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Модель', exact: true }).click();
    await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
    assert.equal(await branch.evaluate(input => input.indeterminate), true);
    assert.equal(await child.isChecked(), false);
    await branch.check();
    assert.equal(await child.isChecked(), true);
    await branch.uncheck();
    assert.equal(await child.isChecked(), false);
    await child.check();
    assert.equal(await branch.evaluate(input => input.indeterminate), true);
    assert.equal(await eye.getAttribute('aria-pressed'), 'false');
  } finally {
    await browser.close();
  }
});

test('выборка без тегов окрашивает скрытые объекты NWD и выгружает их свойства', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', {
      name: 'properties.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties()
    });
    const tree = page.locator('#tag-tree');
    const selection = page.locator('#selection-panel');
    const eye = tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
    await eye.waitFor({ timeout: 5000 });
    await tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true }).check();

    const paint = selection.getByRole('button', { name: 'Окрасить выборку', exact: true });
    assert.equal(await paint.isEnabled(), true);
    await paint.click();
    await page.locator('#paint-color').fill('#d01859');
    await page.getByRole('button', { name: 'Применить цвет', exact: true }).click();
    await page.locator('#paint-dialog').waitFor({ state: 'hidden' });
    assert.equal(await eye.getAttribute('aria-pressed'), 'false');
    const stored = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().modelColors.listNwd());
    assert.deepEqual(stored.map(({ start, end, color }) => [start, end, color]), [[1, 2, '#d01859']]);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      selection.getByRole('button', { name: 'Экспорт XLSX', exact: true }).click()
    ]);
    const sheets = await readXlsxFile(readFileSync(await download.path()));
    const rows = name => sheets.find(s => s.sheet === name)?.data || [];
    const objects = rows('Объекты NWD');
    assert.equal(objects.length, 3);
    assert.deepEqual(objects.slice(1).map(row => row[2]), ['TestPlant', 'V-101']);
    const values = rows('Свойства NWD').slice(1).map(row => row.slice(2,6));
    assert.ok(values.some((row) => row[0] === 'V-101' && row[2] === 'Масса, кг' && row[3] === 0));
    assert.ok(values.some((row) => row[0] === 'V-101' && row[3] === 'Сталь'));
    assert.equal(await eye.getAttribute('aria-pressed'), 'false');

    await page.locator('#object-actions > summary').click();
    await page.locator('#clear-scene-selection').click();
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Таблица', exact: true }).click();
    await page.click('#excel-open');
    const importer = page.getByRole('dialog', { name: 'Импорт реестра из Excel' });
    await importer.getByLabel('Файл Excel').setInputFiles({
      name: 'Выгрузка NWD.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: readFileSync(await download.path())
    });
    const importNwd = importer.getByRole('button', { name: 'Импортировать выгрузку NWD', exact: true });
    await importNwd.waitFor({ timeout: 5000 });
    assert.equal(await importer.getByLabel('Столбец с тегом').isVisible(), false);
    await importNwd.click();
    await importer.waitFor({ state: 'hidden' });
    await page.locator('#excel-tables-close').click();
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Модель', exact: true }).click();
    assert.equal(await tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true }).isChecked(), false);
    assert.deepEqual(await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tagSets.list()), []);
    assert.equal(await eye.getAttribute('aria-pressed'), 'false');
    const saved = await page.evaluate(() => {
      const catalog = window.__TECTUM_RUNTIME__.getCatalog();
      const tables = catalog.excelTables.list();
      const sheet = tables.find(({ sheet }) => sheet === 'Свойства NWD');
      return { tables: tables.map(({ sheet }) => sheet), rows: catalog.excelTables.page(sheet.id, { offset: 0, query: 'Масса' }).rows,
        tags: catalog.tags().length };
    });
    assert.deepEqual(saved.tables.sort(), ['Объекты NWD', 'Свойства NWD']);
    assert.ok(saved.rows.some(({ values }) => values[4] === 'Масса, кг' && values[5] === 0));
    assert.equal(saved.tags, 0);
  } finally {
    await browser.close();
  }
});

test('импорт подсказывает столбец с тегами и сохраняет все строки CSV без заголовков', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('excel-open').disabled);
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Таблица', exact: true }).click();
    await page.click('#excel-open');
    const dialog = page.getByRole('dialog', { name: 'Импорт реестра из Excel' });
    await dialog.getByLabel('Файл Excel').setInputFiles({
      name: 'equipment.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Компрессор;CMP-101;Готов\nКомпрессор;CMP-101;Ремонт\nРезерв;;Ожидается\nКлапан;VAL-201;Готов')
    });
    await dialog.getByText(/Предложенный столбец — B/).waitFor({ timeout: 5000 });
    assert.equal(await dialog.getByLabel('Строка заголовков').inputValue(), '0');
    assert.equal(await dialog.getByLabel('Столбец с тегом').inputValue(), '1');
    await dialog.getByText(/полей с разными значениями — 1/).waitFor();
    await dialog.getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
    await page.locator('#submit-set').click();
    await dialog.waitFor({ state: 'hidden' });
    const imported = await page.evaluate(() => {
      const catalog = window.__TECTUM_RUNTIME__.getCatalog();
      const [table] = catalog.excelTables.list();
      const rows = catalog.excelTables.page(table.id, { offset: 0, query: '' }).rows;
      return { codes: catalog.tags().map(({ code }) => code), rows: rows.map(({ code, values }) => [code, values[2]]) };
    });
    assert.deepEqual(imported.codes.sort(), ['CMP-101', 'VAL-201']);
    assert.deepEqual(imported.rows, [['CMP-101', 'Готов'], ['CMP-101', 'Ремонт'], [null, 'Ожидается'], ['VAL-201', 'Готов']]);
  } finally {
    await browser.close();
  }
});

test('Legacy XLS is stored in Data and resolves only identical NWD codes in a hidden model', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', {
      name: 'properties.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties()
    });
    const eye = page.locator('#tag-tree').getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
    await eye.waitFor({ timeout: 5000 });
    const buffer = Buffer.from(await buildWorkbookBytes([{
      sheetName: 'Лист оборудования',
      rawRows: true,
      rows: [['Тег', 'Статус'], ['V_101', 'Готов'], ['V-102', 'В работе'], ['ZONE', 'Участок']]
    }]));
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Таблица', exact: true }).click();
    await page.click('#excel-open');
    const dialog = page.getByRole('dialog', { name: 'Импорт реестра из Excel' });
    await dialog.getByLabel('Файл Excel').setInputFiles({ name: 'legacy.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('legacy') });
    await dialog.getByRole('alert').filter({ hasText: /\.xls/i }).waitFor({ timeout: 5000 });
    await dialog.getByLabel('Файл Excel').setInputFiles({ name: 'equipment.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
    await dialog.getByRole('button', { name: 'Сохранить в набор', exact: true }).click({ timeout: 5000 });
    await page.locator('#submit-set').click();
    await dialog.waitFor({ state: 'hidden' });
    const data = page.getByRole('region', { name: 'Таблицы и данные', exact: true });
    await data.getByRole('link', { name: 'Скачать equipment.xlsx', exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await data.getByRole('button', { name: 'Таблицы Excel', exact: true }).count(), 0);
    await data.getByRole('button', { name: 'Лист оборудования', exact: true }).click();
    await page.getByRole('button', { name: 'Фильтр столбца Статус', exact: true }).click();
    const filter = page.getByRole('dialog', { name: 'Фильтр · Статус' });
    await filter.getByRole('checkbox', { name: 'Готов', exact: true }).check();
    await filter.getByRole('button', { name: 'Применить', exact: true }).click();
    const table = page.getByRole('table', { name: 'Сохранённый лист Excel' });
    await table.getByText('V_101', { exact: true }).waitFor();
    assert.equal(await table.getByText('V-102', { exact: true }).count(), 0);
    await page.locator('#excel-tables-close').click();
    await data.getByText(/на проверку NWD — 2/).waitFor({ timeout: 5000 });
    const matches = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().nwdTagMatches.list());
    assert.deepEqual(matches.map(({ code, selected }) => [code, selected]), [['V_101', null], ['ZONE', null]]);
    assert.deepEqual(matches[1].candidates[0].property, { group: 'PDMS', name: 'Тип', value: 'ZONE' });
    await data.getByRole('button', { name: 'Проверить связи', exact:true }).click();
    await page.getByRole('region', { name: 'Связи с моделью' }).getByRole('button', { name: /Проверить совпадения NWD/ }).waitFor();
  } finally {
    await browser.close();
  }
});

test('точный поиск сохраняет родительскую ветку совпадения NWD', async () => {
  const buffer = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
    const tree = page.locator('#tag-tree');
    const group = tree.getByRole('button', { name: 'TestPlant', exact: true });
    await group.waitFor();
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
    await search.fill('v-10');
    await page.locator('#search-save-set').click({timeout:10000});
    await page.locator('#set-dialog-note').filter({hasText:/Узлов NWD/}).waitFor();
    await page.locator('#set-name').fill('Из поиска NWD');
    await page.locator('#submit-set').click();
    await page.locator('#set-dialog').waitFor({state:'hidden'});
    assert.ok(await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tagSets.list()[0].nwdNodes.length));
    await tree.getByText('Дерево совпадений в открытых NWD', { exact: true }).click();
    const result = tree.getByRole('button', { name: 'V-101', exact: true });
    await result.waitFor({ timeout: 5000 });
    const parent = await result.evaluate((item) =>
      item.closest('[data-nwd-id]').parentElement.closest('[data-nwd-id]')
        ?.querySelector(':scope > .nwd-row .nwd-name')?.textContent);
    assert.equal(parent, 'TestPlant');
    await tree.getByRole('button', { name: 'Свернуть TestPlant', exact: true }).click();
    assert.equal(await result.isVisible(), false);
    await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
    await result.click({ timeout: 5000 });
    await page.locator('#tag-card').getByRole('heading', { name: 'V-101', exact: true }).waitFor();
    await page.getByText('Геометрия выключена').waitFor();
    await tree.getByRole('button', { name: 'Включить элемент V-101', exact: true }).click();
    await page.getByText('Подсвечено 1 из 1').waitFor();
    assert.equal(await group.isVisible(), true);
    await tree.getByRole('button', { name: 'Выключить элемент V-101', exact: true }).click();
    await tree.getByRole('button', { name: 'Включить элемент V-101', exact: true }).waitFor();
    await tree.locator('.nwd-row').filter({
      has: page.getByRole('button', { name: 'V-101', exact: true })
    }).getByText('Только 3D', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Свернуть TestPlant', exact: true }).click();
    await page.locator('#project-search-actions summary').click();
    await page.getByRole('button', { name: 'Подсветить все', exact: true }).click();
    await page.locator('#selection-status').getByText('Подсвечено 1 из 1').waitFor();
    await page.locator('#project-search-actions summary').click();
    await page.getByRole('button', { name: 'Изолировать найденные', exact: true }).click();
    await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
    await search.fill('');
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Модель', exact: true }).click();
    await group.waitFor();
    assert.equal(await result.isVisible(), false, 'Очистка поиска восстанавливает исходное состояние ветки.');
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    await search.fill('TestPlant');
    await tree.getByText('Совпадения в NWD: 1', { exact: true }).waitFor();
    await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
    await result.waitFor({ timeout: 5000 });
  } finally {
    await browser.close();
  }
});

test('показ найденных веток включает геометрию выключенной ветки NWD', async () => {
  const buffer = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
    await page.getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).waitFor();
    await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Поиск', exact: true }).fill('plant');
    await page.getByText('Дерево совпадений в открытых NWD', { exact: true }).click();
    await page.getByRole('button', { name: 'Показать только найденные ветки', exact: true }).click({ timeout: 5000 });
    await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Выключить ветку TestPlant', exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});

test('Portable exposes one search field and clears project matches offline', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.getByRole('button', { name: 'Поиск', exact: true }).click();
    assert.equal(await page.locator('#ai-search-form, [data-search-mode]').count(), 0);
    const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
    await search.fill('Z9QX123');
    await page.locator('#exact-search-status').filter({ hasText: /Теги: 0 из/ }).waitFor();
    await search.clear();
    await page.locator('#exact-search-feedback').waitFor({ state: 'hidden' });
  } finally {
    await browser.close();
  }
});

for (const lang of ['en', 'ru']) {
  test('Offline Portable exercise and unsupported NWC retain identifiers without exposing them (' + lang + ')', async t => {
    const browser = await chromium.launch({
      channel: process.env.IFC_BROWSER || 'msedge',
      args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, locale: lang, viewport: { width: lang === 'ru' ? 390 : 1360, height: 840 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
    await page.addInitScript(value => localStorage.setItem('tectum.language', value), lang);
    await page.goto(pathToFileURL(portableHtml).href);
    const record = async (name, text) => {
      if (!process.env.NWCIO_EVIDENCE) return;
      const { writeFile } = await import('node:fs/promises');
      const prefix = join(process.env.NWCIO_EVIDENCE, lang + '-' + name);
      await writeFile(prefix + '.txt', text, { flag: 'wx' });
      await page.screenshot({ path: prefix + '.png' });
    };
    await page.locator('#portable-exercise').click();
    const dialog = page.locator('#ew03-scene-dialog');
    const candidates = dialog.locator('#ew03-candidate-list li');
    assert.equal(await candidates.count(), 2);
    assert.equal(await candidates.first().getAttribute('data-candidate-id'), 'EW03-CAND-P102-G02');
    assert.match(await candidates.first().innerText(), /G-02/);
    assert.match(await candidates.last().innerText(), /G-05/);
    assert.equal(await dialog.locator('#ew03-finding-reopen').isDisabled(), true);
    await dialog.locator('#ew03-finding-open').click();
    await dialog.locator('summary').click();
    const detail = dialog.locator('#ew03-finding-view');
    const prior = await detail.innerText();
    assert.match(prior, lang === 'en' ? /Element G-01 · Revision R1/ : /Элемент G-01 · Редакция R1/);
    await dialog.locator('#ew03-finding-close').click();
    await dialog.locator('#ew03-revision-R2').click();
    await dialog.locator('#ew03-finding-reopen').click();
    assert.equal(await detail.innerText(), prior);
    const label = await dialog.innerText();
    assert.doesNotMatch(label, /EW03|pos-p\d|AU8-|JSON|findingId|actorId|candidateId|subjectId|confirmed-training|unresolved-candidate/i);
    assert.match(label, lang === 'en' ? /Finding details/ : /Сведения о замечании/);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await detail.scrollIntoViewIfNeeded();
    await record('exercise', label);
    await dialog.locator('#ew03-close').click();
    await page.getByRole('button', { name: /New empty project|Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    const sample = readFileSync(join(root, 'test', 'fixtures', 'sample.nwc'));
    await page.setInputFiles('#ifc-upload-input', { name: 'sample.nwc', mimeType: 'application/octet-stream', buffer: sample });
    await page.waitForFunction(() => document.getElementById('portal-toast')?.textContent?.includes('NwcIO'), null, { timeout: 20000 });
    const hint = await page.locator('#portal-toast').innerText();
    assert.match(hint, lang === 'en' ? /The original file is unchanged/ : /Исходный файл не изменён/);
    assert.doesNotMatch(hint, /runtime[\\/]|NWCIO_PATH|Cannot read|undefined|\.mjs|\\[A-Za-z]+\\/);
    assert.doesNotMatch(hint, lang === 'en' ? /[А-Яа-я]/ : /Failed to|file needs|optional converter/);
    await record('hint', hint);
    const restored = await page.evaluate(async () => {
      const { store } = window.__TECTUM_RUNTIME__;
      const entry = (await store.listModelFiles()).find(model => model.format === 'nwc');
      return Array.from(new Uint8Array(await (await store.readModelFile(entry.filename)).arrayBuffer()));
    });
    assert.deepEqual(Buffer.from(restored), sample);
    assert.deepEqual(errors, []);
  });
}

test('portable режим сохраняет NWD в проект и подсказывает конвертацию NwcIO', async () => {
  const nwdBytes = Buffer.from('#LcUStream-V1.1 binary double release C lichunk-008\n', 'latin1');
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /Новый пустой проект/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);

    await page.setInputFiles('#ifc-upload-input', { name: 'unit-03.nwd', mimeType: 'application/octet-stream', buffer: nwdBytes });

    await page.waitForFunction(
      () => document.getElementById('portal-toast')?.textContent?.includes('NwcIO'),
      null,
      { timeout: 20000 }
    );
    const models = await page.evaluate(() => window.__TECTUM_RUNTIME__.store.listModelFiles());
    assert.ok(models.some((m) => m.format === 'nwd' && /unit-03/.test(m.name)), 'NWD file should be stored in the project');
  } finally {
    await browser.close();
  }
});

test('Portable searches a closed NWD layer on file:// and reopens its IndexedDB index by content hash', async t => {
  const {createHash}=await import('node:crypto');
  const bytes=nwdWithProperties({pdmsId:'=67130538/3014',linkedBranchDepth:1});
  const digest=createHash('sha256').update(bytes).digest('hex');
  const browser=await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge'});
  t.after(()=>browser.close());
  const context=await browser.newContext({ locale: 'ru-RU' });
  await context.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await context.addInitScript(()=>{
    const post=Worker.prototype.postMessage;
    window.searchBuilds=[];
    window.viewerOpens=0;
    Worker.prototype.postMessage=function(message,...rest) {
      if(message.type==='prepare') {
        const complete=({data})=>{
          if(data.id!==message.id || !data.result) return;
          window.searchBuilds.push(data.result);
          this.removeEventListener('message',complete);
        };
        this.addEventListener('message',complete);
      }
      if(message.type==='nwOpen') window.viewerOpens++;
      return post.call(this,message,...rest);
    };
  });
  for(const expected of ['built','indexeddb']) {
    const page=await context.newPage();
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button',{name:/Новый пустой проект/i}).click();
    await page.waitForFunction(()=>window.__TECTUM_RUNTIME__?.isReady);
    await page.evaluate(async numbers=>{
      const file=new File([new Uint8Array(numbers)],'plant.nwd');
      await window.__TECTUM_RUNTIME__.store.addModelFile(file.name,file);
    },Array.from(bytes));
    await page.locator('#catalog-toggle-search').click();
    await page.locator('#search').fill('67130538/3014');
    const first=page.locator('[data-nwd-hit="mem/plant.nwd#2"]');
    await first.waitFor({timeout:20000});
    assert.match(await first.textContent(),/PDMS \/ ID.*=67130538\/3014/);
    await page.locator('[data-nwd-hit="mem/plant.nwd#5"]').waitFor();
    await page.locator('#search').fill('#2');
    await page.waitForFunction(()=>document.querySelector('[data-nwd-hit="mem/plant.nwd#2"]')?.textContent.includes('ID узла'));
    assert.deepEqual(await page.evaluate(()=>({cache:window.searchBuilds[0].cache,revision:window.searchBuilds[0].revision,
      viewerOpens:window.viewerOpens})),{cache:expected,revision:digest,viewerOpens:0});
    await page.close();
  }
});

test('Portable saves filtered tag sets without network', {timeout:50000}, async t => {
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge'});
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1280,height:900},offline:true});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const requests = [];
  page.on('request', req => { if (/^https?:/i.test(req.url())) requests.push(req.url()); });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  const { exerciseSetSources } = await import('./set-sources-ui.mjs');
  await exerciseSetSources(page);
  assert.deepEqual(requests, []);
});

test('Portable batches 101 RVM lines and picks, hides and restores the actual central line', {timeout:45000}, async t => {
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge'});
  t.after(()=>browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', offline:true, viewport:{width:1440,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.addInitScript(()=>{
    const gl = WebGL2RenderingContext.prototype, draw = gl.drawElements;
    window.lineCounts = [];
    gl.drawElements = function(mode,count,...args) {
      if (mode===this.LINES && this.canvas.closest('#viewer')) window.lineCounts.push(count);
      return draw.call(this,mode,count,...args);
    };
  });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.getByRole('button',{name:/Новый пустой проект/}).click();
  await page.waitForFunction(()=>!document.getElementById('ifc-upload-btn').disabled);
  const data=['HEAD','1 2','PDMS','Lines','2026-12-15','test','MODL','1 1','QA','LINES'];
  for (let i=-50;i<=50;i++) data.push('CNTB','1 1','/LINE-'+(i+50),'0 0 0','1',
    'PRIM','1 1','10','1 0 0 0','1 0 0 0','1 '+i+' 0 0','0 0 -4','0 0 4','0 8','CNTE','1 1');
  data.push('END:','1 1');
  await page.setInputFiles('#ifc-upload-input',{name:'lines.rvm',mimeType:'application/octet-stream',buffer:Buffer.from(data.join('\n'))});
  await page.getByRole('dialog').getByRole('button',{name:'Позже'}).click();
  const waitCount = n => page.waitForFunction(expected=>window.lineCounts.includes(expected),n,{timeout:6000});
  await waitCount(202);
  await page.locator('#viewer canvas').first().click();
  await page.waitForFunction(()=>document.querySelector('#selection-status').innerText.includes('Подсвечено 1'),null,{timeout:6000});
  await page.locator('#object-actions > summary').click();
  await page.evaluate(()=>{ window.lineCounts=[]; });
  await page.locator('#scene-quick-hide').click();
  await waitCount(200);
  assert.match(await page.locator('#shown-count').textContent(),/100/);
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#show-hidden').click();
  await page.keyboard.press('Escape');
  await waitCount(202);
  assert.match(await page.locator('#shown-count').textContent(),/101/);
});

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


// Seeds a small grouped dataset through the in-page catalog API; the UI then
// opens it through a portable dataset link.
async function seedPortableDataset(page) {
  return await page.evaluate(() => {
    const catalog = window.__TECTUM_RUNTIME__.getCatalog();
    const { tableId } = catalog.importExcel({ name: 'Источник', source: 'v.xlsx', sheet: 'Лист', headerRow: 1, tagColumn: 0,
      headers: ['Тег', 'Зона'], rows: [['A-1', 'Север'], ['A-2', 'Юг'], ['A-3', 'Север']] });
    const recipe = { leftTableId: tableId, grain: 'row', groupBy: 'L:B', metric: { op: 'count' } };
    const saved = catalog.datasets.save({ name: 'Проверка', mode: 'snapshot', recipe }, { complete: false, models: [] });
    return { id: saved.id, revision: saved.revision, tableId, total: saved.result.totals.value };
  });
}

test('Portable publishes a snapshot as a verified SQLite download in memory mode', { timeout: 120000 }, async (t) => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(20000);
  await page.goto(pathToFileURL(portableHtml).href);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const snapshot = await seedPortableDataset(page);
  assert.equal(snapshot.revision, 1);
  await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
  await page.evaluate(({ id, revision }) => { location.hash = 'dataset=' + id + '&revision=' + revision; }, snapshot);
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Восстановить последний снимок/i }).click();
  await page.waitForSelector('#dataset-dialog[open]');
  await page.waitForFunction(() => !document.getElementById('ds-publish').hidden);
  assert.equal(await page.locator('#ds-publication').innerText(), 'Витрина ещё не опубликована.');

  page.once('dialog', (dialog) => dialog.accept());
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#ds-publish').click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'dataset-' + snapshot.id + '-r' + snapshot.revision + '.sqlite');
  assert.equal(await download.failure(), null);
  const db = new DatabaseSync(await download.path());
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    const meta = db.prepare('SELECT dataset_id, snapshot_revision, portal_url FROM dataset_metadata').get();
    assert.equal(meta.dataset_id, snapshot.id);
    assert.equal(meta.snapshot_revision, snapshot.revision);
    assert.match(meta.portal_url, /[?&]dataset=1&revision=1&asOf=/);
    const facts = db.prepare('SELECT COUNT(*) AS count, SUM(metric_value) AS total FROM dataset_facts').get();
    assert.equal(facts.count, 3);
    assert.equal(facts.total, snapshot.total);
  } finally { db.close(); }
  await page.waitForFunction((revision) =>
    document.getElementById('ds-publication').textContent.includes('Опубликована версия ' + revision), snapshot.revision);
  assert.match(await page.locator('#ds-publication').innerText(),
    new RegExp('Файл витрины dataset-' + snapshot.id + '-r' + snapshot.revision + '\\.sqlite'));
});

test('Portable folder publication writes versioned marts files for two snapshots', { timeout: 150000 }, async (t) => {
  const url = await servePortableHtml(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const context = await browser.newContext({ locale: 'ru-RU', viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(20000);
  let downloads = 0;
  page.on('download', () => downloads++);
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(url);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('dataset-site', { create: true });
    for await (const [name] of dir.entries()) await dir.removeEntry(name, { recursive: true });
    window.showDirectoryPicker = async () => dir;
  });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const snapshot = await seedPortableDataset(page);
  await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
  await page.evaluate(({ id, revision }) => { location.hash = 'dataset=' + id + '&revision=' + revision; }, snapshot);
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForSelector('#dataset-dialog[open]');
  await page.waitForFunction(() => !document.getElementById('ds-publish').hidden);
  await page.locator('#ds-publish').click();
  await page.waitForFunction((revision) =>
    document.getElementById('ds-publication').textContent.includes('Опубликована версия ' + revision), snapshot.revision);
  const names = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('dataset-site');
    const marts = await dir.getDirectoryHandle('marts');
    const out = [];
    for await (const [name] of marts.entries()) out.push(name);
    return out.sort();
  });
  assert.deepEqual(names, ['dataset-1-r1.sqlite', 'dataset-1.sqlite']);
  assert.equal(downloads, 0, 'folder publication writes files instead of downloading');

  const snapshot2 = await page.evaluate(({ id, tableId }) => {
    const catalog = window.__TECTUM_RUNTIME__.getCatalog();
    const recipe = { leftTableId: tableId, grain: 'row', groupBy: 'L:B', metric: { op: 'count' },
      filters: [{ field: 'L:B', op: 'eq', value: 'Север' }] };
    const saved = catalog.datasets.save({ id, name: 'Проверка', mode: 'snapshot', recipe }, { complete: false, models: [] });
    return { revision: saved.revision };
  }, snapshot);
  assert.equal(snapshot2.revision, 2);
  await page.evaluate(() => window.__TECTUM_RUNTIME__.saveNow());
  await page.evaluate(({ id, revision }) => { location.hash = 'dataset=' + id + '&revision=' + revision; },
    { id: snapshot.id, revision: snapshot2.revision });
  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Продолжить работу с/ }).click();
  await page.waitForSelector('#dataset-dialog[open]');
  await page.waitForFunction(() => !document.getElementById('ds-publish').hidden);
  assert.match(await page.locator('#ds-publication').innerText(), /Опубликована версия 1/);
  await page.locator('#ds-publish').click();
  await page.waitForFunction(() => document.getElementById('ds-publication').textContent.includes('Опубликована версия 2'));
  const metadata = await page.evaluate(async () => {
    const store = window.__TECTUM_RUNTIME__.store;
    const SQL = await window.__TECTUM_RUNTIME__.getSqlJs();
    const out = {};
    for (const name of ['dataset-1.sqlite', 'dataset-1-r1.sqlite', 'dataset-1-r2.sqlite']) {
      const file = await store.readMartFile(name);
      const db = new SQL.Database(file.bytes);
      try { out[name] = db.exec('SELECT snapshot_revision FROM dataset_metadata')[0].values[0][0]; }
      finally { db.close(); }
    }
    return out;
  });
  assert.deepEqual(metadata, { 'dataset-1.sqlite': 2, 'dataset-1-r1.sqlite': 1, 'dataset-1-r2.sqlite': 2 });
  assert.equal(downloads, 0);
});

test('Portable NWD geometry budget defaults to 5M, needs confirmation for 10M and falls back after a memory error', { timeout: 150000 }, async (t) => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.addInitScript(() => {
    window.__sceneMessages = [];
    window.__failNwLoad = false;
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (window.__failNwLoad && message && message.type === 'nwLoad') throw new RangeError('Array buffer allocation failed');
      return original.call(this, message, ...rest);
    };
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('scene-message');
      if (el) new MutationObserver(() => window.__sceneMessages.push(el.textContent))
        .observe(el, { childList: true, subtree: true, characterData: true });
    });
  });
  page.setDefaultTimeout(20000);
  await page.goto(pathToFileURL(portableHtml).href);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  const viewerBudget = () => page.evaluate(() => {
    const viewer = window.__TECTUM_RUNTIME__.getViewer();
    return { enabled: viewer.getMaximumNwdGeometry(), sessions: viewer.getNwdSessions().map((s) => s.cap) };
  });
  await page.locator('#settings-open').click();
  assert.equal(await page.locator('#settings-nwd-budget').inputValue(), '5000000');
  assert.match(await page.locator('#settings-nwd-budget-hint').innerText(), /5/);
  await page.locator('#settings-dialog .settings-close').click();

  const buffer = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer });
  await page.waitForFunction(() => document.querySelector('#tag-tree')?.textContent.includes('TestPlant'));
  assert.deepEqual(await viewerBudget(), { enabled: false, sessions: [5000000] });
  await page.waitForFunction(() => window.__sceneMessages.some((message) => message.includes('Лимит геометрии NWD в браузере: 5 000 000')));
  assert.match(await page.locator('#model-fed-list').innerText(), /Лимит геометрии NWD: 5 000 000 треугольников/);

  let acceptWarning = false;
  page.on('dialog', (dialog) => acceptWarning ? dialog.accept() : dialog.dismiss());
  await page.locator('#settings-open').click();
  await page.locator('#settings-nwd-budget').selectOption('10000000');
  assert.equal(await page.locator('#settings-nwd-budget').inputValue(), '5000000', 'a cancelled warning keeps the safe limit');
  assert.equal(await page.evaluate(() => localStorage.getItem('tectum.nwdGeometryBudget')), null);
  acceptWarning = true;
  await page.locator('#settings-nwd-budget').selectOption('10000000');
  assert.equal(await page.locator('#settings-nwd-budget').inputValue(), '10000000');
  assert.equal(await page.evaluate(() => localStorage.getItem('tectum.nwdGeometryBudget')), '10000000');
  assert.deepEqual(await viewerBudget(), { enabled: true, sessions: [10000000] });
  await page.waitForFunction(() => (document.getElementById('model-fed-list')?.innerText || '').includes('10 000 000'));
  for (const value of ['20000000', '40000000']) {
    await page.locator('#settings-nwd-budget').selectOption(value);
    assert.equal(await page.locator('#settings-nwd-budget').inputValue(), value);
    assert.equal(await page.evaluate(() => localStorage.getItem('tectum.nwdGeometryBudget')), value);
    assert.deepEqual(await viewerBudget(), { enabled: true, sessions: [Number(value)] });
  }
  await page.waitForFunction(() => (document.getElementById('model-fed-list')?.innerText || '').includes('40 000 000'));
  await page.locator('#settings-dialog .settings-close').click();

  const hash = () => page.evaluate(async () => {
    const digest = await crypto.subtle.digest('SHA-256', window.__TECTUM_RUNTIME__.getCatalog().exportBytes());
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  });
  const before = await hash();
  await page.evaluate(() => { window.__failNwLoad = true; });
  await page.locator('#tag-tree').getByRole('button', { name: 'Включить ветку TestPlant', exact: true }).click();
  await page.locator('#tag-tree .nwd-load-warning').filter({ hasText: 'Модель загружена не полностью' }).waitFor();
  assert.deepEqual(await viewerBudget(), { enabled: false, sessions: [5000000] });
  assert.equal(await page.evaluate(() => localStorage.getItem('tectum.nwdGeometryBudget')), '5000000');
  await expectShownCount(page, 'В кадре 0 объектов');
  assert.equal(await hash(), before, 'a failed load must not change the saved project database');
  await page.locator('#settings-open').click();
  assert.equal(await page.locator('#settings-nwd-budget').inputValue(), '5000000');
  await page.locator('#settings-dialog .settings-close').click();

  await page.reload();
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.locator('#settings-open').click();
  assert.equal(await page.locator('#settings-nwd-budget').inputValue(), '5000000', 'the safe fallback survives a reload');
});


test('oversized NWD refusal opens the P5 fallback with project export and Desktop guidance', async () => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  try {
    const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(20000);
    await page.goto(pathToFileURL(portableHtml).href);
    await page.getByRole('button', { name: /New empty project/i }).click();
    await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('tectum:model-limit-fallback', {
      detail: { error: { message: 'Model exceeds browser limits.', code: 'NWD_MODEL_TOO_LARGE' } }
    })));
    await page.locator('#model-limit-fallback[open]').waitFor();
    assert.equal(await page.locator('#model-limit-title').innerText(), 'Model exceeds browser limits');
    assert.equal(await page.locator('#model-limit-desktop-steps').isVisible(), false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#model-limit-export').click()]);
    assert.match(download.suggestedFilename(), /\.edwall\.zip$/);
    await page.locator('#model-limit-desktop').click();
    await page.locator('#model-limit-desktop-steps').waitFor({ state: 'visible' });
    assert.match(await page.locator('#model-limit-desktop-steps').innerText(), /browser cannot launch Desktop/i);
    await page.locator('#model-limit-close').click();
    await page.locator('#model-limit-fallback').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('Portable autosaves through the sql.js export worker and the saved bytes equal the main connection', { timeout: 120000 }, async (t) => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(20000);
  const unexpected = [];
  page.on('request', request => { if (/^https?:/i.test(request.url())) unexpected.push(request.url()); });
  await page.goto(pathToFileURL(portableHtml).href);
  await page.waitForSelector('#portable-project-dialog[open]');
  await page.evaluate(() => {
    function dir(name) {
      const files = new Map();
      const missing = () => { throw new DOMException('missing', 'NotFoundError'); };
      return { kind: 'directory', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted',
        keys: () => files.keys(), entries: () => files.entries(),
        async getDirectoryHandle(n, opt) { if (!files.has(n) && opt?.create) files.set(n, dir(n)); return files.get(n) ?? missing(); },
        async getFileHandle(n, opt) {
          if (!files.has(n) && opt?.create) {
            let blob = new File([], n);
            files.set(n, { kind: 'file', name: n, getFile: async () => blob, createWritable: async () => ({
              write: async data => { blob = new File([data], n); }, close: async () => {} }) });
          }
          return files.get(n) ?? missing();
        }
      };
    }
    window.__exportTestDir = dir('export-worker-project');
    window.showDirectoryPicker = async () => window.__exportTestDir;
  });
  await page.getByRole('button', { name: 'Выбрать папку проекта' }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-open').click();
  await page.locator('#excel-file').setInputFiles({ name: 'worker.csv', mimeType: 'text/csv', buffer: Buffer.from('Тег,Статус\nP-01,Готов\nP-02,Нет\nP-03,Готов\n') });
  await page.locator('#excel-tag-column').selectOption('0');
  await page.locator('#excel-submit').click();
  await page.locator('#excel-sheet-table tbody tr').first().waitFor();
  // The Excel route calls apiFetch, which schedules autosave; no saveNow is invoked here.
  await page.waitForFunction(() => {
    const state = window.__TECTUM_RUNTIME__.store.getState();
    return Boolean(state.lastSavedAt) && !state.dirty && !state.saving;
  });
  const result = await page.evaluate(async () => {
    const rt = window.__TECTUM_RUNTIME__;
    const diagnostics = rt.getExportDiagnostics();
    const root = window.__exportTestDir;
    const file = await (await root.getFileHandle('project.sqlite')).getFile();
    const saved = new Uint8Array(await file.arrayBuffer());
    const expected = rt.getCatalog().exportBytes();
    let equal = saved.length === expected.length;
    for (let i = 0; equal && i < saved.length; i++) if (saved[i] !== expected[i]) equal = false;
    const SQL = await rt.getSqlJs();
    const db = new SQL.Database(saved);
    const quick = db.exec('PRAGMA quick_check')[0].values[0][0];
    const tags = db.exec('SELECT count(*) FROM tags')[0].values[0][0];
    db.close();
    return { diagnostics, equal, savedLength: saved.length, expectedLength: expected.length, quick, tags,
      state: rt.store.getState() };
  });
  assert.equal(result.diagnostics.state, 'ready');
  assert.ok(result.diagnostics.workerExports > 0, 'autosave must use the worker snapshot');
  assert.equal(result.diagnostics.mainExports, 0, 'autosave must not export sql.js on the UI thread');
  assert.equal(result.equal, true, 'the worker snapshot must be byte-identical to the main connection');
  assert.equal(result.quick, 'ok');
  assert.ok(result.tags >= 3);
  assert.equal(result.state.lastError, null);
  assert.deepEqual(unexpected, []);
});

test('Portable autosave falls back to the main sql.js connection when Web Worker is unavailable', { timeout: 90000 }, async (t) => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { Object.defineProperty(window, 'Worker', { value: undefined, configurable: true }); });
  page.setDefaultTimeout(20000);
  await page.goto(pathToFileURL(portableHtml).href);
  await page.waitForSelector('#portable-project-dialog[open]');
  const result = await page.evaluate(async () => {
    const rt = window.__TECTUM_RUNTIME__;
    const files = new Map();
    const missing = () => { throw new DOMException('missing', 'NotFoundError'); };
    function dir(name) {
      return { kind: 'directory', name, queryPermission: async () => 'granted', requestPermission: async () => 'granted',
        keys: () => files.keys(), entries: () => files.entries(),
        async getDirectoryHandle(n, opt) { if (!files.has(n) && opt?.create) files.set(n, dir(n)); return files.get(n) ?? missing(); },
        async getFileHandle(n, opt) {
          if (!files.has(n) && opt?.create) {
            let blob = new File([], n);
            files.set(n, { kind: 'file', name: n, getFile: async () => blob, createWritable: async () => ({
              write: async data => { blob = new File([data], n); }, close: async () => {} }) });
          }
          return files.get(n) ?? missing();
        }
      };
    }
    const root = dir('fallback-project');
    window.showDirectoryPicker = async () => root;
    await rt.openFolder();
    const catalog = rt.getCatalog();
    catalog.importExcel({ name: 'Fallback', source: 'fallback.xlsx', sheet: 'Sheet', headerRow: 1, tagColumn: 0,
      headers: ['Tag', 'Status'], rows: [['F-01', 'Ready'], ['F-02', 'Not ready']] });
    await rt.saveNow();
    const first = rt.getExportDiagnostics();
    catalog.importExcel({ name: 'Fallback 2', source: 'fallback-2.xlsx', sheet: 'Sheet', headerRow: 1, tagColumn: 0,
      headers: ['Tag', 'Status'], rows: [['F-03', 'Ready']] });
    await rt.saveNow();
    const second = rt.getExportDiagnostics();
    const file = await (await root.getFileHandle('project.sqlite')).getFile();
    const saved = new Uint8Array(await file.arrayBuffer());
    const expected = catalog.exportBytes();
    let equal = saved.length === expected.length;
    for (let i = 0; equal && i < saved.length; i++) if (saved[i] !== expected[i]) equal = false;
    const SQL = await rt.getSqlJs();
    const db = new SQL.Database(saved);
    const quick = db.exec('PRAGMA quick_check')[0].values[0][0];
    db.close();
    return { first, second, equal, quick, state: rt.store.getState() };
  });
  assert.equal(result.first.state, 'failed');
  assert.equal(result.first.workerExports, 0);
  assert.ok(result.first.mainExports >= 1);
  assert.ok(result.second.mainExports > result.first.mainExports, 'fallback must stay active for later saves');
  assert.equal(result.equal, true);
  assert.equal(result.quick, 'ok');
  assert.equal(result.state.lastError, null);
  assert.equal(result.state.dirty, false);
});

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
