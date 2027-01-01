import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';
import { startPortal } from '../server/server.mjs';
import { appearanceKey } from '../src/atlas-appearance.js';
import { twoPumps } from './scene-register.mjs';

const appearance = page => page.evaluate(() => {
  const { themeMode, theme, sceneBackground } = document.documentElement.dataset;
  return [themeMode, theme, sceneBackground];
});
const preference = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), appearanceKey);
const family = page => page.locator('html').getAttribute('data-interface');
const eims = page => page.locator('#themes input[value="eims"]').check();
const apply = page => page.locator('#themes [data-save]').click();
const choose = (page, mode) => page.locator('#themes select').selectOption(mode);

function launch() {
  return chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: ['--disable-background-networking', '--disable-component-update', '--disable-quic',
      '--disable-sync', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']
  });
}

async function saveView(page, name) {
  const menu = page.locator('#scene-tools-menu');
  if (!await menu.evaluate(node => node.open)) await menu.locator(':scope > summary').click();
  await page.locator('#save-view-open').click();
  const dialog = page.getByRole('dialog', { name: 'Save view', exact: true });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  if (await menu.evaluate(node => node.open)) await menu.locator(':scope > summary').click();
}

test('Desktop migrates appearance and keeps the scene state when switching from Atlas to EIMS', { timeout: 45000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'edwall-atlas-'));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage({ locale: 'en-US', colorScheme: 'light', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const external = [];
  page.on('request', req => { if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== portal.url) external.push(req.url()); });
  await page.addInitScript(key => {
    if (localStorage.getItem(key) === null) {
      localStorage.setItem('3d-portal-theme', 'macos');
      localStorage.setItem('3d-portal-appearance', '{"tone":"dark","background":false}');
    }
  }, appearanceKey);
  await page.goto(portal.url);
  await page.getByText('Model loaded', { exact: true }).waitFor();
  assert.deepEqual(await appearance(page), ['dark', 'dark', 'plain']);
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').fill('V3_NE_HI');
  await page.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.picked === 1);
  await page.locator('#scene-quick-isolate').click();
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#tab-sections-btn').click();
  await page.locator('#sec-x').fill('65');
  await page.locator('#tab-scene-btn').click();
  await saveView(page, 'Before Atlas');

  const trigger = page.locator('#theme-open');
  await trigger.click();
  assert.deepEqual(await page.locator('#themes option').evaluateAll(options => options.map(option => option.value)), ['auto', 'light', 'dark']);
  assert.equal(await family(page), 'atlas');
  assert.equal(await page.locator('html').getAttribute('data-interface-chosen'), null);
  await eims(page);
  assert.equal(await family(page), 'eims');
  await choose(page, 'light');
  assert.deepEqual(await appearance(page), ['light', 'light', 'plain']);
  await page.keyboard.press('Escape');
  assert.equal(await family(page), 'atlas');
  assert.deepEqual(await appearance(page), ['dark', 'dark', 'plain']);
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  await trigger.click();
  await choose(page, 'light');
  await eims(page);
  await apply(page);
  await saveView(page, 'After Atlas');
  const { views } = await (await fetch(portal.url + '/api/views')).json();
  const before = views.find(view => view.name === 'Before Atlas').state;
  assert.deepEqual(views.find(view => view.name === 'After Atlas').state, before);
  assert.deepEqual(before.codes, ['V3_NE_HI']);
  assert.equal(before.section.x, 65);
  assert.equal(before.isolate, true);

  await page.reload();
  await trigger.waitFor();
  assert.equal(await family(page), 'eims');
  assert.deepEqual(await appearance(page), ['light', 'light', 'plain']);
  assert.equal(await page.evaluate(() => localStorage.getItem('3d-portal-theme')), 'macos');
  await trigger.click();
  await choose(page, 'auto');
  await apply(page);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(tone => document.documentElement.dataset.theme === tone, colorScheme);
    assert.equal(await family(page), 'eims');
    assert.deepEqual(await preference(page), { version: 1, mode: 'auto', background: false });
  }
  assert.deepEqual(external, []);
});

