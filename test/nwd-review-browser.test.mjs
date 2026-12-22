import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { startPortal } from '../server/server.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

test('a worksheet tag loads the geometry of its confirmed NWD object on demand', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'nwd-linked-worksheet-'));
  let browser, portal;
  t.after(async () => { await browser?.close(); await portal?.close(); await rm(root, { recursive: true, force: true }); });
  const project = join(root, 'projects', 'plant');
  const models = join(project, 'custom-models');
  await mkdir(models, { recursive: true });
  await writeFile(join(project, 'project.json'), JSON.stringify({ name: 'Проверка ведомости' }));
  const bytes = nwdWithProperties();
  await writeFile(join(models, 'plant.nwd'), bytes);
  const catalog = createCatalog(openNodeDatabase(join(project, 'tags.sqlite')));
  catalog.models.add('Plant.nwd', 'plant.nwd', bytes.length);
  catalog.importExcel({ name:'Монтаж', source:'works.xlsx', sheet:'Монтаж', tagColumn:0, headerRow:1,
    headers:['Тег','Позиция'], rows:[['V-101','М-011'],['PV-X','М-012']] });
  catalog.nwdTagMatches.propose([{ code:'V-101', count:1, selected:0, candidates:[{
    id:2, model:'plant.nwd', size:bytes.length, geometry:1, name:'V-101', path:'TestPlant › V-101',
    revision:createHash('sha256').update(bytes).digest('hex')
  }] }]);
  catalog.close();
  portal = await startPortal({ port:0, dbPath:join(root, 'tags.sqlite') });
  browser = await chromium.launch({ channel:process.env.IFC_BROWSER || 'msedge', args:['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport:{ width:1440, height:900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(7000);
  const releaseModel = Promise.withResolvers();
  await page.route(/\/api\/models\/\d+\/file(?:\?|$)/, async route => {
    await releaseModel.promise;
    await route.continue();
  });
  await page.goto(portal.url + '/projects/plant/');
  await page.locator('#catalog-toggle-search').click();
  await page.getByRole('searchbox', { name: 'Поиск', exact:true }).fill('V-101');
  await page.getByRole('button', { name: 'V-101', exact:true }).click();
  await page.getByRole('heading', { name: 'V-101', exact:true }).waitFor();
  releaseModel.resolve();
  await page.getByText('Модель загружена', { exact:true }).waitFor();
  await page.getByText('Подсвечено 1 из 1', { exact:true }).waitFor();
  const activeRow = page.locator('.tag-row').filter({ has: page.getByRole('button', { name: 'V-101', exact: true }) });
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.picked === 1);
  assert.equal(await activeRow.getAttribute('data-unloaded'), 'false');
  assert.equal(await activeRow.getAttribute('data-selected'), 'true');
  await page.getByRole('button', { name: 'Вернуться к поиску', exact:true }).click();
  await page.getByText('В кадре 0 объектов', { exact:true }).waitFor();
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-library').getByRole('button',{ name:'Монтаж', exact:true }).click();
  const row = page.locator('#excel-sheet-table tr[data-row="2"]');
  await row.getByRole('button', { name:'Показать на модели V-101' }).click();
  await page.getByText('Подсвечено 1 из 1', { exact:true }).waitFor({ timeout:5000 });
  await page.getByText('Монтаж · строка 2', { exact:true }).waitFor();
  await page.getByTitle('works.xlsx', { exact:true }).getByText('М-011', { exact:true }).waitFor();
  await page.getByRole('button', { name:'Следующая строка', exact:true }).click();
  await page.getByText('Монтаж · строка 3', { exact:true }).waitFor();
  await page.getByRole('button', { name:'Предыдущая строка', exact:true }).click();
  await page.getByText('Подсвечено 1 из 1', { exact:true }).waitFor();
  await page.locator('#excel-return-row').click();
  await row.and(page.locator('[aria-current=true]')).waitFor();
  await page.getByText('В кадре 0 объектов', { exact:true }).waitFor();
  await row.getByRole('button', { name:'Показать на модели V-101' }).click();
  await page.getByText('Подсвечено 1 из 1', { exact:true }).waitFor();
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#unload-tools > summary').click();
  await page.getByRole('button',{name:'Убрать всё из вида',exact:true}).click();
  await page.getByText('В кадре 0 объектов',{exact:true}).waitFor();
  await page.locator('#catalog-toggle-tree').click();
  const eye = page.getByRole('button',{name:'Включить ветку TestPlant',exact:true});
  await eye.hover();
  assert.match(await eye.getAttribute('title'), /Загружено элементов — 0 из 1/);
  assert.doesNotMatch(await page.locator('#tag-tree').innerText(), /\d\s*\/\s*\d/);
  const check = page.getByRole('checkbox',{name:'Добавить в выборку TestPlant',exact:true});
  await check.check();
  await check.press('Escape');
  assert.equal(await check.isChecked(),false);
});

