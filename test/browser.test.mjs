import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

test('project selector sits next to the logo at wide and narrow desktop widths', { timeout: 30000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-project-header-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const created = await fetch(portal.url + '/api/projects', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Площадка' })
  });
  assert.equal(created.status, 201);
  const { path } = await created.json();
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const selector = page.getByRole('combobox', { name: 'Проект', exact: true });
  const brand = page.getByRole('link', { name: 'EDWall-3D', exact: true });
  await page.goto(portal.url + path);
  await selector.waitFor({ timeout: 5000 });
  for (const width of [1440, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForFunction(compact => document.documentElement.classList.contains('compact-ui') === compact, width === 800);
    const logo = await brand.boundingBox();
    const select = await selector.boundingBox();
    assert.ok(select.x - logo.x - logo.width <= 20, 'Project selector follows the icon with a compact gap');
    assert.equal(await brand.innerText(), '');
    assert.match(await page.title(), /EDWall-3D/);
    assert.ok(logo.width >= 26 && logo.height >= 26);
    assert.match(await brand.locator('.edwall-logo').evaluate(el => getComputedStyle(el).backgroundImage), /url\(/);
    assert.equal(await page.locator('.portal-header').getByText(/3D-реестр/).count(), 0);
    assert.equal(await selector.inputValue(), path);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (process.env.TECTUM_UI_QA_DIR) await page.screenshot({ path: join(process.env.TECTUM_UI_QA_DIR, 'header-' + width + '.png') });
  }
  await selector.selectOption('/');
  await page.waitForURL(portal.url + '/');
});

test('Data removes a file only after confirmation and updates the panel on a narrow screen', { timeout: 35000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-delete-file-ui-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const source = 'Монтаж & поставка.csv';
  const response = await fetch(portal.url + '/api/excel-import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      kind: 'table-source', name: 'Проверка', source, sheet: 'Монтаж', headerRow: 1, tagColumn: 0,
      headers: ['Тег', 'Статус'], rows: [['WORKBOOK-01', 'Готов']]
    })
  });
  assert.equal(response.status, 201);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 800, height: 768 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(6000);
  await page.goto(portal.url);
  const data = page.getByRole('region', { name: 'Таблицы и данные', exact: true });
  const toggle = page.getByRole('button', { name: 'Данные', exact: true });
  await toggle.click();
  const remove = data.getByRole('button', { name: 'Удалить файл ' + source, exact: true });
  const button = await remove.elementHandle();
  // The narrow drawer covers the header. Dismiss it before switching languages.
  await remove.press('Escape');
  await page.locator('#drawer-backdrop').waitFor({ state: 'hidden' });
  const language = page.locator('#header-utilities .language-switch');
  await language.click();
  assert.equal(await button.textContent(), 'Delete');
  assert.equal(await button.getAttribute('aria-label'), 'Delete file ' + source);
  await language.click();
  assert.equal(await button.textContent(), 'Удалить');
  assert.equal(await button.getAttribute('aria-label'), 'Удалить файл ' + source);
  assert.ok(await button.evaluate(el => el.isConnected));
  await toggle.click();
  await remove.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Удалить файл?' });
  await dialog.getByText(source, { exact: false }).waitFor();
  const cancel = dialog.getByRole('button', { name: 'Отмена', exact: true });
  assert.equal(await cancel.evaluate(button => button === document.activeElement), true);
  await cancel.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await remove.evaluate(button => button === document.activeElement), true);
  await data.getByRole('button', { name: 'Монтаж', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
  if (process.env.TECTUM_UI_QA_DIR) await page.screenshot({ path: join(process.env.TECTUM_UI_QA_DIR, 'data-800.png') });
  await remove.click();
  if (process.env.TECTUM_UI_QA_DIR) await page.screenshot({ path: join(process.env.TECTUM_UI_QA_DIR, 'delete-800.png') });
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).click();
  await data.getByText('Загруженных файлов нет.', { exact: true }).waitFor();
  assert.equal(await data.getByText(source, { exact: true }).count(), 0);
  const newImport = data.getByRole('button', { name: 'Импорт Excel', exact: true });
  assert.equal(await newImport.evaluate(button => button === document.activeElement), true);
  await page.reload();
  if (!await data.isVisible()) await toggle.click();
  await data.getByText('Загруженных файлов нет.', { exact: true }).waitFor();
});

