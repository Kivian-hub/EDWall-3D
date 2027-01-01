import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { buildWorkbookBytes } from '../core/excel/excel-export.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';
import { root, portableHtml } from './portable-fixtures.mjs';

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
    const page = await browser.newPage({ offline: true, locale: lang, viewport: { width: lang === 'ru' ? 800 : 1360, height: 840 } });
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