for (const width of [1366, 390]) test('engineer previews two NWD candidates, records a reason and reviews a revision at ' + width, { timeout: 30_000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width, height: 844 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(6000);
  await page.route('http://portal.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') {
      const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
      const importMap = '<script type="importmap">{"imports":{"fflate":"/fflate.js"}}</script>';
      return route.fulfill({ contentType: 'text/html', body: html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace('<head>', '<head>' + importMap) });
    }
    if (path === '/fflate.js') return route.fulfill({ contentType: 'application/javascript',
      body: await readFile(new URL('../node_modules/fflate/esm/browser.js', import.meta.url), 'utf8') });
    if (path === '/core/catalog/tag-identity.mjs' || /^\/src\/.*\.js$/.test(path)) return route.fulfill({ contentType: 'application/javascript',
      body: await readFile(new URL('..' + path, import.meta.url), 'utf8') });
    if (/^\/src\/.*\.json$/.test(path)) return route.fulfill({ contentType: 'application/json',
      body: await readFile(new URL('..' + path, import.meta.url), 'utf8') });
    if (/\.css$/.test(path)) return route.fulfill({ contentType: 'application/javascript', body: 'export default "";' });
    return route.fulfill({ status: 204, body: '' });
  });
  await page.goto('http://portal.test/');
  await page.evaluate(async () => {
    const { setupNwdMatchReview } = await import('/src/nwd-match-review.js');
    const old = { model: 'old.nwd', sha256: 'a'.repeat(64) }, next = { model: 'new.nwd', sha256: 'b'.repeat(64) };
    const ref = { model: 'new.nwd', revision: next.sha256, size: 100, id: 13, geometry: 1, name: 'Valve',
      path: 'Plant › Line A › Valve', property: { group: 'PDMS', name: 'Tag', value: 'PV-1' } };
    const other = { ...ref, id: 28, path: 'Plant › Line B › Valve' };
    const row = { code: 'PV-1', candidates: [ref, other], count: 2, selected: null };
    const report = { comparisonId: 'pair-signature', before: old, after: next, counts: { unchanged: 0, transferred: 0, review: 1, missing: 0 },
      rows: [{ ...row, status: 'review', reason: 'Два совпадения', before: [], candidates: [ref, other] }] };
    window.calls = [];
    const ui = setupNwdMatchReview({
      getModels: () => [old, next].map(item => ({ filename: item.model, name: item.model, format: 'nwd' })),
      onHistory: async () => null,
      onCompare: async values => { window.calls.push(values); return report; },
      onApply: async values => { window.calls.push(values); return report; },
      onRevisionDecision: async values => { window.calls.push(values); return report; },
      onPreview: async candidate => { window.calls.push(candidate.id); },
      onDecision: async values => { window.calls.push(values); ui.update([{ ...row, selected: values.action === 'confirm' ? 1 : null }]); }
    });
    window.batchRows = () => ui.update([
      row, { ...row, code:'PV-2', count:1, candidates:[{...ref,id:42,name:"PV-2",property:undefined}] },
      { ...row, code:'PV-3', count:1, candidates:[{...ref,id:50,assembly:'alt'}] },
      { ...row, code:'PV-4', count:1, candidates:[ref], history:[{action:'reject',candidate:ref}] }
    ]);
    ui.update([{ ...row, code: 'PV-0', selected: 0 }, row]);
    document.querySelectorAll('[hidden]').forEach(node => {
      if (node.contains(document.getElementById('nwd-review-open')) || node.contains(document.getElementById('nwd-revisions-open'))) node.hidden = false;
    });
  });
  await page.locator('#nwd-review-open').click();
  const dialog = page.locator('#nwd-review-dialog');
  assert.equal(await dialog.getByLabel('Состояние связи').inputValue(), 'pending');
  assert.equal(await dialog.getByLabel('Тег реестра').inputValue(), 'PV-1');
  const comparison = dialog.getByRole('table', { name:'Сравнение кандидатов' });
  await comparison.getByText('Plant › Line A › Valve', { exact:true }).waitFor();
  await comparison.getByText('Plant › Line B › Valve', { exact:true }).waitFor();
  await dialog.getByLabel('Кандидат', { exact:true }).selectOption('1');
  await comparison.getByText('Plant › Line B › Valve', { exact: true }).waitFor();
  await comparison.getByText('PDMS / Tag', { exact: true }).first().waitFor();
  await dialog.getByRole('button', { name: 'Показать на модели', exact: true }).click();
  await page.getByRole('button', { name: 'Вернуться к проверке' }).click();
  assert.equal(await dialog.getByLabel('Кандидат', { exact:true }).inputValue(), '1');
  await dialog.getByRole('button', { name: 'Отклонить кандидата' }).click();
  assert.match(await dialog.innerText(), /Укажите причину/);
  await dialog.getByLabel('Причина решения').fill('Другая линия');
  await dialog.getByLabel('Кандидат', { exact:true }).selectOption('0');
  assert.equal(await dialog.getByLabel('Причина решения').inputValue(), '');
  await dialog.getByLabel('Кандидат', { exact:true }).selectOption('1');
  assert.equal(await dialog.getByLabel('Причина решения').inputValue(), 'Другая линия');
  assert.equal(await dialog.getByLabel('Кандидат', { exact:true }).evaluate(node => document.activeElement === node), true);
  await dialog.getByRole('button', { name: 'Отклонить кандидата' }).click();
  assert.equal((await page.evaluate(() => window.calls.at(-1))).reason, 'Другая линия');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.evaluate(() => window.batchRows());
  await page.locator('#nwd-review-open').click();
  const press = name => dialog.getByRole('button',{name,exact:true}).click();
  await press('Выбрать несколько');
  await press('Выбрать однозначные');
  const item = code => dialog.getByLabel('Выбрать '+code,{exact:true});
  assert.equal(await item('PV-1').isDisabled(),true);
  assert.equal(await item('PV-2').isChecked(),true);
  assert.equal(await item('PV-3').isChecked(),false);
  assert.equal(await item('PV-4').isDisabled(),true);
  await dialog.getByLabel('Вариант для PV-1').selectOption('1');
  await item('PV-1').check();
  await dialog.getByLabel('Поиск кандидатов').fill('PV-2');
  assert.equal(await dialog.getByRole('button',{name:'Подтвердить выбранные'}).isDisabled(),true);
  await dialog.getByLabel('Поиск кандидатов').fill('');
  await dialog.getByLabel('Только выбранные').check();
  assert.equal(await dialog.locator('.nwd-batch-line').count(),2);
  await press('Подтвердить выбранные');
  const batch=await page.evaluate(()=>window.calls.at(-1));
  assert.equal(batch.action,'confirmMany');
  assert.deepEqual(batch.items.map(({code,candidate})=>[code,candidate.id]),[['PV-2',42],['PV-1',28]]);
  await press('Закрыть');
  await page.locator('#nwd-revisions-open').click();
  const revisions = page.locator('#nwd-revisions-dialog');
  await revisions.getByLabel('Предыдущая ревизия').selectOption('old.nwd');
  await revisions.getByLabel('Новая ревизия').selectOption('new.nwd');
  await revisions.getByRole('button', { name: 'Сравнить ревизии' }).click();
  await revisions.getByText('Два совпадения', { exact: true }).waitFor();
  await revisions.getByRole('button', { name: 'Применить результат' }).click();
  const applied = await page.evaluate(() => window.calls.at(-1));
  assert.equal(applied.beforeHash, 'a'.repeat(64));
  assert.equal(applied.afterHash, 'b'.repeat(64));
  assert.deepEqual(Object.keys(applied).sort(), ['afterHash','afterModel','beforeHash','beforeModel','comparisonId']);
});

