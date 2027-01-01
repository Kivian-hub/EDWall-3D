import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';
import { nwdObjectHeaders, nwdPropertyHeaders } from '../core/excel/excel-nwd-workbook.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { root, portableHtml, demoXlsx } from './portable-fixtures.mjs';

test('Portable restores local decisions and checked file receipts from the project ZIP without network access', { timeout: 90000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER === 'chrome' ? 'chrome' : 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, locale: 'en-US', viewport: { width: 800, height: 820 } });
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
  await page.setViewportSize({ width: 800, height: 768 });
  // The resize listener collapses the drawer after switching to compact layout.
  await page.waitForFunction(() => window.innerWidth === 800 && document.querySelector('.workspace.compact-ui'));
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
  await page.setViewportSize({ width: 800, height: 768 });
  await page.locator('#excel-sheet-table tbody tr').first().waitFor();
  // The rows can already be visible before the resize event switches to the narrow layout.
  await page.waitForFunction(() => document.documentElement.classList.contains('compact-ui'));
  const viewport = page.locator('#excel-table-viewport');
  async function checkRoomForRows() {
    const height = await viewport.evaluate(el => el.clientHeight);
    assert.ok(height >= page.viewportSize().height * .55,
      'Строки должны занимать не менее 55% высоты окна. Высота таблицы ' + height);
    assert.ok((await viewport.boundingBox()).width > 350);
  }
  await checkRoomForRows();
  // A wider fallback can wrap both the toolbar and the list of workflows.
  const fallback = await page.addStyleTag({
    content: 'html, body, button, .workflow-tab, input, select, summary { font-family: "DejaVu Sans", sans-serif !important }'
  });
  await checkRoomForRows();
  await fallback.evaluate(style => style.remove());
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