test('Portable can switch Atlas to EIMS offline on the start screen when storage is denied', { timeout: 35000 }, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', colorScheme: 'light', offline: true, viewport: { width: 800, height: 768 } });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  });
  const requests = [];
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  await page.goto(url.href);
  await page.locator('#portable-exercise').click();
  await page.locator('#ew03-filter-binding').selectOption('unresolved-candidate');
  await page.locator('#ew03-filter-submit').click();
  assert.equal(await page.locator('#ew03-scene-list article').count(), 1);
  assert.equal(await page.locator('#ew03-scene-list article').getAttribute('data-element-id'), 'G-02');
  await page.locator('#ew03-revision-R2').click();
  assert.equal(await page.locator('#ew03-revision-R2').getAttribute('aria-pressed'), 'true');
  await page.locator('#ew03-close').click();
  await page.locator('#portable-exercise').click();
  assert.equal(await page.locator('#ew03-revision-R1').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#ew03-scene-list article').count(), 2);
  await page.locator('#ew03-close').click();
  await page.locator('.portable-brand .theme-trigger').click();
  await eims(page);
  await choose(page, 'dark');
  await page.locator('#themes input[name="background"]').uncheck();
  await apply(page);
  await page.getByRole('button', { name: 'New empty project (in browser memory)', exact: true }).click();
  await page.locator('#first-file').waitFor();
  assert.deepEqual(await appearance(page), ['dark', 'dark', 'plain']);
  assert.equal(await family(page), 'eims');
  await page.goto(url.href + '?ui=eims&theme=light&lang=ru');
  await page.locator('.portable-brand').waitFor();
  assert.equal(await family(page), 'eims');
  assert.deepEqual(await appearance(page), ['light', 'light', 'theme']);
  assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
  for (const button of await page.locator('.portable-dialog button:visible').all()) {
    const box = await button.boundingBox();
    assert.ok(box.width >= 24 && box.height >= 24);
  }
  assert.deepEqual(requests, []);
});

test('Portable keeps camera directions and model delivery available after desktop resizing', { timeout: 35000 }, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', offline: true, viewport: { width: 1440, height: 900 } });
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  await page.goto(url.href + '?ui=eims&theme=dark&lang=en');
  await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await page.getByText('Model loaded', { exact: true }).waitFor();
  const view = page.getByRole('combobox', { name: 'Camera orientation' });
  const options = await view.locator('option:enabled').evaluateAll(items => items.map(item => item.value));
  assert.deepEqual(options.sort(), ['back', 'bottom', 'front', 'iso', 'left', 'right', 'top']);
  await view.selectOption('back');
  assert.equal(await view.inputValue(), '');
  await page.setViewportSize({ width: 1024, height: 768 });
  const checkTarget = async control => {
    await control.waitFor();
    const box = await control.boundingBox();
    assert.ok(box.width >= 24 && box.height >= 24, control.toString());
  };
  await checkTarget(page.locator('#theme-open'));
  await checkTarget(view);
  await page.locator('.workflow-advanced > summary').click();
  for (const button of await page.locator('.workflow-advanced-menu button:visible').all()) await checkTarget(button);
  await page.locator('.workflow-advanced > summary').click();
  await page.locator('#scene-tools-menu > summary').click();
  await checkTarget(page.locator('#unload-tools > summary'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1024);
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#theme-open').click();
  await page.locator('#themes input[value="atlas"]').check();
  await apply(page);
  const launchAudit = async () => {
    await page.evaluate(() => {
      window.open = target => { window.auditTarget = target; return null; };
    });
    await page.locator('#audit-send').click();
    await page.locator('#confirm-dialog').waitFor();
    assert.equal(await page.evaluate(() => window.auditTarget), undefined);
    await page.locator('#confirm-cancel').click();
    assert.equal(await page.evaluate(() => window.auditTarget), undefined);
    await page.locator('#audit-send').click();
    await page.locator('#confirm-submit').click();
    return page.evaluate(() => new URL(window.auditTarget).searchParams.get('ui'));
  };
  assert.equal(await launchAudit(), 'atlas');
  await page.goto(url.href + '?ui=eims&theme=light');
  await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await page.getByText('Model loaded', { exact: true }).waitFor();
  assert.equal(await launchAudit(), 'eims');
  await page.goto(url.href + '?ui=eims&theme=dark&lang=ru');
  await page.locator('#portable-start-primary').getByRole('button', { name: /Демо/ }).first().click();
  await page.getByText('Модель загружена', { exact: true }).waitFor();
  await checkTarget(page.getByRole('combobox', { name: 'Ориентация камеры' }));
  await page.locator('#audit-send').click();
  const dialog = page.getByRole('dialog', { name: 'Передать реестр в Audit?' });
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /Исключено по правам · 0\s+Тегов к отправке · [1-9]/);
  assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'confirm-cancel');
  if (process.env.SCENE_EVIDENCE) await page.screenshot({ path: join(process.env.SCENE_EVIDENCE, 'preview-ru.png') });
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);
});