test('uploaded NWD edition is compared, previewed, applied and reopened with its decision', { timeout: 95_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'nwd-revision-review-'));
  let browser, server;
  t.after(async () => { await browser?.close(); await server?.close(); await rm(root, { recursive: true, force: true }); });
  const project = join(root, 'projects', 'plant');
  const models = join(project, 'custom-models');
  await mkdir(models, { recursive: true });
  await writeFile(join(project, 'project.json'), JSON.stringify({ name: 'Проект ревизий' }));
  const bytes = nwdWithProperties();
  await writeFile(join(models, 'edition-a.nwd'), bytes);
  const db = openNodeDatabase(join(project, 'tags.sqlite'));
  const catalog = createCatalog(db);
  catalog.models.add('Выпуск A.nwd', 'edition-a.nwd', bytes.length);
  db.prepare("INSERT INTO tags(code,ifc_name,ifc_class,category,storey,module,pbs,discipline,attributes_json) VALUES ('V-101','','','','','','','','{}')").run();
  catalog.close();
  server = await startPortal({ port: 0, dbPath: join(root, 'tags.sqlite') });
  browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const errors = [];
  page.on('pageerror', failure => errors.push(failure.message));
  if (process.env.NWD_QA_DIST) {
    const dist = process.env.NWD_QA_DIST;
    await page.route(/\/projects\/plant\/?(?:\?.*)?$/, route => route.fulfill({ path: join(dist, 'index.html') }));
    await page.route('**/assets/*', route => route.fulfill({ path: join(dist, 'assets', new URL(route.request().url()).pathname.split('/').at(-1)) }));
  }
  const url = server.url + '/projects/plant/';
  await page.goto(url);
  await page.locator('#catalog-content-tree .nwd-geometry[aria-pressed="false"] svg').first().waitFor();
  assert.equal(await page.locator('#connection').isVisible(), false);
  if (await page.locator('#catalog-toggle-model').getAttribute('aria-expanded') === 'false') await page.locator('#catalog-toggle-model').click();
  const panel=page.locator('#catalog-pane-model');
  assert.equal(await panel.locator('#audit-open').isVisible(),false);
  assert.equal(await panel.locator('#ifc-import-open').isVisible(),false);
  assert.equal(await panel.locator('#link-wizard-open').isVisible(),false);
  assert.equal(await panel.locator('#nwd-revisions-open').isVisible(),true);
  assert.equal(await panel.locator('#model-nwd-tree').isVisible(),true);
  const uploaded = page.waitForResponse(response => response.request().method() === 'POST' && /\/api\/models$/.test(response.url()));
  await page.locator('#ifc-upload-input').setInputFiles({ name: 'Выпуск B.nwd', mimeType: 'application/octet-stream',
    buffer: nwdWithProperties({ extraLeaves: 2 }) });
  const newFile = await (await uploaded).json();
  assert.ok(newFile.filename, JSON.stringify(newFile));
  if (await page.locator('#catalog-toggle-model').getAttribute('aria-expanded') === 'false') await page.locator('#catalog-toggle-model').click();
  const model = page.locator('#model-fed-list').getByText('Выпуск B.nwd', { exact: true });
  await model.waitFor();
  const revisions = page.locator('#nwd-revisions-dialog');
  await page.locator('#nwd-revisions-open').click();
  await revisions.locator('#nwd-before').selectOption('edition-a.nwd');
  await revisions.locator('#nwd-after').selectOption(newFile.filename);
  await revisions.getByRole('button', { name: 'Сравнить ревизии' }).click();
  const next = revisions.locator('section').filter({ has: page.getByRole('heading', { name: 'Новая ревизия', exact: true }) });
  await next.getByRole('button', { name: 'Показать на модели' }).click();
  await page.locator('#nwd-return-review').waitFor();
  assert.match(await page.locator('#selection-status').innerText(), /Подсвечено [1-9]/);
  await page.locator('#nwd-return-review').click();
  await revisions.getByRole('button', { name: 'Применить результат' }).click();
  await revisions.getByText('Результат применён к проекту.', { exact: true }).waitFor();
  await next.getByLabel('Причина решения').fill('Проверить по исполнительной схеме');
  await next.getByRole('button', { name: 'Отозвать подтверждение' }).click();
  await revisions.getByText('Решение сохранено для V-101.', { exact: true }).waitFor();
  await page.reload();
  await page.locator('#catalog-content-tree .nwd-geometry[aria-pressed="false"] svg').first().waitFor();
  assert.equal(await page.locator('#connection').isVisible(), false);
  if (await page.locator('#catalog-toggle-model').getAttribute('aria-expanded') === 'false') await page.locator('#catalog-toggle-model').click();
  await page.locator('#nwd-revisions-open').click();
  await revisions.getByText('Проверить по исполнительной схеме', { exact: true }).waitFor();
  const persisted = await (await page.request.get(url + 'api/nwd-revisions')).json();
  const tag = persisted.report.rows.find(row => row.code === 'V-101');
  assert.deepEqual(tag.accepted, []);
  assert.equal(tag.status, 'review');
  assert.equal(tag.history.at(-1).action, 'revoke');
  assert.deepEqual(errors, []);
});