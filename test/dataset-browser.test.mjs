import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';

test('Web imports a SQLite preview and indexes exact PDF and DOCX mentions', { timeout: 90_000 }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'portal-file-sources-'));
  const file = join(folder, 'preview.sqlite'), dbPath = join(folder, 'tags.sqlite');
  const sqlite = new DatabaseSync(file);
  sqlite.exec("CREATE TABLE source(tag TEXT, cost INTEGER); INSERT INTO source VALUES ('PV-001',35)");
  sqlite.close();
  const catalog = openCatalog(dbPath);
  catalog.importExcel({ name:'Теги', source:'test.xlsx', sheet:'Теги', headerRow:1, tagColumn:0,
    headers:['Тег'], rows:[['PV-001'],['PV-002']] });
  catalog.close();
  const portal = await startPortal({ port: 0, dbPath });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(async () => { await browser.close(); await portal.close(); await rm(folder, { recursive: true, force: true }); });
  const page = await browser.newPage({ locale: 'ru-RU' });
  await page.addInitScript(() => { try { localStorage.setItem('cadlink.language', 'ru'); } catch {} });
  await page.goto(portal.url);
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-open').click();
  await page.locator('#excel-file').setInputFiles(file);
  await page.locator('#excel-sheet option').filter({ hasText:'source' }).waitFor({ state:'attached' });
  assert.match(await page.locator('#excel-summary').innerText(), /1/);
  await page.locator('#excel-import-mode').selectOption('table-source');
  await page.locator('#excel-tag-column').selectOption('0');
  await page.locator('#excel-submit').click();
  await page.locator('#excel-table-filter').fill('PV-001');
  await page.locator('#excel-save-set').click();
  await page.locator('#set-name').fill('База');
  await page.locator('#submit-set').click();
  await page.locator('#set-dialog').waitFor({state:'hidden'});
  assert.deepEqual((await (await page.request.get(portal.url + '/api/tag-sets')).json()).sets[0].codes, ['PV-001']);
  await page.locator('#excel-tables-close').click();
  await page.locator('#documents-open').click();

  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>Replace PV-001 with PV-002.</w:t></w:r></w:p></w:body></w:document>');
  const pdf = new PDFDocument(), parts = [];
  const pdfBuffer = new Promise(resolve => {
    pdf.on('data', part => parts.push(part));
    pdf.on('end', () => resolve(Buffer.concat(parts)));
  });
  pdf.text('Replace PV-001 with PV-002.');
  pdf.end();
  for (const [name, buffer, mimeType] of [
    ['test.docx', await zip.generateAsync({ type:'nodebuffer' }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['test.pdf', await pdfBuffer, 'application/pdf']
  ]) {
    await page.locator('#documents-file').setInputFiles({ name, buffer, mimeType });
    await page.locator('#documents-submit').click();
    await page.locator('#documents-list button').filter({ hasText:name }).waitFor({ timeout: 35_000 });
    assert.match(await page.locator('#documents-status').innerText(), /Сохранена версия 1/);
  }
  const response = await page.request.get(portal.url + '/api/documents?tag=PV-001');
  const { mentions } = await response.json();
  assert.equal(mentions.length, 2);
  assert.equal(mentions.find(item => item.name === 'test.pdf').page, 1);
  assert.equal(mentions.find(item => item.name === 'test.docx').location, 'Абзац 1');
});

