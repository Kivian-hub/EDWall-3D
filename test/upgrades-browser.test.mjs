import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';

test('3D tools stay accessible above the model in wide and narrow desktop windows', { timeout: 35000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-scene-tools-'));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(7000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  const menu = page.locator('#scene-tools-menu');
  const trigger = menu.locator(':scope > summary');
  const panel = menu.locator('.scene-tools-popover');
  const actions = page.locator('#scene-selection-actions');
  assert.equal(await actions.isVisible(), false);
  assert.equal(await menu.locator('#hide-selected, #clear-scene-selection, #status-color-toggle').count(),0);
  assert.equal(await actions.locator('#object-actions #clear-scene-selection').count(),1);
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').fill('V3_NE_HI');
  await page.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
  await page.locator('#scene-quick-isolate').click();
  assert.equal(await page.locator('#isolate').getAttribute('aria-pressed'), 'true');
  await trigger.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await menu.getByRole('button', { name: 'Сечение по выборке' }).waitFor();
  await page.keyboard.press('ArrowLeft');
  await menu.getByRole('button', { name: 'Общий вид', exact: true }).click();
  assert.equal(await actions.isVisible(), false);
  assert.equal(await panel.isVisible(), false);
  for (const [width, height] of [[1440, 900], [800, 768], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(compact => document.documentElement.classList.contains('compact-ui') === compact, width < 1000);
    assert.equal((await trigger.innerText()).replace(/\s+/g,' '), 'Инструменты 3D');
    assert.ok(await trigger.isVisible());
    await trigger.press('Enter');
    await panel.waitFor();
    // Read both rectangles in the same frame while the side panels settle.
    const [model, box] = await panel.evaluate(el =>
      [document.getElementById('viewer'), el].map(node => node.getBoundingClientRect().toJSON()));
    const layout = JSON.stringify({width, height, model, box});
    assert.ok(box.left >= model.left && box.right <= model.right, layout);
    assert.ok(box.top >= model.top && box.bottom <= model.bottom, layout);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    await menu.getByRole('button', { name: 'Сделать фон прозрачнее' }).click();
    assert.equal(await menu.locator('.tools-badge').innerText(), '1');
    await menu.getByRole('button', { name: 'Сделать фон прозрачнее' }).click();
    await page.keyboard.press('Escape');
    assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
    assert.equal(await panel.isVisible(), false);
  }
});

test('the scene selects multiple objects with a frame, hides and clears them', { timeout: 35_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-scene-selection-'));
  let portal, browser;
  t.after(async()=>{await browser?.close();await portal?.close();await rm(dir,{recursive:true,force:true});});
  portal = await startPortal({port:0,dbPath:join(dir,'tags.sqlite')});
  browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge',args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1440,height:900}});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(6000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена',{exact:true}).waitFor();
  const tools = page.locator('#scene-tools-menu');
  const openTools = async()=>{if(await tools.getAttribute('open')===null)await tools.locator(':scope > summary').click();};
  await openTools();
  await tools.getByRole('button',{name:'Рамка выбора',exact:true}).click();
  const {x,y,width,height} = await page.locator('#viewer canvas').boundingBox();
  await page.mouse.move(x+width-36,y+height-175);
  await page.mouse.down();
  await page.mouse.move(x+36,y+76,{steps:10});
  await page.locator('.scene-selection-rectangle').waitFor();
  await page.mouse.up();
  await page.waitForFunction(()=>Number(document.getElementById('selection-status').textContent.match(/Подсвечено (\d+)/)?.[1])>1);
  const selected = await page.locator('#selection-status').innerText();
  await page.locator('#selection-panel').getByRole('button',{name:'Сохранить в набор'}).click();
  await page.locator('#set-name').fill('Выделение рамкой');
  await page.locator('#submit-set').click();
  await page.locator('#set-dialog').waitFor({state:'hidden'});
  const {sets} = await (await page.request.get(portal.url + '/api/tag-sets')).json();
  assert.ok(sets[0].geometryIds.length > 1);
  await page.locator('#object-actions > summary').click();
  await page.locator('#clear-scene-selection').click();
  await page.locator('#catalog-toggle-sets').click();
  await page.getByRole('button',{name:'Показать набор Выделение рамкой'}).click();
  await page.waitForFunction(s => document.querySelector('#selection-status').innerText === s, selected);
  const selection = page.locator('#selection-panel');
  assert.equal(await selection.getByRole('button',{name:'Массово изменить',includeHidden:true}).count(),0);
  assert.equal(await selection.locator('#hide-selected').count(),0);
  await page.locator('#object-actions > summary').click();
  await page.locator('#scene-quick-hide').click();
  assert.match(await page.locator('#selection-status').innerText(),/Подсвечено 0 из/);
  await page.locator('#object-actions > summary').click();
  await page.locator('#scene-selection-actions').getByRole('button',{name:'Сбросить выделение',exact:true}).click();
  assert.equal(await page.locator('#selection-status').innerText(),'Общий вид');
  await openTools();
  await page.locator('#unload-tools > summary').click();
  await tools.getByRole('button',{name:'Убрать всё из вида',exact:true}).click();
  await page.getByText('В кадре 0 объектов',{exact:true}).waitFor();
  await openTools();
  await tools.getByRole('button',{name:/Показать скрытые/}).click();
  await page.waitForFunction(()=>Number(document.getElementById('shown-count').textContent.match(/В кадре (\d+)/)?.[1])>1);
});

