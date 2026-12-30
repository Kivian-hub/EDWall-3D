import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import readXlsxFile from 'read-excel-file/node';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { portableHtml } from './portable-fixtures.mjs';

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
