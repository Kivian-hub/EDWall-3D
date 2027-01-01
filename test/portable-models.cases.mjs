import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { portableHtml, demoIfc, demoXlsx } from './portable-fixtures.mjs';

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
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Данные', exact: true }).click();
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

    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Дерево', exact: true }).click();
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
    await page.getByRole('navigation', { name: 'Панели EDWall-3D' }).getByRole('button', { name: 'Инструменты модели', exact: true }).click();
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
