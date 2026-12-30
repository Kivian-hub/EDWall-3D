import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { DatabaseSync } from 'node:sqlite';
import { portableHtml, servePortableHtml, expectShownCount } from './portable-fixtures.mjs';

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