async function verifyPinnedDetails(t) {
  const directory = await mkdtemp(join(tmpdir(), 'portal-inspector-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(5000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  const cardTab = page.locator('#expand-detail');
  assert.equal(await page.locator('#detail-rail button:visible').count(), 1);
  assert.equal(await cardTab.getAttribute('aria-controls'), 'detail-panel');
  assert.equal(await page.locator('#project-rail [aria-controls="detail-panel"]').count(), 0);
  const panel = page.locator('#detail-panel');
  const scene = page.locator('#viewer');
  await page.getByRole('button', { name: 'Поиск', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Поиск', exact: true }).fill('EQ4_RISER');
  await page.getByRole('button', { name: 'EQ4_RISER', exact: true }).click();
  await panel.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();

  await page.getByRole('checkbox', { name: 'Выбрать тег EQ4_RISER', exact: true }).check();
  await panel.getByRole('button', { name: 'Сохранить в набор', exact: true }).waitFor();
  await panel.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Окрасить выборку', exact: true }).waitFor();
  assert.equal(await panel.locator('#detail-content').evaluate(el => el.firstElementChild.id), 'selection-panel');
  await cardTab.press('Enter');
  await panel.waitFor({state:'hidden'});
  await cardTab.press('Enter');
  await panel.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Сохранить в набор', exact: true }).waitFor();
  const sceneWidth = (await scene.boundingBox()).width;
  await panel.getByRole('button', { name: 'Закрепить правую панель', exact: true }).click();
  assert.ok((await scene.boundingBox()).width < sceneWidth);
  assert.equal(await cardTab.getAttribute('aria-expanded'), 'true');
  await page.reload();
  await panel.getByRole('heading', { name: 'Карточка и выбор', exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Открепить правую панель', exact: true }).getAttribute('aria-pressed'), 'true');

  return {page, panel, cardTab};
}

test('desktop rail opens tag and selection together and retains pinning', {timeout:35000}, async t => {
  const {page, panel, cardTab} = await verifyPinnedDetails(t);
  await panel.getByRole('heading', { name: 'Карточка и выбор', exact: true }).waitFor();
  await page.locator('#catalog-content-tree').waitFor();
  await page.locator('#toggle-detail').click();
  await panel.waitFor({state:'hidden'});
  assert.ok(await cardTab.evaluate(el => document.activeElement === el));
});

test('Narrow window keeps the pinned details available after switching layouts', {timeout:35000}, async t => {
  const {page, panel, cardTab} = await verifyPinnedDetails(t);
  await page.setViewportSize({ width: 800, height: 768 });
  // The heading survives the resize. Wait for the layout controller, not the old heading.
  await page.locator('html.compact-ui .workspace.compact-ui').waitFor();
  await panel.getByRole('heading', { name: 'Карточка и выбор', exact: true }).waitFor();
  assert.equal(await panel.locator('#pin-detail').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
  // 1024 × 768 desktop at 200% scale.
  await page.setViewportSize({ width: 512, height: 384 });
  await panel.waitFor({ state: 'hidden' });
  await cardTab.click();
  await panel.getByRole('heading', { name: 'Карточка и выбор', exact: true }).waitFor();
  await page.getByRole('button', { name: '3D-сцена', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 512);
  await page.setViewportSize({ width: 1360, height: 860 });
  await panel.getByRole('heading', { name: 'Карточка и выбор', exact: true }).waitFor();
  assert.equal(await panel.locator('#pin-detail').getAttribute('aria-pressed'), 'true');
});

test('changing a project search never offers unranked registry rows', { timeout: 40000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'project-search-'));
  const app = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  await page.goto(app.url);
  await page.getByText(/^(Model loaded|Модель загружена)$/).waitFor();
  await page.getByRole('button', { name: /^(Search|Поиск)$/ }).click();
  const search = page.locator('#search');
  await search.click();
  for (const code of ['EQ4_RISER', 'V3_NE_HI', 'EQ4_RISER']) {
    await page.keyboard.press('Control+a');
    await page.keyboard.type(code);
    // A slow browser may already have finished. Only fully ranked rows
    // for this query can be selectable, even during the debounce.
    const rows = page.locator('#tag-tree .tag-row');
    for (const text of await rows.allTextContents()) {
      assert.ok(text.includes(code));
      assert.match(text, /exact code|точный код/i);
    }
    const hit = rows.filter({ hasText: code });
    await hit.getByText(/exact code|точный код/i).first().waitFor();
    assert.equal(await hit.count(), 1);
  }
});

test('project search labels registry hits and bulk-selects the linked geometry', { timeout: 40000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-project-search-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const source = await fetch(portal.url + '/api/excel-import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Лист проверки', source: 'search.xlsx', sheet: 'Реестр', headerRow: 1, tagColumn: 0,
      headers: ['Тег', 'Примечание'],
      rows: [['EQ4_RISER', 'Общий запрос'], ['V3_NE_HI', 'Общий запрос'],
        ['PROJECT-ONLY-DATA', 'Общий запрос'], ['', 'Общий запрос, строка без тега'],
        ['1220-PV-001', 'Проверка точного кода'], ['1220-UP-001', 'Проверка похожего кода'],
        ['P-001', 'Ведущий ноль'], ['P-01', 'Отдельный тег']]
    })
  });
  assert.equal(source.status, 201);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(5000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Поиск', exact: true }).click();
  const pane = page.getByRole('region', { name: 'Поиск', exact: true });
  const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
  await search.fill('1220‑PV‑001');
  await pane.locator('.tag-row').filter({ hasText: '1220-PV-001' }).getByText('Тег · точный код').waitFor();
  assert.equal(await pane.locator('.tag-row').count(), 1);
  for (const code of ['P-001', 'P-01']) {
    await search.fill(code);
    const hit = pane.locator('.tag-row').filter({ has: page.getByRole('button', { name: code, exact: true }) });
    await hit.getByText('Тег · точный код').waitFor();
    assert.equal(await pane.getByText('Тег · точный код', { exact: true }).count(), 1);
  }
  await search.fill('1120-UP-001');
  await pane.locator('#project-similar-search-results').getByRole('button', { name: /1220-UP-001/ }).first().waitFor();
  assert.equal(await pane.locator('.tag-row').count(), 0);
  assert.equal(await pane.locator('#search-highlight-all').isDisabled(), true);
  await page.getByRole('searchbox', { name: 'Поиск', exact: true }).fill('Общий запрос');
  await pane.locator('.tag-row').filter({ hasText: 'PROJECT-ONLY-DATA' }).getByText('Без 3D', { exact: true }).waitFor();
  await pane.locator('.tag-row').filter({ hasText: 'EQ4_RISER' }).getByText('С 3D', { exact: true }).waitFor();
  await pane.getByRole('button', { name: /Лист проверки · строка 5/ }).waitFor();
  await pane.getByRole('button', { name: /строка 5.*search.xlsx.*Реестр.*B5.*Примечание/ }).waitFor();
  await page.locator('#project-search-actions summary').click();
  await pane.getByRole('button', { name: 'Подсветить все', exact: true }).click();
  await page.locator('#selection-status').getByText('Подсвечено 2 из 2').waitFor();
  await page.locator('#project-search-actions summary').click();
  await pane.getByRole('button', { name: 'Изолировать найденные', exact: true }).click();
  await page.getByText('В кадре 2 объекта', { exact: true }).waitFor();
  await pane.getByRole('button', { name: /Лист проверки · строка 5/ }).click();
  await page.locator('#excel-tables-panel tbody tr[aria-current="true"]').getByText('Общий запрос, строка без тега').waitFor();
  const model = await fetch(portal.url + '/api/models', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-model-name': 'extra-search.nwd' },
    body: await readFile(new URL('./fixtures/native-sample.nwc', import.meta.url))
  });
  assert.equal(model.status, 201);
  await page.reload();
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  const railSearch = page.getByRole('button', { name: 'Поиск', exact: true });
  await railSearch.click();
  await page.getByRole('searchbox', { name: 'Поиск', exact: true }).fill('TestPlant');
  const native = pane.locator('#project-index-search-results [data-nwd-hit]').filter({ hasText: 'TestPlant' }).first();
  await native.waitFor({ timeout: 18000 });
  assert.equal(await pane.locator('#tag-tree .nwd-row').count(), 0, 'the result is available before the NWD layer opens');
  await native.click();
  await page.locator('#tag-card').getByRole('heading', { name: 'TestPlant', exact: true }).waitFor();
  await page.locator('#selection-status').getByText('Подсвечено 1 из 1').waitFor();
});

test('search combines text, filters and any or all conditions, and restores saved searches in a narrow window', { timeout: 45000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-advanced-search-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(5000);
  const openSearch = () => page.getByRole('button', { name: 'Поиск', exact: true }).click();
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await openSearch();
  const pane = page.getByRole('region', { name: 'Поиск', exact: true });
  const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
  await pane.locator('.search-options > summary').click();
  await pane.getByText('Фильтры', { exact: true }).click();
  await pane.getByLabel('Геометрия', { exact: true }).selectOption('linked');
  await pane.getByRole('button', { name: 'Условия', exact: true }).click();
  const rules = page.getByRole('dialog', { name: 'Условия выборки' });
  await rules.getByLabel('Поле условия 1').selectOption('code');
  await rules.getByLabel('Значение условия 1').fill('EQ4_RISER');
  await rules.getByRole('button', { name: 'Добавить условие' }).click();
  await rules.getByLabel('Поле условия 2').selectOption('code');
  await rules.getByLabel('Значение условия 2').fill('V3_NE_HI');
  await rules.getByRole('button', { name: 'Применить', exact: true }).click();
  await pane.getByText('Теги не найдены.', { exact: true }).waitFor();
  await pane.getByRole('button', { name: 'Условия', exact: true }).click();
  await rules.getByLabel('Совпадение').selectOption('any');
  await rules.getByRole('button', { name: 'Применить', exact: true }).click();
  await pane.getByRole('button', { name: 'V3_NE_HI', exact: true }).waitFor();
  await search.fill('EQ4');
  await pane.getByRole('button', { name: 'EQ4_RISER', exact: true }).waitFor();
  assert.equal(await pane.getByRole('button', { name: 'V3_NE_HI', exact: true }).count(), 0);
  await page.locator('#search-save-set').click();
  await page.locator('#set-name').fill('EQ4 после фильтра');
  await page.locator('#submit-set').click();
  await page.locator('#set-dialog').waitFor({state:'hidden'});
  const filteredSet = (await (await page.request.get(portal.url + '/api/tag-sets')).json()).sets[0];
  assert.ok(filteredSet.codes.includes('EQ4_RISER'));
  assert.ok(!filteredSet.codes.includes('V3_NE_HI'));
  await pane.getByRole('button', { name: 'Сохранить условия', exact: true }).click();
  const save = page.getByRole('dialog', { name: 'Сохранить поиск', exact: true });
  await save.getByLabel('Название поиска').fill('Узлы EQ4');
  await save.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await pane.getByRole('button', { name: 'Узлы EQ4', exact: true }).waitFor();

  await page.setViewportSize({ width: 800, height: 768 });
  await page.reload();
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await openSearch();
  await pane.locator('.search-options > summary').click();
  await pane.getByText('Сохранённые поиски', { exact: true }).click();
  await pane.getByRole('button', { name: 'Узлы EQ4', exact: true }).click();
  assert.equal(await search.inputValue(), 'EQ4');
  await pane.getByRole('button', { name: 'Снять фильтр Геометрия — С 3D', exact: true }).waitFor();
  assert.equal(await pane.locator('.catalog-scroll').evaluate(el => el.scrollWidth),
    await pane.locator('.catalog-scroll').evaluate(el => el.clientWidth));
  await pane.getByRole('button', { name: 'EQ4_RISER', exact: true }).click();
  await page.locator('#selection-status').getByText('Подсвечено 1 из 1').waitFor();
  await page.locator('#selection-status').click();
  await page.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();
});

test('NWD tree keeps a model root, deep indentation and every paged sibling', { timeout: 35000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nwd-tree-browser-'));
  let portal;
  let browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(5000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await page.setInputFiles('#ifc-upload-input', {
    name: 'Hierarchy.nwd', mimeType: 'application/octet-stream',
    buffer: nwdWithProperties({ extraLevels: 11, extraLeaves: 205 }),
  });
  const tree = page.locator('#tag-tree');
  const root = tree.getByRole('button', { name: 'Hierarchy.nwd', exact: true });
  assert.equal(await root.getAttribute('aria-expanded'), 'true');
  await root.click();
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor({ state: 'hidden' });
  await root.click();
  await tree.getByRole('button', { name: 'Развернуть TestPlant', exact: true }).click();
  for (let depth = 1; depth <= 11; depth++) {
    await tree.getByRole('button', { name: 'Развернуть Group ' + depth, exact: true }).click();
  }
  const group10 = tree.getByRole('button', { name: 'Group 10', exact: true });
  const group11 = tree.getByRole('button', { name: 'Group 11', exact: true });
  assert.ok((await group11.boundingBox()).x > (await group10.boundingBox()).x, 'Indents still grow past level eight');
  const children = group11.locator('xpath=ancestor::*[@data-nwd-id][1]').locator(':scope > .nwd-children');
  await children.getByRole('button', { name: 'Показать ещё' }).waitFor();
  assert.equal(await children.locator(':scope > [data-nwd-id]').count(), 200);
  await children.getByRole('button', { name: 'Показать ещё' }).click();
  await children.getByRole('button', { name: 'Element 205', exact: true }).waitFor();
  assert.equal(await children.locator(':scope > [data-nwd-id]').count(), 206);
  assert.equal(await children.getByRole('button', { name: 'Repeated name', exact: true }).count(), 2);
  assert.deepEqual(await children.locator(':scope > [data-nwd-id] > .nwd-row .nwd-name').allTextContents(),
    ['V-101', 'Repeated name', 'Repeated name', ...Array.from({ length: 203 }, (_, index) => 'Element ' + (index + 3))]);
  await page.setViewportSize({ width: 800, height: 768 });
  await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Дерево', exact: true }).click();
  const nameWidth = await children.getByRole('button', { name: 'V-101', exact: true }).evaluate(button => button.clientWidth);
  assert.ok(nameWidth >= 120, 'Deep names keep usable width on a narrow window');
  const body = tree.locator('.nwd-section').filter({
    has: page.getByRole('button', { name: 'Hierarchy.nwd', exact: true })
  }).locator('.nwd-model-body');
  assert.ok(await body.evaluate(el => el.scrollWidth > el.clientWidth));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
});

async function openCatalogPage(t) {
  const directory = await mkdtemp(join(tmpdir(), 'portal-catalog-tabs-'));
  let portal;
  let browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(5000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  return page;
}

test('desktop rail opens every section directly and preserves search', { timeout: 30000 }, async (t) => {
  const page = await openCatalogPage(t);
  const rail = page.getByRole('navigation', { name: 'Панели EDWall-3D' });
  const tree = rail.getByRole('button', { name: 'Дерево', exact: true });
  const buttons = rail.locator('button:visible');
  assert.deepEqual(await buttons.evaluateAll(items => items.map(el => el.getAttribute('aria-label'))),
    ['Дерево', 'Данные', 'Поиск', 'Связи', 'Наборы', 'Инструменты модели', 'Сеть']);
  assert.equal(await rail.locator('button:visible svg').count(), 7);
  assert.equal(await page.locator('.workspace > .catalog-rail:visible').count(), 2);
  assert.equal(await page.locator('#detail-rail button:visible').count(), 1);
  assert.equal(await page.locator('.portal-header input[type=search]').count(), 0);
  await rail.getByRole('button', { name: 'Связи', exact: true }).click();
  const links = page.getByRole('region', { name: 'Связи с моделью' });
  await links.waitFor();
  assert.equal(await links.getByRole('button', { name: 'Ревизии NWD' }).count(), 0);
  await tree.click();
  const searchSection = page.getByRole('button', { name: 'Поиск', exact: true });
  const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
  assert.equal(await tree.getAttribute('aria-expanded'), 'true');
  const treeBody = page.getByRole('region', { name: 'Состав модели', exact: true });
  const side = await rail.boundingBox();
  assert.ok(side.width < 90 && side.height > 500);
  assert.ok((await treeBody.boundingBox()).x >= side.x + side.width);
  assert.ok(await rail.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await treeBody.getByRole('heading', { name: 'Состав модели', exact: true }).waitFor();
  await treeBody.getByRole('combobox', { name: 'Фильтр по атрибуту', exact: true }).waitFor();
  assert.equal(await treeBody.locator('.catalog-scroll > :not(#tag-tree,#tree-models,#model-tree-filter)').count(), 0);
  assert.equal(await search.isVisible(), false);
  await rail.getByRole('button', { name: 'Данные', exact: true }).press('ArrowDown');
  assert.equal(await searchSection.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await searchSection.getAttribute('aria-expanded'), 'true');
  assert.equal(await tree.getAttribute('aria-expanded'), 'false');
  const searchBody = page.getByRole('region', { name: 'Поиск', exact: true });
  assert.ok(await searchBody.locator('#search').isVisible());
  assert.ok(await search.evaluate(el => document.activeElement === el));
  await searchBody.locator('.search-options > summary').click();
  await searchBody.getByText('Фильтры', { exact: true }).click();
  await searchBody.getByRole('combobox', { name: 'Геометрия', exact: true }).waitFor();
  await searchBody.getByText('Фильтры', { exact: true }).click();
  await searchBody.getByRole('button', { name: 'Условия', exact: true }).click();
  await page.getByRole('dialog', { name: 'Условия выборки' }).getByRole('button', { name: 'Отмена' }).click();
  await search.fill('EQ4_RISER');
  await page.getByRole('button', { name: 'EQ4_RISER', exact: true }).waitFor();
  await tree.click();
  await treeBody.locator('.model-hierarchy .nwd-model-toggle').waitFor();
  await searchSection.click();
  assert.equal(await search.inputValue(), 'EQ4_RISER');
  await searchSection.click();
  assert.equal(await search.isVisible(), false);
  await page.locator('#catalog-panel').waitFor({ state: 'hidden' });
  await rail.waitFor();
  await rail.getByRole('button', { name: 'Наборы', exact: true }).click();
  await page.getByRole('region', { name: 'Наборы' }).getByText('Сохранённые наборы').waitFor();
  await rail.getByRole('button', { name: 'Данные', exact: true }).click();
  await page.getByRole('button', { name: 'Импорт Excel' }).waitFor();
  await rail.getByRole('button', { name: 'Инструменты модели', exact: true }).click();
  const modelPanel = page.getByRole('region', { name: 'Файлы моделей', exact: true });
  const upload = modelPanel.getByRole('button', { name: 'Загрузить IFC', exact:true });
  assert.equal(await modelPanel.locator('[data-model-upload]').count(),3);
  assert.equal(await modelPanel.locator('#audit-open').isVisible(),true);
  assert.equal(await modelPanel.locator('#nwd-revisions-open').isVisible(),false);
  for (const [format, extensions] of [['IFC','.ifc'],['RVM','.rvm,.att'],['NWD','.nwd,.nwf,.nwc']]) {
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),
      modelPanel.getByRole('button',{name:'Загрузить '+format,exact:true}).click()]);
    assert.equal(await picker.element().getAttribute('accept'),extensions);
    assert.ok(picker.isMultiple());
    await picker.setFiles([]);
  }
  const opacity = modelPanel.getByRole('slider');
  await upload.waitFor();
  await page.locator('#catalog-resize').press('Home');
  const fits = await modelPanel.evaluate(panel => {
    const scroll = panel.querySelector('.catalog-scroll');
    const right = scroll.getBoundingClientRect().left + scroll.clientWidth;
    return scroll.scrollWidth <= scroll.clientWidth &&
      [...panel.querySelectorAll('#ifc-upload-btn, .model-fed-item, .model-fed-opacity input')]
        .every(control => control.getBoundingClientRect().right <= right + 1);
  });
  assert.ok(fits, 'The model controls fit without horizontal scrolling at the minimum panel width.');
  await opacity.press('Home');
  assert.equal(await opacity.inputValue(), '15');
  await modelPanel.getByText('15%', { exact: true }).waitFor();
  await rail.getByRole('button', { name: 'Сеть', exact: true }).click();
  const backup = page.getByRole('region', { name: 'Сеть' })
    .getByRole('link', { name: 'Скачать резервную копию (.zip)', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download'), backup.click()]);
  const archive = await JSZip.loadAsync(await readFile(await download.path()), {checkCRC32:true});
  assert.ok(JSON.parse(await archive.file('backup-info.json').async('text')).generation.id);
  assert.equal(await page.getByLabel('Стены и перекрытия').count(), 0);

  const cardTab = page.getByRole('button', { name: 'Карточка и выбор', exact: true });
  assert.ok((await cardTab.boundingBox()).x > 1250);
  await rail.locator('#catalog-toggle-network').press('ArrowDown');
  assert.ok(await tree.evaluate(el => document.activeElement === el));
  await cardTab.click();
  await page.locator('#detail-panel').waitFor();
  assert.equal(await cardTab.getAttribute('aria-expanded'), 'true');
  await cardTab.click();
  await page.locator('#detail-panel').waitFor({ state: 'hidden' });
});

test('Panel in a zoomed desktop window keeps search and the model accessible', { timeout: 30000 }, async t => {
  const page = await openCatalogPage(t);
  const tree = page.locator('#catalog-toggle-tree');
  const treeBody = page.locator('#catalog-pane-tree');
  const searchSection = page.locator('#catalog-toggle-search');
  const search = page.locator('#search');
  await page.setViewportSize({ width: 512, height: 384 });
  await searchSection.click();
  await search.waitFor();
  assert.ok((await page.locator('#catalog-panel').boundingBox()).width > 350);
  assert.ok((await searchSection.boundingBox()).y > (await search.boundingBox()).y);
  await tree.click();
  await treeBody.getByRole('button', { name: 'Закрыть панель' }).click();
  await page.locator('#catalog-panel').waitFor({ state: 'hidden' });
  await page.locator('#mobile-bar [data-sheet="detail"]').click();
  await page.locator('#detail-panel').waitFor();
});

test('project switch keeps demo tags out of a new NWD project in wide and narrow desktop windows', { timeout: 45000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-project-ui-'));
  let portal;
  let browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const activeProject = page.getByRole('combobox', { name: 'Проект', exact: true });
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await activeProject.selectOption({ label: 'Новый проект…' });
  const dialog = page.getByRole('dialog', { name: 'Новый проект' });
  await dialog.getByRole('textbox', { name: 'Название проекта' }).fill('Площадка NWD');
  await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
  await page.waitForURL(/\/projects\//);
  await page.getByText('Нет модели', { exact: true }).waitFor();
  await page.setInputFiles('#ifc-upload-input', {
    name: 'plant.nwd', mimeType: 'application/octet-stream',
    buffer: await readFile(new URL('./fixtures/native-sample.nwc', import.meta.url)),
  });
  const tree = page.locator('#tag-tree');
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  assert.equal(await tree.getByText('Клапаны', { exact: true }).count(), 0);
  await page.reload();
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();

  await page.setViewportSize({ width: 800, height: 768 });
  await page.waitForFunction(() => document.documentElement.classList.contains('compact-ui'));
  assert.equal(await activeProject.isVisible(), true);
  assert.equal(await page.locator('.portal-header').evaluate((header) => header.scrollWidth <= header.clientWidth), true);
  await activeProject.selectOption('/');
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  assert.equal(await tree.getByRole('button', { name: 'TestPlant', exact: true }).count(), 0);
  await tree.locator('.model-hierarchy .nwd-model-toggle').waitFor({ state: 'attached' });
  await activeProject.selectOption({ label: 'Площадка NWD' });
  await page.waitForURL(/\/projects\//);
  const projectUrl = page.url();
  await activeProject.selectOption({ label: 'Удалить этот проект…' });
  const confirmation = page.getByRole('dialog', { name: 'Удалить проект?' });
  await confirmation.getByText(/Площадка NWD/).waitFor();
  await confirmation.getByRole('button', { name: 'Отмена', exact: true }).click();
  assert.equal(page.url(), projectUrl);
  await activeProject.selectOption({ label: 'Удалить этот проект…' });
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click();
  await page.waitForURL(portal.url + '/');
  await activeProject.waitFor();
  assert.equal(await activeProject.locator('option').filter({ hasText: 'Площадка NWD' }).count(), 0);
  assert.equal((await page.request.get(projectUrl + '/api/tags')).status(), 404);
});

test('NWD restores an empty scene from its cached index and rebuilds it when model bytes change', { timeout: 45000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'nwd-budget-browser-'));
  let portal;
  let browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  const { path } = await (await fetch(portal.url + '/api/projects', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'NWD без геометрии' })
  })).json();
  browser = await chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ locale: 'ru-RU' });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  await page.addInitScript(() => {
    window.nwdLoads = [];
    window.nwdStages = [];
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args) {
      const { type, payload } = args[0] || {};
      if (type === 'nwLoad') window.nwdLoads.push(payload);
      if (type === 'nwOpen') {
        const onProgress = ({ data }) => {
          if (data.id !== args[0].id) return;
          if (data.progress) window.nwdStages.push(data.progress.message);
          else this.removeEventListener('message', onProgress);
        };
        this.addEventListener('message', onProgress);
      }
      return postMessage.apply(this, args);
    };
  });
  await page.goto(portal.url + path);
  await page.getByText('Нет модели', { exact: true }).waitFor();
  await page.setInputFiles('#ifc-upload-input', {
    name: 'native-sample.nwd', mimeType: 'application/octet-stream',
    buffer: await readFile(new URL('./fixtures/native-sample.nwc', import.meta.url)),
  });
  const tree = page.locator('#tag-tree');
  await tree.getByRole('button', { name: 'TestPlant', exact: true }).waitFor();
  const enableBranch = tree.getByRole('button', { name: 'Включить ветку TestPlant', exact: true });
  assert.equal(await enableBranch.count(), 1);
  assert.deepEqual(await page.evaluate(() => window.nwdLoads), []);
  await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
  await enableBranch.click();
  await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
  const [branch] = await page.evaluate(() => window.nwdLoads);
  assert.ok(branch.subtree > 0);
  assert.equal(branch.triangleCap, 5000000);

  const checked = tree.getByRole('checkbox', { name: 'Добавить в выборку TestPlant', exact: true });
  await checked.check();
  await page.reload();
  await checked.waitFor();
  await page.waitForFunction(() => document.querySelector('#tag-tree input[aria-label="Добавить в выборку TestPlant"]')?.checked);
  await enableBranch.waitFor();
  await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nwdLoads), []);
  const cacheHit = 'Сохранённый индекс Navisworks загружен.';
  assert.ok((await page.evaluate(() => window.nwdStages)).includes(cacheHit));
  await enableBranch.click();
  await page.getByText('В кадре 1 объект', { exact: true }).waitFor();

  // The same URL now returns different bytes and a different hierarchy.
  await page.route(/\/api\/models\/\d+\/file(?:\?|$)/, (route) => route.fulfill({
    contentType: 'application/octet-stream', body: nwdWithProperties({ linkedBranchDepth: 1 }),
  }));
  await page.reload();
  await tree.getByRole('button', { name: 'Linked group 1', exact: true }).waitFor();
  const revisionStages = await page.evaluate(() => window.nwdStages);
  assert.ok(revisionStages.includes('Скан контейнера…'));
  assert.ok(!revisionStages.includes(cacheHit));
  await page.getByText('В кадре 0 объектов', { exact: true }).waitFor();
});