test('Excel filters keep value labels readable and combine selection, 3D availability and sorting', { timeout: 30_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-excel-filter-'));
  let portal, browser;
  t.after(async () => { await browser?.close(); await portal?.close(); await rm(dir, { recursive:true, force:true }); });
  portal = await startPortal({ port:0, dbPath:join(dir,'tags.sqlite') });
  const response = await fetch(portal.url+'/api/excel-import', {method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:'table-source',name:'Проверка фильтра',source:'works.xlsx',sheet:'Монтаж',headerRow:1,tagColumn:0,
      headers:['Тег','Подрядчик'], rows:[['V3_NE_HI','Якорь'],['QA-NO-3D','Альфа'],['V3_NW_LO','Берег']]})});
  assert.equal(response.status,201);
  browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge',args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage({ locale: 'ru-RU', viewport:{width:1104,height:850}});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(6000);
  await page.goto(portal.url);
  await page.locator('#catalog-toggle-data').click();
  await page.locator('#excel-library').getByRole('button',{name:'Монтаж',exact:true}).click();
  const table = page.locator('#excel-sheet-table');
  const rowIds = () => table.locator('tbody tr').evaluateAll(rows=>rows.map(row=>Number(row.dataset.row)));
  const dialog = page.locator('#excel-column-dialog');
  const open = name => table.getByRole('button',{name:'Фильтр столбца '+name,exact:true}).click();
  const apply = () => dialog.getByRole('button',{name:'Применить',exact:true}).click();
  const waitRows = numbers => page.waitForFunction(expected=>{
    const region=document.getElementById('excel-table-viewport');
    const ids=[...region.querySelectorAll('tbody tr')].map(r=>Number(r.dataset.row));
    return !region.hidden && JSON.stringify(ids)===JSON.stringify(expected);
  },numbers);
  await open('Тег');
  const check = dialog.getByRole('checkbox',{name:'V3_NE_HI',exact:true});
  await check.waitFor();
  const layout = await check.evaluate(input=>{
    const parent=input.parentElement.getBoundingClientRect(), box=input.getBoundingClientRect();
    return { checkbox:box.width, inset:box.left-parent.left, text:input.nextElementSibling.getBoundingClientRect().width };
  });
  assert.ok(layout.checkbox<=24 && layout.inset<12 && layout.text>170, JSON.stringify(layout));
  await check.check();
  await apply();
  await waitRows([2]);
  await open('Тег');
  await dialog.getByLabel('Связь с моделью').selectOption('missing');
  await apply();
  await waitRows([]);
  await open('Тег');
  await dialog.getByRole('button',{name:'Очистить',exact:true}).click();
  await waitRows([2,3,4]);
  await open('Тег');
  await dialog.getByLabel('Связь с моделью').selectOption('linked');
  await apply();
  await waitRows([2,4]);
  await open('Подрядчик');
  await dialog.getByLabel('Сортировка',{exact:true}).selectOption('asc');
  await apply();
  await waitRows([4,2]);
  await open('Подрядчик');
  await dialog.getByLabel('Сортировка',{exact:true}).selectOption('desc');
  await apply();
  await waitRows([2,4]);
  assert.deepEqual(await rowIds(),[2,4]);
});