test('a planner joins sheets, selects a chart bar and returns to its source on a phone', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-dataset-ui-'));
  const dbPath = join(dir, 'tags.sqlite');
  const catalog = openCatalog(dbPath);
  catalog.importExcel({ name:'Поставка', source:'supply.xlsx', sheet:'Поставка', tagColumn:0, headerRow:1,
    headers:['Тег','План','Стоимость'], rows:[['V3_NE_HI','2025-01-02',80],['V3_NW_LO','2025-01-10',20],['X-0','',12]] });
  catalog.importExcel({ name:'Договоры', source:'contracts.xlsx', sheet:'Договоры', tagColumn:0, headerRow:1,
    headers:['Тег','Подрядчик'], rows:[['V3_NE_HI','Север'],['V3_NW_LO','Юг'],['X-0','Юг']] });
  catalog.close();
  const portal = await startPortal({ port:0, dbPath });
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge',args:['--enable-unsafe-swiftshader']});
  t.after(async () => { await browser.close(); await portal.close(); await rm(dir,{recursive:true,force:true}); });
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1400,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('cadlink.language', 'ru'); } catch {} });
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  await page.goto(portal.url);
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-library details[open]').first().getByRole('button').first().click();
  await page.getByRole('button', { name:'Фильтр столбца Тег' }).click();
  await page.locator('#excel-column-geometry').selectOption('missing');
  await page.locator('#excel-column-dialog').getByRole('button', { name:'Применить', exact:true }).click();
  await page.locator('#excel-sheet-table').getByText('X-0', { exact:true }).waitFor();
  await page.locator('#excel-save-set').click();
  await page.locator('#set-name').fill('Только без 3D');
  await page.locator('#submit-set').click();
  await page.locator('#set-dialog').waitFor({state:'hidden'});
  assert.deepEqual((await (await page.request.get(portal.url+'/api/tag-sets')).json()).sets[0].codes,['X-0']);
  await page.locator('#sheet-more > summary').click();
  await page.locator('#excel-mart').click();
  await page.getByText('Без подтверждённой геометрии', { exact:false }).waitFor();
  assert.ok(await page.locator('#ds-publish-fields input').count() >= 2);
  await page.locator('#ds-run').click();
  const fromSheet = page.locator('#ds-table tbody');
  await fromSheet.getByText('X-0', { exact:true }).first().waitFor();
  assert.doesNotMatch(await fromSheet.innerText(), /V3_NE_HI/);
  await page.locator('#dataset-close').click();
  await page.locator('#excel-clear-filters').click();
  await page.locator('#excel-layout-toggle').click();
  await page.locator('#sheet-more > summary').click();
  await page.locator('#excel-mart').click();
  const dialog = page.getByRole('dialog',{name:'Подготовка витрины Metabase'});
  await page.waitForFunction(() => document.querySelector('#dataset-status').textContent === '');
  if (!await dialog.getByLabel('Основная таблица').isVisible()) await dialog.locator('#dataset-config > summary').click();
  await dialog.getByLabel('Основная таблица').selectOption({label:'Поставка · supply.xlsx'});
  await dialog.getByLabel('Вторая таблица').selectOption({label:'Договоры · contracts.xlsx'});
  await dialog.locator('#ds-calc').selectOption('overdue');
  await dialog.locator('#ds-only').check();
  await dialog.getByLabel('Плановый срок').selectOption('L:B');
  await dialog.getByLabel('На дату',{exact:true}).fill('2025-02-01');
  await dialog.getByLabel('Группировка').selectOption('R:B');
  await dialog.getByRole('button',{name:'Проверить результат'}).click();
  const bar = dialog.getByRole('button',{name:/Север.*1/});
  await bar.click();
  await dialog.locator('#ds-chart button[aria-pressed=true]').waitFor();
  assert.match(await dialog.locator('tbody').innerText(),/V3_NE_HI/);
  assert.doesNotMatch(await dialog.locator('tbody').innerText(),/V3_NW_LO/);
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.documentElement.classList.contains('compact-ui'));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  if(process.env.DATASET_QA_DIR) await page.screenshot({path:join(process.env.DATASET_QA_DIR,'dataset-390.png')});
  await dialog.getByRole('button',{name:'Показать на модели'}).click();
  await page.locator('#selection-status').getByText('Подсвечено 1 из 1').waitFor();
  await page.locator('#dataset-scene-legend').getByText('Север · 1',{exact:true}).waitFor();
  assert.equal(await page.locator('#excel-tables-panel').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Вернуться к набору',exact:true}).count(),1);
  await page.locator('#catalog-return-source').click();
  await dialog.waitFor();
  await dialog.getByRole('button',{name:/Поставка.*2/}).first().click();
  await page.locator('#excel-sheet-table tr[data-row="2"][aria-current="true"]').waitFor();
  await page.getByRole('button',{name:'Вернуться к набору',exact:true}).click();
  await dialog.waitFor();
  assert.equal(await bar.getAttribute('aria-pressed'),'true');
  await dialog.getByText('Сохранение и версии',{exact:true}).click();
  await dialog.getByLabel('Название витрины').fill('Просроченные поставки');
  await dialog.getByRole('button',{name:'Сохранить витрину'}).click();
  await dialog.getByText('Витрина сохранена.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Зафиксировать версию'}).click();
  await dialog.getByRole('link',{name:'Ссылка на снимок'}).waitFor();
  assert.match(await dialog.getByRole('link',{name:'Ссылка на снимок'}).getAttribute('href'),/asOf=/);
  assert.equal(await dialog.getByRole('button',{name:'Показать на модели'}).isDisabled(),true);
  assert.match(await dialog.locator('#ds-warnings').innerText(),/ревизий NWD/);
  assert.deepEqual(errors,[]);
});

test('a published snapshot link opens its exact row beyond the first page', async t => {
  const dir=await mkdtemp(join(tmpdir(),'portal-snapshot-link-')), dbPath=join(dir,'tags.sqlite');
  const catalog=openCatalog(dbPath);
  catalog.importExcel({name:'План',sheet:'План',source:'plan.xlsx',headerRow:1,tagColumn:0,headers:['Тег','Группа'],
    rows:Array.from({length:76},(_,index)=>['V-'+index,'Юг'])});
  const table=catalog.datasets.sources()[0];
  const snapshot=catalog.datasets.save({ name:'План поставок',mode:'snapshot',
    recipe:{leftTableId:table.id,grain:'row',fields:[],filters:[],groupBy:'L:B',metric:{op:'count'}} });
  catalog.close();
  const portal=await startPortal({port:0,dbPath});
  const browser=await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge',args:['--enable-unsafe-swiftshader']});
  t.after(async()=>{await browser.close();await portal.close();await rm(dir,{recursive:true,force:true});});
  const page=await browser.newPage({ locale: 'ru-RU', viewport:{width:1440,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('cadlink.language', 'ru'); } catch {} });
  const key=table.id+':67';
  const params=new URLSearchParams({dataset:snapshot.id,revision:snapshot.revision,asOf:snapshot.createdAt,row:key});
  await page.goto(portal.url+'?'+params);
  const dialog=page.getByRole('dialog',{name:'Подготовка витрины Metabase'});
  const target=dialog.locator('tr[aria-current=true]');
  await target.waitFor();
  assert.equal(await target.getAttribute('data-key'),key);
  assert.match(await dialog.locator('#ds-range').innerText(),/51–76 из 76/);
  if(process.env.DATASET_QA_DIR) await page.screenshot({path:join(process.env.DATASET_QA_DIR,'dataset-1440.png')});
});

test('Desktop saves filtered tag sets', {timeout:50000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-compare-'));
  const dbPath = join(dir, 'tags.sqlite');
  openCatalog(dbPath).close();
  const portal = await startPortal({port:0, dbPath});
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge'});
  t.after(async () => { await browser.close(); await portal.close(); await rm(dir,{recursive:true,force:true}); });
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1280,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('cadlink.language', 'ru'); } catch {} });
  await page.goto(portal.url);
  const { exerciseSetSources } = await import('./set-sources-ui.mjs');
  await exerciseSetSources(page);
});