test('browser connects 3D, Excel, rule sets and saved views', { timeout: 90000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-tag-browser-'));
  let portal;
  let browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  browser = await chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1360, height: 860 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const openSection = async (name) => {
    const control = page.getByRole('button', { name, exact: true });
    if (await control.getAttribute('aria-expanded') === 'false') await control.click();
  };
  const search = page.getByRole('searchbox', { name: 'Поиск', exact: true });
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  const externalRequests = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(portal.url) && !url.startsWith('blob:' + portal.url) && !url.startsWith('data:')) {
      externalRequests.push(url);
    }
  });

  const initial = await page.goto(portal.url);
  assert.equal(initial.status(), 200, 'The built portal should be served by the local HTTP server.');
  await page.locator('#viewer canvas').waitFor({ timeout: 20000 });
  await page.getByText('Модель загружена').waitFor({ timeout: 20000 });
  const header = page.locator('.portal-header');
  assert.doesNotMatch(await header.textContent(), /Реестр IFC|Управление проектом|Проект EPC/);
  await openSection('Поиск');
  assert.equal(await search.isVisible(), true);
  assert.equal(await page.locator('#ai-search-form, [data-search-mode]').count(), 0);
  await openSection('Данные');
  assert.equal(await page.getByRole('button', { name: 'Импорт Excel', exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Таблицы Excel', exact: true }).count(), 0);
  await page.setViewportSize({ width: 800, height: 768 });
  await page.waitForFunction(() => document.documentElement.classList.contains('compact-ui'));
  assert.doesNotMatch(await header.textContent(), /Реестр IFC|Управление проектом|Проект EPC/);
  assert.equal(await page.locator('.portal-header').evaluate((header) => header.scrollWidth <= header.clientWidth), true);
  const narrowViewer = await page.locator('#viewer canvas').boundingBox();
  assert.ok(narrowViewer.y < 540 && narrowViewer.height > 230, 'The window should show the model without scrolling past the controls.');
  assert.equal(await page.getByRole('button', { name: 'Режим показа', exact: true }).isVisible(), false);
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.locator('.workspace:not(.compact-ui)').waitFor();
  const selectValves = async () => {
    await openSection('Дерево');
    await page.locator('#model-filter-field').selectOption('category');
    await page.locator('#model-filter-value').fill('Клапаны');
    await page.getByRole('button', { name: 'Применить фильтр' }).click();
    await page.locator('#tag-tree').getByRole('button', { name: 'EDWall-3D Lab', exact: true }).click();
  };
  await selectValves();
  await page.getByText('Подсвечено 8 из 8').waitFor();
  await page.locator('#scene-quick-isolate').click();
  await page.getByText('В кадре 8 объектов').waitFor();

  const canvas = page.locator('#viewer canvas');
  const bounds = await canvas.boundingBox();
  let hit;
  for (let y = 92; y < bounds.height - 65 && !hit; y += 18) {
    for (let x = 40; x < bounds.width - 40; x += 18) {
      await page.mouse.move(bounds.x + x, bounds.y + y);
      // The viewer defers hover picking by up to 30 ms between pointer moves.
      // Wait for this point's cursor instead of reading the preceding point's.
      await page.waitForTimeout(40);
      if (await canvas.evaluate((element) => element.style.cursor === 'pointer')) {
        hit = { x, y };
        break;
      }
    }
  }
  assert.ok(hit, 'The isolated group must have clickable geometry.');
  const reverse = page.waitForResponse((response) => response.url().includes('/api/geometry/'));
  await canvas.click({ position: hit });
  const { code } = await (await reverse).json();
  assert.match(code, /^V3_/);
  await page.getByRole('heading', { name: code, exact: true }).waitFor();
  await page.locator('#tag-card').getByText('Свойства модели', { exact: true }).click();
  await page.locator('#tag-card details.card-options[open]').getByText('IfcValve', { exact: true }).waitFor();

  await openSection('Поиск');
  await search.fill('EQ4_RISER');
  await page.getByRole('button', { name: 'EQ4_RISER', exact: true }).click();
  await page.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();
  await page.getByText('Подсвечено 1 из 1').waitFor();
  await page.getByRole('button', { name: 'Приблизить', exact: true }).click();

  await search.fill('');
  await selectValves();
  const isolate = page.locator('#scene-quick-isolate');
  await isolate.click();
  await openSection('Поиск');
  await search.fill('NO-SUCH-TAG');
  assert.equal(await page.locator('#shown-count').textContent(), 'В кадре 8 объектов');
  await page.locator('#object-actions > summary').click();
  await page.locator('#clear-scene-selection').click();
  await page.locator('#shown-count').getByText('В кадре 128 объектов', { exact: true }).waitFor();
  assert.equal(await page.locator('#isolate').getAttribute('aria-pressed'), 'false');

  await search.fill('V3_NE_HI');
  await openSection('Поиск');
  const first = page.getByRole('checkbox', { name: 'Выбрать тег V3_NE_HI', exact: true });
  await first.waitFor();
  await first.check();
  await openSection('Поиск');
  await search.fill('EQ4_RISER');
  await page.getByRole('checkbox', { name: 'Выбрать тег EQ4_RISER', exact: true }).check();
  await page.getByText('Подсвечено 2 из 2').waitFor();
  await page.getByRole('button', { name: 'EQ4_RISER', exact: true }).click();
  await page.getByRole('heading', { name: 'EQ4_RISER', exact: true }).waitFor();
  await page.getByText('Подсвечено 2 из 2').waitFor();
  if (!await page.locator('#detail-panel').isVisible()) await page.locator('#expand-detail').click();
  await page.locator('#selection-panel').getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название набора' }).fill('Узлы для показа');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const saved = page.getByRole('button', { name: 'Показать набор Узлы для показа', exact: true });
  await openSection('Наборы');
  await saved.waitFor();

  await page.reload();
  await page.getByText('Модель загружена').waitFor();
  await openSection('Наборы');
  await saved.click();
  await page.getByText('Подсвечено 2 из 2').waitFor();
  await isolate.click();
  await page.getByText('В кадре 2 объекта').waitFor();
  await openSection('Поиск');
  await search.fill('V3_NE_HI');
  await first.uncheck();
  await page.getByText('Подсвечено 1 из 1').waitFor();
  await page.getByRole('button', { name: 'Сохранить изменения', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название набора' }).fill('Уточнённый набор');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await openSection('Наборы');
  await page.getByRole('button', { name: 'Показать набор Уточнённый набор', exact: true }).waitFor();
  await page.reload();
  await openSection('Наборы');
  await page.getByRole('button', { name: 'Показать набор Уточнённый набор', exact: true }).click();
  await page.getByText('Подсвечено 1 из 1').waitFor();

  await openSection('Данные');
  const excelImport = page.getByRole('button', { name: 'Импорт Excel', exact: true });
  assert.equal(await excelImport.count(), 1, 'Excel-реестр должен загружаться прямо из портала.');
  await excelImport.click();
  const excelDialog = page.getByRole('dialog', { name: 'Импорт реестра из Excel', exact: true });
  await excelDialog.getByLabel('Файл Excel', { exact: true }).setInputFiles(fileURLToPath(new URL('./fixtures/registry.xlsx', import.meta.url)));
  await excelDialog.getByLabel('Лист', { exact: true }).selectOption({ label: 'Реестр' });
  await excelDialog.getByLabel('Строка заголовков', { exact: true }).fill('2');
  await excelDialog.getByLabel('Столбец с тегом', { exact: true }).selectOption('1');
  await excelDialog.locator('.excel-mapping > summary').click();
  await excelDialog.getByLabel('Поле для Зона (C)', { exact: true }).selectOption('module');
  await excelDialog.getByLabel('Поле для Наименование (F)', { exact: true }).selectOption('displayName');
  await excelDialog.getByLabel('Название источника', { exact: true }).fill('Реестр поездки');
  await excelDialog.getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
  await page.locator('#submit-set').click();
  await openSection('Наборы');
  await page.getByRole('button', { name: 'Показать набор Реестр поездки', exact: true }).waitFor();
  await page.getByText('Подсвечено 1 из 1').waitFor();
  await openSection('Поиск');
  await search.fill('NEW-007');
  await page.getByRole('button', { name: 'NEW-007', exact: true }).click();
  await page.getByRole('heading', { name: 'NEW-007', exact: true }).waitFor();
  await page.getByText('Запасной насос', { exact: true }).waitFor();
  await page.locator('#tag-card').getByText('Участок Б', { exact: true }).waitFor();
  await page.locator('#tag-card').getByText('В работе', { exact: true }).waitFor();
  await page.locator('#tag-card').getByText('Свойства модели', { exact: true }).click();
  await page.getByText('Связь отсутствует', { exact: true }).waitFor();
  await page.getByText('Подсвечено 1 из 1').waitFor();

  const tableButton = page.locator('#excel-library').getByRole('button', { name: 'Реестр', exact: true });
  await openSection('Данные');
  await tableButton.waitFor();
  assert.equal(await tableButton.count(), 1, 'Импортированный лист доступен для просмотра в портале.');
  await tableButton.click();
  const tableDialog = page.getByRole('region', { name: 'Таблицы Excel', exact: true });
  await tableDialog.getByRole('columnheader', { name: 'Позиция', exact: true }).waitFor();
  await tableDialog.getByText('Участок А', { exact: true }).waitFor();
  await tableDialog.getByRole('button', { name: 'Таблица и 3D', exact: true }).click();
  await tableDialog.getByRole('button', { name: 'Показать на модели V3_NE_HI', exact: true }).click();
  await tableDialog.waitFor({ state: 'visible' });
  assert.equal(await canvas.isVisible(), true);
  await page.getByRole('heading', { name: 'V3_NE_HI', exact: true }).waitFor();
  await page.getByText('Подсвечено 1 из 1').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('tag'), 'V3_NE_HI');
  await tableDialog.getByRole('button', { name: 'Открыть карточку NEW-007', exact: true }).click();
  await tableDialog.waitFor({ state: 'visible' });
  await page.getByRole('heading', { name: 'NEW-007', exact: true }).waitFor();
  await page.getByText('Для выборки нет связи с моделью', { exact: true }).waitFor();
  await openSection('Поиск');
  await search.fill('V3_NE_HI');
  await page.getByRole('button', { name: 'Выбрать группу Клапаны' }).click();
  await page.locator('#scene-quick-isolate').click();
  await page.getByText('В кадре 1 объект', { exact: true }).waitFor();
  const single = await canvas.boundingBox();
  await page.mouse.click(single.x + single.width / 2, single.y + single.height / 2);
  await page.getByRole('heading', { name: 'V3_NE_HI', exact: true }).waitFor();
  const highlightedRow = tableDialog.getByRole('row', { name: /V3_NE_HI/ });
  assert.equal(await highlightedRow.getAttribute('aria-current'), 'true');
  await tableDialog.getByRole('button', { name: 'Закрыть таблицу', exact: true }).click();

  await search.fill('В работе');
  await page.getByRole('button', { name: 'NEW-007', exact: true }).waitFor();
  await search.fill('');
  const options = page.locator('.search-options');
  if (!await options.evaluate(el => el.open)) await options.locator('summary').first().click();
  await page.locator('#search-conditions').click();
  const rules = page.getByRole('dialog', { name: 'Условия выборки', exact: true });
  await rules.getByLabel('Поле условия 1').selectOption('category');
  await rules.getByLabel('Значение условия 1').fill('Электрощиты');
  await rules.getByRole('button', { name: 'Применить', exact: true }).click();
  await page.getByRole('button', { name: 'EL201', exact: true }).waitFor();
  await page.getByRole('button', { name: 'EL202', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'NEW-007', exact: true }).count(), 0);
  if (!await page.locator('#project-search-actions details').evaluate(node => node.open)) {
    await page.locator('#project-search-actions summary').click();
  }
  await page.locator('#search-isolate-all').click();
  await page.getByText('В кадре 2 объекта', { exact: true }).waitFor();
  await page.locator('#search-conditions').click();
  await rules.getByLabel('Значение условия 1').fill('Клапаны');
  await rules.getByRole('button', { name: 'Применить', exact: true }).click();
  await page.locator('#exact-search-status').filter({ hasText: /Теги: 8 из/ }).waitFor();
  if (!await page.locator('#project-search-actions details').evaluate(node => node.open)) {
    await page.locator('#project-search-actions summary').click();
  }
  await page.locator('#search-highlight-all').click();
  await page.getByText('Подсвечено 8 из 8').waitFor();
  await page.locator('#selection-panel').getByRole('button', { name: 'Сохранить в набор', exact: true }).click();
  await page.getByRole('textbox', { name: 'Название набора' }).fill('Клапаны по фильтру');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const dynamicSet = page.getByRole('button', { name: 'Показать набор Клапаны по фильтру', exact: true });
  await openSection('Наборы');
  await dynamicSet.waitFor();
  await page.locator('#scene-quick-isolate').click();
  await page.getByText('В кадре 8 объектов').waitFor();

  async function saveView(name) {
    await page.locator('#scene-tools-menu > summary').click();
    await page.getByRole('button', { name: 'Сохранить вид', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Сохранить вид', exact: true });
    await dialog.getByRole('textbox', { name: 'Название вида', exact: true }).fill(name);
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  await saveView('Клапаны для показа');
  await page.reload();
  await page.getByText('Модель загружена').waitFor();
  await openSection('Наборы');
  await dynamicSet.click();
  await page.getByRole('button', { name: 'Сохранить изменения', exact: true }).waitFor();
  await page.getByText('Подсвечено 8 из 8').waitFor();
  await page.getByRole('button', { name: 'Открыть вид Клапаны для показа', exact: true }).click();
  await page.getByText('В кадре 8 объектов').waitFor();
  await saveView('Проверка ракурса');
  const { views } = await (await fetch(portal.url + '/api/views')).json();
  const firstView = views.find((view) => view.name === 'Клапаны для показа').state;
  const replayed = views.find((view) => view.name === 'Проверка ракурса').state;
  assert.equal(replayed.isolate, true);
  assert.equal(replayed.camera.near, firstView.camera.near);
  assert.deepEqual(replayed.codes, firstView.codes);
  for (const coordinate of ['position', 'target']) {
    firstView.camera[coordinate].forEach((value, i) =>
      assert.ok(Math.abs(value - replayed.camera[coordinate][i]) < 1e-6));
  }

  await openSection('Инструменты модели');
  const presentationButton = page.getByRole('button', { name: 'Режим показа', exact: true });
  await presentationButton.click();
  const manager = page.getByRole('dialog', { name: 'Режим показа', exact: true });
  await manager.getByLabel('Название сценария', { exact: true }).fill('Готовность');
  const viewChoice = manager.getByLabel('Вид для добавления', { exact: true });
  await viewChoice.selectOption({ label: 'Проверка ракурса' });
  await manager.getByRole('button', { name: 'Добавить вид', exact: true }).click();
  await viewChoice.selectOption({ label: 'Клапаны для показа' });
  await manager.getByRole('button', { name: 'Добавить вид', exact: true }).click();
  await manager.getByRole('button', { name: 'Сохранить сценарий', exact: true }).click();
  await manager.getByRole('button', { name: 'Начать показ', exact: true }).click();
  const player = page.getByRole('region', { name: 'Текущий показ', exact: true });
  await player.getByRole('heading', { name: 'Проверка ракурса', exact: true }).waitFor();
  const paintPresentation = player.getByRole('button', { name: 'Окрасить по статусу', exact: true });
  await paintPresentation.click();
  assert.equal(await paintPresentation.getAttribute('aria-pressed'), 'true');
  await player.getByRole('button', { name: 'Следующий вид', exact: true }).click();
  assert.equal(await paintPresentation.getAttribute('aria-pressed'), 'false');
  await player.getByRole('heading', { name: 'Клапаны для показа', exact: true }).waitFor();
  await player.getByRole('button', { name: 'Выйти из показа', exact: true }).click();
  await player.waitFor({ state: 'hidden' });
  await openSection('Наборы');
  await page.getByRole('button', { name: 'Начать показ Готовность', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Показать набор Реестр поездки', exact: true }).click();
  await page.getByRole('button', { name: 'Без 3D 1', exact: true }).click();
  const tagReport = page.getByRole('dialog', { name: 'Теги без 3D', exact: true });
  await tagReport.getByRole('button', { name: /NEW-007/ }).click();
  await page.getByRole('heading', { name: 'NEW-007', exact: true }).waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#cmd-palette-input').fill('Окрасить по статусу');
  await page.locator('#cmd-palette-input').press('Enter');
  const legend = page.getByRole('region', { name: 'Легенда статусов', exact: true });
  const ready = legend.getByRole('button', { name: 'Готов 1', exact: true });
  await ready.click();
  assert.equal(await ready.getAttribute('aria-pressed'), 'true');
  await ready.click();
  await openSection('Данные');
  // In the table-only layout the sheet can cover the entire WebGL canvas.
  const before = await canvas.screenshot();
  await tableButton.click();
  const sheetTag = tableDialog.getByRole('checkbox', { name: 'Отметить тег V3_NE_HI для окраски', exact: true });
  await sheetTag.check();
  await tableDialog.getByText('Окраска', { exact: true }).click();
  await tableDialog.getByRole('button', { name: 'Окрасить отмеченные (1)', exact: true }).click();
  const paint = page.getByRole('dialog', { name: 'Окраска модели', exact: true });
  await paint.getByLabel('Цвет', { exact: true }).fill('#a32fce');
  await paint.getByRole('button', { name: 'Применить цвет', exact: true }).click();
  await paint.waitFor({ state: 'hidden' });
  const { colors } = await (await fetch(portal.url + '/api/model-colors')).json();
  assert.deepEqual(colors, [{ code: 'V3_NE_HI', color: '#a32fce' }]);
  await tableDialog.getByRole("button", { name: "Закрыть таблицу", exact: true }).click();
  await tableDialog.waitFor({ state: "hidden" });
  // The write response can arrive before the next WebGL frame.
  let after = await canvas.screenshot();
  for (let frame = 0; frame < 6 && before.equals(after); frame++) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    after = await canvas.screenshot();
  }
  assert.notDeepEqual(after, before, 'The manual color must change the rendered model.');

  const goSelection = page.locator('#expand-detail');
  if (await goSelection.getAttribute('aria-expanded') !== 'true') await goSelection.click();
  await page.getByRole('button', { name: 'Окрасить выборку', exact: true }).click();
  await paint.getByLabel('Цвет', { exact: true }).fill('#245acc');
  await paint.getByRole('button', { name: 'Применить цвет', exact: true }).click();
  await paint.waitFor({ state: 'hidden' });
  assert.deepEqual((await (await fetch(portal.url + '/api/model-colors')).json()).colors, [
    { code: 'NEW-007', color: '#245acc' }, { code: 'V3_NE_HI', color: '#245acc' }
  ]);
  await page.getByText('Действия с тегом', { exact: true }).click();
  await page.getByRole('button', { name: 'Окрасить тег', exact: true }).click();
  await paint.getByRole('button', { name: 'Снять ручной цвет', exact: true }).click();
  await paint.waitFor({ state: 'hidden' });
  assert.deepEqual((await (await fetch(portal.url + '/api/model-colors')).json()).colors, [
    { code: 'V3_NE_HI', color: '#245acc' }
  ]);

  await openSection('Инструменты модели');
  await page.getByRole('button', { name: 'Аудит IFC', exact: true }).click();
  const audit = page.getByRole('dialog', { name: 'Аудит IFC', exact: true });
  const originalIFC = await readFile(new URL('../data/plant-room.ifc', import.meta.url), 'utf8');
  await audit.getByLabel('Ревизия A', { exact: true }).setInputFiles({
    name: 'original.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(originalIFC)
  });
  const revisedIFC = originalIFC.replace('2Demo00000000000000001', '2Demo00000000000000002');
  assert.notEqual(revisedIFC, originalIFC);
  await audit.getByLabel('Ревизия B', { exact: true }).setInputFiles({
    name: 'next.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(revisedIFC)
  });
  await audit.getByRole('button', { name: 'Сравнить ревизии', exact: true }).click();
  const valve = audit.getByRole('row').filter({has:page.getByText('V3_NW_LO', {exact:true})});
  // Original Name is "V3_NW_LO valve" with no IFC Tag. A changed ID
  // cannot be inferred from a prefix, even if ElementId happens to match.
  await valve.getByText('Нет в ревизии B', { exact: true }).waitFor();
  const exactIFC = revisedIFC.replace("'V3_NW_LO valve'", "'V3_NW_LO'");
  assert.notEqual(exactIFC, revisedIFC);
  await audit.getByLabel('Ревизия B', { exact: true }).setInputFiles({
    name: 'exact.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(exactIFC)
  });
  await audit.getByRole('button', { name: 'Сравнить ревизии', exact: true }).click();
  // The exact match also changed the IFC name, which is part of the property comparison.
  await valve.getByText('Изменился GlobalId · Изменились свойства', { exact: true }).waitFor();
  await valve.getByText('2Demo00000000000000002', { exact:true }).waitFor();
  await audit.getByRole('button', { name: 'Закрыть аудит', exact: true }).click();

  await page.setViewportSize({ width: 800, height: 768 });
  await page.getByRole('button', { name: 'Дерево', exact: true }).click();
  await openSection('Данные');
  await tableButton.click();
  await tableDialog.getByRole('columnheader', { name: 'Позиция', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
});

test('Desktop skips automatic links when link rules cannot be read', { timeout: 35000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'link-rules-'));
  const portal = await startPortal({port:0, dbPath:join(directory,'tags.sqlite')});
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive:true, force:true });
  });
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge'});
  t.after(()=>browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', serviceWorkers:'block'});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  let writes = 0, failures = 0;
  await page.route('**/api/tags', async route => {
    const response = await route.fetch();
    const body = await response.json();
    // Expose a tag whose text exactly matches a model name, but has no existing link.
    body.tags.push({...body.tags[0],code:'V3_NW_LO valve',geometryIds:[]});
    await route.fulfill({response,json:body});
  });
  await page.route('**/api/link-rules', route => {
    failures++;
    return route.fulfill({status:503,json:{error:'rules unavailable'}});
  });
  await page.route('**/api/geometry/apply-links', route => {
    writes++;
    return route.abort();
  });
  await page.goto(portal.url);
  await page.getByText(/Правила не прочитаны. Автоматическая привязка пропущена/).waitFor({timeout:15000});
  assert(failures > 0);
  assert.equal(writes,0);
});