test('Portable IFC scene uses real ray picks, pixels, scope and reversible sections', { timeout: 60000 }, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', offline: true, viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(6000);
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
  page.on('popup', () => errors.push('Unexpected receiver'));
  const shot = async name => page.screenshot({
    path: process.env.SCENE_EVIDENCE && join(process.env.SCENE_EVIDENCE, name + '.png')
  });
  await page.goto(url.href + '?ui=atlas&theme=light&lang=en');
  await page.getByRole('button', { name: /New empty project/ }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.setInputFiles('#ifc-upload-input', twoPumps);
  await page.getByRole('button', { name: 'Import elements', exact: true }).click({ timeout: 15000 });
  await page.getByText(/Objects linked: 2\./).first().waitFor();
  const orientation = page.getByRole('combobox', { name: 'Camera orientation' });
  await orientation.focus();
  assert.equal(await page.locator('.vc-face:focus').count(), 0);
  await orientation.press('End');
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__.getViewer().getCameraAngles().polar > 175);
  for (const value of ['left', 'back', 'right', 'front', 'top', 'iso']) {
    await orientation.press('ArrowUp');
    assert.equal(await orientation.inputValue(), value);
  }
  await orientation.press('Tab');
  await orientation.selectOption('front');
  const state = () => page.evaluate(() => {
    const viewer = window.__TECTUM_RUNTIME__.getViewer();
    return { camera: viewer.captureCamera(), section: viewer.getSections() };
  });
  const positions = async () => {
    // A transition takes 260 ms, then verify that the camera has settled.
    await page.waitForTimeout(340);
    await page.waitForFunction(async () => {
      const viewer = window.__TECTUM_RUNTIME__.getViewer();
      const pose = JSON.stringify(viewer.captureCamera());
      await new Promise(requestAnimationFrame);
      return pose === JSON.stringify(viewer.captureCamera());
    });
    return page.evaluate(() => {
      const rt = window.__TECTUM_RUNTIME__;
      const viewer = rt.getViewer();
      const rect = document.getElementById('viewer').getBoundingClientRect();
      return ['P-001', 'P-002'].map(code => {
        const id = rt.getCatalog().tag(code).geometryIds[0];
        const pt = viewer.projectPoint(viewer.getElementCenter(id));
        const x = Math.round(rect.left + pt.x), y = Math.round(rect.top + pt.y);
        return { x, y, inBounds: pt.visible && document.elementFromPoint(x, y)?.matches('#viewer canvas'),
          displayed: viewer.isGeometryVisible(id) };
      });
    });
  };
  const pick = async (index, code) => {
    const point = (await positions())[index];
    assert.ok(point.inBounds, JSON.stringify(point));
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(target => window.__TECTUM_SCENE_DIAGNOSTICS__.activeTag === target, code);
    await page.mouse.move(0, 0);
  };
  const sample = async name => {
    const points = await positions();
    assert.ok(points.every(point => point.inBounds), JSON.stringify(points));
    const png = await shot(name);
    return page.evaluate(async ({ png, points }) => {
      const image = await window.createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))]));
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      return points.map(({ x, y }) => [...ctx.getImageData(x - 2, y - 2, 5, 5).data]);
    }, { png: png.toString('base64'), points });
  };
  const changed = (a, b) => a.filter((n, i) => Math.abs(n - b[i]) > 12).length;
  const cancelPreview = async (expectedVisible, expectedSelected) => {
    const before = await state();
    await page.locator('#audit-send').click();
    const note = await page.locator('#confirm-note').innerText();
    assert.match(note, /Tags in register · 2/);
    assert.ok(note.includes('With visible geometry · ' + expectedVisible), note);
    const scope = page.locator('#audit-selection');
    assert.ok(note.includes('Selected · ' + expectedSelected), note);
    assert.equal(await scope.inputValue(), expectedSelected ? 'selected' : 'all');
    if (expectedSelected) {
      assert.match(note, /Tags to send · 1/);
      await scope.press('End');
    }
    // The full permitted set includes hidden geometry but never widens the access policy.
    assert.equal(await scope.inputValue(), 'all');
    assert.match(await page.locator('#confirm-note').innerText(),
      /Excluded by access rules · 0\s+Tags to send · 2/);
    assert.equal(browser.contexts()[0].pages().length, 1);
    await shot('preview-' + expectedVisible);
    await page.keyboard.press('Escape');
    await page.locator('#confirm-dialog').waitFor({ state: 'hidden' });
    assert.deepEqual(await state(), before);
    assert.deepEqual(errors, []);
  };
  const original = await sample('scene-base');
  await pick(0, 'P-001');
  await page.locator('#scene-quick-hide').click();
  const hidden = await sample('scene-hide');
  assert.ok(changed(original[0], hidden[0]) > 35, 'first body must leave the framebuffer');
  assert.deepEqual((await positions()).map(p => p.displayed), [false, true]);
  const notification = await page.locator('#portal-toast').boundingBox();
  const camera = await orientation.boundingBox();
  assert.ok(notification && notification.y + notification.height < camera.y);
  await cancelPreview(1, 1);
  await pick(1, 'P-002');
  await pick(0, '');
  await page.locator('#scene-quick-restore').click();
  const restored = await sample('scene-restored');
  assert.ok(changed(restored[0], hidden[0]) > 35);
  assert.ok(changed(restored[0], original[0]) < 10, 'restored body matches initial color');
  await pick(1, 'P-002');
  await page.locator('#scene-quick-isolate').click();
  assert.deepEqual((await positions()).map(p => p.displayed), [false, true]);
  await page.locator('#scene-quick-isolate').click();
  await page.locator('#scene-selected-object').click();
  await page.locator('#tag-card').waitFor();
  assert.match(await page.locator('#tag-card').innerText(), /P-002/);
  await page.locator('#toggle-detail').click();
  await page.locator('#object-actions > summary').click();
  await page.locator('#clear-scene-selection').click();
  await orientation.selectOption('front');
  await positions();
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#tab-sections-btn').click();
  await page.locator('#sec-x').fill('50');
  await page.locator('#scene-tools-menu > summary').click();
  assert.equal((await state()).section.x, 50);
  await cancelPreview(2, 0);
  const clipped = await sample('scene-section');
  await page.locator('#scene-tools-menu > summary').click();
  await page.locator('#sec-reset').click();
  await page.locator('#scene-tools-menu > summary').click();
  const whole = await sample('scene-whole');
  assert.ok(changed(clipped[1], whole[1]) > 35);
  assert.ok(changed(clipped[0], whole[0]) < 10);
  for (const [width, height] of [[800, 768], [1024, 768], [800, 768], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await orientation.selectOption('front');
    const points = await positions();
    await shot('scene-' + width);
    assert.ok(points.every(point => point.inBounds && point.displayed), JSON.stringify({ width, points }));
  }
  assert.deepEqual(errors, []);
});