test('3D tools, HUD and tag editing work without project management requests', { timeout: 90000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-upgrades-ux-'));
  let portal, browser;
  t.after(async () => {
    await browser?.close();
    await portal?.close();
    await rm(dir, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  browser = await chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: ['--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1400, height: 900 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const qaDir = process.env.UPGRADE_QA_DIR;

  const epcRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/epc/')) epcRequests.push(request.url());
  });
  await page.goto(portal.url);
  await page.getByText('Модель загружена').waitFor({ timeout: 20000 });
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').fill('V3_NE_HI');
  await page.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();

  // Inline tag editing + document link
  await page.getByText('Действия с тегом', { exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: 'Редактировать тег', exact: true });
  await editDialog.locator('#edit-display-name').fill('Задвижка ЗД-301 (пилот)');
  await editDialog.getByRole('button', { name: '+ Добавить ссылку', exact: true }).click();
  const linkInputs = editDialog.locator('.edit-link-row input');
  await linkInputs.nth(0).fill('Паспорт PDF');
  await linkInputs.nth(1).fill('/docs/zd301.pdf');
  await editDialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await editDialog.waitFor({ state: 'hidden' });
  await page.getByText('Задвижка ЗД-301 (пилот)', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Паспорт PDF', exact: true }).waitFor();

  // Hide directly below the scene without switching the tag card to the selection pane.
  await page.locator('#object-actions > summary').click();
  await page.locator('#scene-quick-hide').click();
  await page.getByText('Инструменты 3D', { exact: true }).click();
  await page.getByRole('button', { name: /Показать скрытые \(1\)/ }).waitFor();
  await page.getByRole('button', { name: /Показать скрытые \(1\)/ }).click();
  await page.getByRole('button', { name: 'Линейка', exact: true }).click();
  await page.getByText('Линейка: кликните 2 точки на модели').waitFor();
  assert.equal(await page.locator('.scene-tools-popover').isVisible(), false);
  await page.getByText('Инструменты 3D', { exact: true }).click();
  await page.getByRole('button', { name: 'Линейка', exact: true }).click();
  const ortho = page.getByRole('button', { name: 'Без перспективы', exact: true });
  await ortho.click();
  assert.equal(await ortho.getAttribute('aria-pressed'), 'true');
  await ortho.click();
  await page.getByText('Инструменты 3D', { exact: true }).click();

  // The same native orientation selector serves desktop and narrow viewports.
  const orientation = page.getByRole('combobox', { name: 'Ориентация камеры', exact: true });
  // The HUD updates the cube from the actual camera angles. Its vertical axis
  // points out of the screen in plan view, then tilts back for isometric view.
  const waitForView = (top) => page.waitForFunction(isTop => {
    const cube = document.querySelector('.view-cube-3d');
    const vertical = new window.DOMMatrixReadOnly(getComputedStyle(cube).transform).m22;
    return isTop ? Math.abs(vertical) < 0.03 : vertical > 0.84 && vertical < 0.90;
  }, top);
  await orientation.selectOption({ label: 'Вид сверху' });
  await waitForView(true);
  await orientation.selectOption({ label: 'Изометрия' });
  await waitForView(false);

  if (qaDir) await page.screenshot({ path: join(qaDir, 'registry-desktop.png') });

  // Close the panel and reopen it from the persistent icon rail.
  const tree = page.getByRole('region', { name: 'Состав модели', exact: true });
  await page.locator('#catalog-pane-search [data-close-catalog]').click();
  await page.locator('#catalog-panel').waitFor({ state: 'hidden' });
  const rail = page.getByRole('navigation', { name: 'Панели EDWall-3D' });
  await rail.getByRole('button', { name: 'Дерево', exact: true }).click();
  await tree.waitFor();

  // Keyboard shortcuts modal via '?'
  await page.locator('#viewer canvas').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Горячие клавиши 3D', exact: true });
  await shortcuts.waitFor();
  await shortcuts.getByRole('button', { name: 'Понятно', exact: true }).click();

  // Mobile check on /
  await page.setViewportSize({ width: 800, height: 768 });
  await page.goto(portal.url);
  await page.getByText('Модель загружена').waitFor({ timeout: 20000 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (qaDir) await page.screenshot({ path: join(qaDir, 'registry-window.png') });

  assert.deepEqual(epcRequests, []);
  assert.deepEqual(errors, []);
});