test('Portable Audit receiver sees only permitted rows and a late permission change blocks the workbook', { timeout: 40000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'edwall-transfer-'));
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  });
  const app = join(dir, 'EDWall-3D.html');
  await copyFile(process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html'), app);
  // Minimal file:// receiver. Keep the real popup, trusted handshake, port, workbook and receipt.
  await writeFile(join(dir, 'Audit-Portable.html'), [
    '<!doctype html><script>',
    'const nonce = location.hash.split("=")[1], channel = new MessageChannel();',
    'channel.port1.onmessage = ({data}) => {',
    '  window.packet = { count: data.count, bytes: Array.from(new Uint8Array(data.bytes)), source: data.source, links: data.documentLinks };',
    '  channel.port1.postMessage({type:"edwall.portable.receipt.v1", nonce, sha256:data.sha256, count:data.count, status:"received"});',
    '};',
    'opener.postMessage({ type:"edwall.portable.ready.v1", receiver:"Audit", nonce }, "*", [channel.port2]);',
    '</script>'
  ].join('\n'));
  const page = await browser.newPage({ locale: 'en-US', offline: true, viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(pathToFileURL(app).href + '?lang=en');
  await page.getByRole('button', { name: /New empty project/ }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.setInputFiles('#ifc-upload-input', twoPumps);
  await page.getByRole('button', { name: 'Import elements', exact: true }).click({ timeout: 15000 });
  await page.getByText(/Objects linked: 2\./).first().waitFor();
  // Emulate the browser folder handle only. The policy reader and transport run in the app.
  await page.evaluate(() => {
    window.allowed = ['P-001'];
    const project = window.__TECTUM_RUNTIME__.getCatalog();
    for (const code of ['P-001','P-002']) {
      const text = code + ' data';
      project.documents.addBytes({name:code+'.pdf',bytes:new TextEncoder().encode('%PDF-'+text),locations:[{label:'Page 1',page:1,text}]});
    }
    project.documents.addBytes({name:'shared.pdf',bytes:new TextEncoder().encode('%PDF-mixed'),
      locations:[{label:'Page 2',page:2,text:'P-001 and P-002'}]});
    project.db.prepare("UPDATE tags SET display_name = ?, excel_attributes_json = ? WHERE code = ?")
      .run('From worksheet',JSON.stringify([{label:'Status',value:'Private status'}]),'P-001');
    const folder = {
      queryPermission: async () => 'granted',
      async getFileHandle(name) {
        if (name !== 'audit-access.json') throw new Error('Unexpected file');
        return { getFile: async () => new File([
          JSON.stringify({ schema: 'edwall.3d.audit-access.v1', allow: window.allowed })
        ], name) };
      }
    };
    window.__TECTUM_RUNTIME__.store.getFolderHandle = () => folder;
  });
  const submit = async change => {
    await page.locator('#audit-send').click();
    await page.locator('#confirm-dialog').waitFor();
    assert.match(await page.locator('#confirm-note').innerText(), /Excluded by access rules · 1\s+Tags to send · 1/);
    if (change) await page.evaluate(() => { window.allowed = ['P-002']; });
    const opened = page.waitForEvent('popup');
    await page.locator('#confirm-submit').click();
    return opened;
  };
  const first = await submit(false);
  await page.locator('#audit-status[data-state="received"]').waitFor();
  assert.equal(await page.locator('#audit-status').count(), 1);
  assert.equal(await page.locator('#ifc-audit-status').textContent(), '');
  const packet = await first.evaluate(() => window.packet);
  assert.equal(packet.count, 1);
  assert.equal(packet.links,undefined);
  assert.equal(packet.source,'model');
  const zip = await JSZip.loadAsync(Uint8Array.from(packet.bytes));
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, />P-001</);
  assert.doesNotMatch(sheet, /P-002|shared[.]pdf|P-001[.]pdf|Private status|From worksheet/);
  await first.close();
  const second = await submit(true);
  await page.locator('#audit-status[data-state="error"]').waitFor();
  assert.match(await page.locator('#audit-status').innerText(), /access changed/);
  assert.equal(await second.evaluate(() => window.packet), undefined);
  await second.close();
  await page.evaluate(() => { window.allowed = []; });
  await page.locator('#audit-send').click();
  await page.getByText(/Tags excluded by access rules/).first().waitFor();
  assert.equal(page.context().pages().length, 1);
  await page.click('#portable-project-btn');
  await page.click('#portable-history-open');
  const history = page.locator('#portable-history');
  await history.getByText('Audit confirmed receipt', { exact: true }).waitFor();
  assert.equal(await history.locator('section').count(), 1);
  assert.match(await history.innerText(), /Records — 1/);
});

test('IFC issue exchange reopens a pinned view, discussion and visibility in a new local session', {timeout:80000}, async t => {
  const dir = process.env.SCENE_EVIDENCE || await mkdtemp(join(tmpdir(),'ifc-review-'));
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    if (!process.env.SCENE_EVIDENCE) await rm(dir,{recursive:true,force:true});
  });
  const errors=[];
  const open = async (lang) => {
    const page=await browser.newPage({locale:lang==='en'?'en-US':'ru-RU',offline:true,viewport:{width:1440,height:900}});
    page.setDefaultTimeout(8000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url());});
    const file=process.env.IFC_PORTABLE_HTML || join(process.cwd(),'release/EDWall-3D-Portable/EDWall-3D.html');
    await page.goto(pathToFileURL(file).href+'?lang='+lang+(lang==='ru'?'&ui=eims&theme=dark':'&ui=atlas&theme=light'));
    await page.getByRole('button',{name:/New empty project|Новый пустой проект/}).click();
    await page.waitForFunction(()=>!document.getElementById('ifc-upload-btn').disabled);
    await page.setInputFiles('#ifc-upload-input',twoPumps);
    await page.getByRole('button',{name:/^Import elements$|^Импортировать элементы$/}).click({timeout:15000});
    await page.getByText(/Objects linked: 2\.|Связано объектов: 2\./).first().waitFor();
    return page;
  };
  const dialog=async page=>{
    await page.click('#scene-tools-menu > summary');
    await page.click('#tab-scene-btn');
    await page.click('#issue-open');
    await page.waitForSelector('#issue-dialog[open]');
  };
  const capture=async(page,name)=>{
    const node=page.locator('#issue-dialog');
    await page.screenshot({path:join(dir,name+'.png')});
    const labels=await node.innerText();
    await writeFile(join(dir,name+'.txt'),labels);
    if (name.endsWith('-ru')) {
      assert.match(labels,/Скачать замечание/);
      assert.match(labels,/Ответственный/);
      assert.doesNotMatch(labels,/Assigned to|Download review|Your name/);
    } else assert.match(labels,/Download review/);
    await writeFile(join(dir,name+'.html'),await node.evaluate(d=>d.outerHTML));
    assert(await node.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  };
  const save=async(page,name)=>{
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#issue-save')]);
    assert.equal(download.suggestedFilename(),'Model review.bcfzip');
    await download.saveAs(join(dir,name));
    return JSZip.loadAsync(await readFile(join(dir,name)),{checkCRC32:true});
  };
  const pose=page=>page.evaluate(()=>{
    const v=window.__TECTUM_RUNTIME__.getViewer();
    const {camera,hidden}=v.issueScene();
    return {camera,hidden,section:v.getSections()};
  });
  const page=await open('en');
  try {
    await page.getByRole('combobox',{name:'Camera orientation'}).selectOption('front');
    await page.waitForTimeout(420);
    const pick=async code=>{
      const [x,y]=await page.evaluate(name=>{
        const rt=window.__TECTUM_RUNTIME__,v=rt.getViewer();
        const rect=document.querySelector('#viewer').getBoundingClientRect();
        const point=v.projectPoint(v.getElementCenter(rt.getCatalog().tag(name).geometryIds[0]));
        return [point.x+rect.left,point.y+rect.top];
      },code);
      await page.mouse.click(x,y);
      await page.waitForFunction(name=>window.__TECTUM_SCENE_DIAGNOSTICS__.activeTag===name,code);
    };
    await pick('P-001');
    await page.click('#scene-quick-hide');
    await pick('P-002');
    await page.click('#scene-tools-menu > summary');
    await page.click('#tab-sections-btn');
    await page.locator('#sec-x-min').fill('20');
    await page.click('#scene-tools-menu > summary');
    await dialog(page);
    await page.fill('#issue-title','Pump & clearance');
    await page.fill('#issue-assignee','Reviewer');
    await page.fill('#issue-author','Designer');
    await page.fill('#issue-comment','Check <opening> and clearance');
    const before=await pose(page);
    assert.equal(before.hidden.length,1);
    assert.equal(before.section.minX,20);
    const first=await save(page,'Model review.bcfzip');
    const key=Object.keys(first.files).find(k=>k.endsWith('/markup.bcf'));
    assert(key);
    const shape=key.replace('markup.bcf','viewpoint.bcfv'), png=key.replace('markup.bcf','snapshot.png');
    const view=await first.file(shape).async('string');
    assert.match(view,/<Selection><Component IfcGuid="1Q4MXLDEH3NAlX70Ogg8w7"/);
    assert.match(view,/<Exceptions><Component IfcGuid="3ej2w7Jjd0AHhSssKyZVqE"/);
    assert.match(view,/<ClippingPlane>/);
    const body=await first.file(key).async('string');
    assert(body.includes('urn:sha256:'+createHash('sha256').update(twoPumps.buffer).digest('hex')));
    await capture(page,'review-en');
    const peer=await open('ru');
    try {
      await dialog(peer);
      const original=await pose(peer);
      const upload=async bytes=>peer.setInputFiles('#issue-file',{name:'Review.bcfzip',mimeType:'application/zip',buffer:bytes});
      first.file(key,body.replace(/urn:sha256:[a-f0-9]{64}/,'urn:sha256:'+'0'.repeat(64)),{createFolders:false});
      await upload(await first.generateAsync({type:'nodebuffer'}));
      await peer.getByText(/Другая редакция модели/).waitFor();
      await capture(peer,'review-revision-ru');
      assert.deepEqual(await pose(peer),original);
      first.file(key,body.replace('</Topic>','<Description>Extra field</Description></Topic>'),{createFolders:false});
      await upload(await first.generateAsync({type:'nodebuffer'}));
      await peer.getByText(/описание, приоритет/).waitFor();
      await capture(peer,'review-loss-ru');
      assert.deepEqual(await pose(peer),original);
      await peer.setInputFiles('#issue-file',join(dir,'Model review.bcfzip'));
      await peer.waitForSelector('#issue-apply:visible');
      assert.equal(await peer.inputValue('#issue-assignee'),'Reviewer');
      assert.match(await peer.innerText('#issue-thread'),/Check <opening> and clearance/);
      await peer.fill('#issue-author','Reviewer');
      await peer.fill('#issue-comment','Проверено на модели');
      const second=await save(peer,'Reply.bcfzip');
      assert.equal(await second.file(shape).async('string'),view);
      assert.deepEqual(await second.file(png).async('nodebuffer'),await first.file(png).async('nodebuffer'));
      assert.match(await second.file(key).async('string'),/Проверено на модели/);
      await peer.setViewportSize({width:800,height:768});
      await capture(peer,'review-ru');
      await peer.setViewportSize({width:1440,height:900});
      await peer.click('#issue-apply');
      await peer.waitForSelector('#issue-dialog',{state:'hidden'});
      await peer.waitForTimeout(370);
      const after=await pose(peer);
      assert.deepEqual(after.section,before.section);
      assert.deepEqual(after.hidden,before.hidden);
      for (const [i,n] of before.camera.position.entries()) assert.ok(Math.abs(after.camera.position[i]-n)<1e-5);
      const visible=await peer.evaluate(()=>['P-001','P-002'].map(name=>{
        const rt=window.__TECTUM_RUNTIME__;
        return rt.getViewer().isGeometryVisible(rt.getCatalog().tag(name).geometryIds[0]);
      }));
      assert.deepEqual(visible,[false,true]);
      await peer.screenshot({path:join(dir,'review-applied.png')});
      await page.setInputFiles('#issue-file',join(dir,'Reply.bcfzip'));
      await page.getByText(/Проверено на модели/).waitFor();
      const corrupt=Buffer.from(await readFile(join(dir,'Reply.bcfzip')));
      const at=corrupt.indexOf(Buffer.from([137,80,78,71,13,10,26,10]));
      assert(at>0);
      corrupt[at+55]^=1;
      await page.setInputFiles('#issue-file',{name:'Review.bcfzip',mimeType:'application/zip',buffer:corrupt});
      await page.getByText(/Could not read or save this review/).waitFor();
      assert(await page.isHidden('#issue-apply'));
      await capture(page,'review-corrupt-en');
      await page.click('#issue-close');
      await page.click('#scene-quick-restore');
      await page.click('#scene-tools-menu > summary');
      await page.click('#tab-sections-btn');
      await page.click('#sec-reset');
      await page.click('#tab-scene-btn');
      await page.click('#reset-view');
      await page.waitForTimeout(420);
      await page.getByRole('combobox',{name:'Camera orientation'}).selectOption('front');
      await page.waitForTimeout(400);
      await page.click('#scene-quick-measure');
      const measures=()=>page.evaluate(()=>window.__TECTUM_RUNTIME__.getViewer().measurementState());
      for(const [index,code] of ['P-001','P-002','P-001'].entries()){
        const pt=await page.evaluate(name=>{
          const rt=window.__TECTUM_RUNTIME__,v=rt.getViewer();
          const rect=document.querySelector('#viewer').getBoundingClientRect();
          const point=v.projectPoint(v.getElementCenter(rt.getCatalog().tag(name).geometryIds[0]));
          return [point.x+rect.left,point.y+rect.top];
        },code);
        pt[1]+=index===2?12:0;
        assert(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.matches('#viewer canvas'),pt),
          'Measurement target outside the visible scene: '+JSON.stringify(pt));
        await page.mouse.click(...pt);
        await page.waitForFunction(n=>window.__TECTUM_RUNTIME__.getViewer().measurementState()?.points.length===n,index+1);
        if(index===1) assert.match(await page.innerText('#measure-banner'),/rounded to 1 mm/);
      }
      const measured=await measures();
      assert.equal(measured.points.length,3);
      assert.notDeepEqual(measured.points[0],measured.points[2]);
      await saveView(page,'Surface measurements');
      await page.click('#scene-tools-menu > summary');
      await page.click('#measure-clear');
      await page.click('#scene-tools-menu > summary');
      assert.equal(await measures(),null);
      if (!await page.isVisible('#view-list')) await page.click('#catalog-toggle-sets');
      await page.locator('#view-list .set-button').filter({hasText:'Surface measurements'}).click();
      await page.waitForFunction(()=>window.__TECTUM_RUNTIME__.getViewer().measurementState()?.points.length===3);
      assert.deepEqual(await measures(),measured);
      const wrong=await page.evaluate(()=>{
        const v=window.__TECTUM_RUNTIME__.getViewer();
        return v.restoreMeasurements({...v.measurementState(),revision:'0'.repeat(64)});
      });
      assert.equal(wrong,false);
      assert.deepEqual(await measures(),measured);
      await page.screenshot({path:join(dir,'restored-picks.png')});
      await page.click('#scene-tools-menu > summary');
      await page.click('#measure-clear');
      assert.equal(await measures(),null);
      await page.click('#scene-tools-menu > summary');
      const revised={...twoPumps,name:'revised.ifc',buffer:Buffer.from(twoPumps.buffer.toString()
        .replace(/^#15=.*\r?\n/m,'').replace('(#15,#19)','(#19)'))};
      for (const [client,lang] of [[page,'en'],[peer,'ru']]) {
        const initial=await pose(client);
        if (!await client.isVisible('#audit-open')) await client.click('#catalog-toggle-model');
        await client.click('#audit-open');
        await client.setInputFiles('#audit-before',twoPumps);
        await client.setInputFiles('#audit-after',revised);
        await client.click('#audit-submit');
        const lost=client.locator('#audit-rows tr').filter({hasText:'P-001'});
        await lost.waitFor();
        const reason=lang==='en'?'Missing in revision B':'Нет в ревизии B';
        assert((await lost.innerText()).includes(reason),await lost.innerText());
        const show=lost.getByRole('button',{name:/View in revision A|Показать в редакции A/});
        const pane=client.locator('.revision-preview');
        for(let i=0;i<(lang==='en'?10:1);i++){
          await show.click();
          await pane.getByText(/Current project unchanged|Текущий проект не изменён/).waitFor();
          assert.equal(await pane.locator('canvas').count(),1);
          if (!i) {
            await client.waitForTimeout(350);
            const pixels=await pane.locator('canvas').screenshot();
            await writeFile(join(dir,'prior-'+lang+'.png'),pixels);
            const drawn=await client.evaluate(async bytes=>{
              const im=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
              const ctx=new OffscreenCanvas(im.width,im.height).getContext('2d');
              ctx.drawImage(im,0,0);
              const data=new Uint32Array(ctx.getImageData(0,0,im.width,im.height).data.buffer);
              return Array.from(data).filter((v,i)=>v!==data[i-i%im.width]).length;
            },Array.from(pixels));
            assert(drawn>500,'The earlier scene is empty');
            await client.screenshot({path:join(dir,'revision-'+lang+'.png')});
            const audit=client.locator('#audit-dialog');
            await writeFile(join(dir,'revision-'+lang+'.txt'),await audit.innerText());
            await writeFile(join(dir,'revision-'+lang+'.html'),await audit.evaluate(d=>d.outerHTML));
          }
          await pane.locator('button').click();
          assert.equal(await pane.locator('canvas').count(),0);
          assert.deepEqual(await pose(client),initial);
        }
        const [report]=await Promise.all([client.waitForEvent('download'),client.click('#audit-export')]);
        assert.equal(report.suggestedFilename(),'ifc-audit.xlsx');
        const path=join(dir,'revision-'+lang+'.xlsx');
        await report.saveAs(path);
        const book=await JSZip.loadAsync(await readFile(path),{checkCRC32:true});
        const cells=(await Promise.all(book.file(/^xl\/.*\.xml$/).map(x=>x.async('string')))).join('');
        assert(cells.includes('P-001')&&cells.includes(reason));
        await show.click();
        await client.setInputFiles('#audit-before',revised);
        assert(await pane.isHidden());
        assert(await client.isHidden('#audit-export'));
        assert.equal(await client.locator('#audit-rows tr').count(),0);
        await client.click('#audit-close');
        assert.deepEqual(await pose(client),initial);
      }
      assert.deepEqual(errors,[]);
    } catch(error) {
      await peer.screenshot({path:join(dir,'peer-failure.png')});
      console.error(errors,await peer.innerText('#issue-notice'));
      throw error;
    }
  } catch(error) {
    await page.screenshot({path:join(dir,'review-failure.png')});
    console.error(errors,await page.innerText('#issue-notice'));
    throw error;
  }
});

test('Spatial Studio follows the system and keeps the model available across density changes', {timeout:45000}, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, colorScheme:'dark', viewport:{ width:1366, height:768 } });
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  await page.goto(url.href + '?lang=en');
  await page.locator('.portable-brand .theme-trigger').click();
  assert.deepEqual(await appearance(page), ['auto','dark','theme']);
  await page.locator('#themes input[value=studio]').click();
  await page.locator('#themes input[name=compact]').click();
  await apply(page);
  await page.locator('#portable-start-primary').getByRole('button',{name:'Demo',exact:true}).click();
  await page.getByText('Model loaded',{exact:true}).waitFor();
  assert.equal(await family(page),'studio');
  assert.equal(await page.locator('html').getAttribute('data-density'),'compact');
  await page.emulateMedia({colorScheme:'light'});
  await page.locator('html[data-theme=light]').waitFor();
  await page.keyboard.press('Control+k');
  await page.locator('#cmd-palette-input').waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1024,height:768});
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),1024);
});
