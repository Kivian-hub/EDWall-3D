import { grantLocalSnapshot } from './snapshot-policy-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import { startPortal } from '../server/server.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

const portableFile = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
const screensDir = process.env.TD02_SCREENS_DIR || '';

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeTwoPagePdf(page1Text, page2Text) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ compress: false });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(12).text(page1Text);
    doc.addPage().fontSize(12).text(page2Text);
    // An unmistakable page-two marker verifies the rendered page, independently of the URL.
    doc.rect(85, 110, 220, 72).fill('#ed127c');
    doc.end();
  });
}

async function launchEdge() {
  const executablePath = process.env.IFC_CHROMIUM_EXECUTABLE;
  return chromium.launch({
    ...(executablePath ? { executablePath } : { channel: process.env.IFC_BROWSER || 'msedge' }),
    args: [
      '--disable-background-networking', '--disable-component-update', '--disable-quic',
      '--disable-sync', '--no-first-run', '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=127.0.0.1', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
    ]
  });
}

async function maybeShot(page, filename) {
  if (!screensDir) return;
  await mkdir(screensDir, { recursive: true });
  await page.screenshot({ path: join(screensDir, filename) });
}

test('D1: Portable and Desktop preserve Registry -> Object -> Document (p. 2) -> Same Row focus', { timeout: 120000 }, async (t) => {
  const pdfBytes = await makeTwoPagePdf('Equipment dossier cover', 'Inspection datasheet for valve V3_NE_HI on page 2');
  const csvRegister = Buffer.from('Tag,Status,Note\nV3_NE_HI,Ready,Main bypass valve\nNEW-007,Pending,Unlinked spare\n', 'utf8');
  const browser = await launchEdge();
  t.after(() => browser.close());

  for (const mode of ['Portable', 'Desktop']) {
    const dir = mode === 'Desktop' ? await mkdtemp(join(tmpdir(), 'td02-d1-')) : null;
    const portal = mode === 'Desktop' ? await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') }) : null;
    t.after(async () => {
      await portal?.close();
      if (dir) await rm(dir, { recursive: true, force: true });
    });

    const page = await browser.newPage({
      locale: 'en-US',
      offline: mode === 'Portable',
      viewport: { width: 1420, height: 860 }
    });
    const errors = [];
    const external = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && (mode === 'Portable' || new URL(r.url()).origin !== portal.url)) external.push(r.url());
    });
    page.setDefaultTimeout(20000);

    await page.goto(mode === 'Portable' ? pathToFileURL(portableFile).href : portal.url);
    if (mode === 'Portable') {
      await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
      await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true);
    }
    await page.getByText('Model loaded', { exact: true }).waitFor();

    // Upload synthetic 2-page PDF mentioning V3_NE_HI on page 2
    await page.locator('#catalog-toggle-data').click();
    await page.locator('#documents-open').click();
    await page.locator('#documents-dialog[open]').waitFor();
    await page.locator('#documents-file').setInputFiles({
      name: 'valve-dossier.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBytes
    });
    await page.locator('#documents-submit').click();
    await page.waitForFunction(() => /Saved version 1/i.test(document.getElementById('documents-status')?.textContent || ''));
    await page.locator('#documents-close').click();
    await page.locator('#documents-dialog').waitFor({ state: 'hidden' });

    // Import synthetic CSV register with V3_NE_HI (linked) and NEW-007 (no 3D)
    await page.locator('#excel-open').click();
    await page.locator('#excel-dialog[open]').waitFor();
    await page.locator('#excel-file').setInputFiles({
      name: 'd1-register.csv',
      mimeType: 'text/csv',
      buffer: csvRegister
    });
    await page.locator('#excel-link-preview details').first().waitFor();
    await page.locator('#excel-submit').click();
    await page.locator('#excel-tables-panel').waitFor({ state: 'visible' });

    // Filter to V3_NE_HI and activate matching row by keyboard Enter
    await page.fill('#excel-table-filter', 'V3_NE_HI');
    await page.waitForFunction(() => {
      const tags = document.querySelectorAll('#excel-sheet-table tbody [data-sheet-tag]');
      return tags.length === 1 && tags[0].dataset.sheetTag === 'V3_NE_HI';
    });
    const rowBtn = page.locator('#excel-sheet-table tbody [data-sheet-tag="V3_NE_HI"]').first();
    await rowBtn.waitFor({ state: 'visible' });
    await rowBtn.press('Enter');

    // Verify linked 3D object is picked and card exposes direct PDF p. 2 anchor
    await page.waitForFunction(() => (window.__TECTUM_SCENE_DIAGNOSTICS__?.picked ?? 0) >= 1 && window.__TECTUM_ACTIVE_TAG__?.()?.code === 'V3_NE_HI');
    const anchorBtn = page.locator('#tag-card .card-document-anchor-btn').filter({ hasText: /^Open valve-dossier\.pdf, page 2$/ });
    await anchorBtn.waitFor({ state: 'visible' });
    assert.match(await anchorBtn.innerText(), /Open valve-dossier\.pdf, page 2/);

    // Open linked PDF at page 2 and verify exact anchor + Back to registry row
    await anchorBtn.click();
    await page.locator('#documents-dialog[open]').waitFor();
    const pdf = page.locator('#documents-pdf-page');
    await pdf.waitFor({ state: 'visible' });
    assert.match(await pdf.getAttribute('aria-label'), /2$/);
    await page.bringToFront();
    await pdf.scrollIntoViewIfNeeded();
    let painted = false;
    const paintDeadline = Date.now() + 20000;
    while (!painted && Date.now() < paintDeadline) {
      await delay(250);
      const png = await pdf.screenshot();
      painted = await page.evaluate(async (bytes) => {
        const image = await window.createImageBitmap(new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))]));
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0);
        const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
        image.close();
        let count = 0;
        for (let j = 0; j < rgba.length; j += 4) {
          if (rgba[j] > 215 && rgba[j + 1] < 40 && Math.abs(rgba[j + 2] - 124) < 20) count++;
        }
        return count > 500;
      }, png.toString('base64'));
    }
    await maybeShot(page, mode + '-pdf.png');
    assert.ok(painted, mode + ' PDF page 2 was not painted');

    const toggle = page.locator('#documents-pdf-full');
    await toggle.click();
    const full = page.locator('#documents-pdf-preview');
    await full.waitFor({ state: 'visible' });
    assert.match(await full.getAttribute('src'), /#page=2\b/);
    assert.equal(await pdf.isVisible(), false);
    await toggle.click();
    await pdf.waitFor({ state: 'visible' });
    assert.equal(await full.isVisible(), false);
    const docBackRow = page.locator('#documents-return-row');
    await docBackRow.waitFor({ state: 'visible' });
    assert.match(await docBackRow.innerText(), /Back to registry row 2/);
    await docBackRow.click();

    // Verify original row, filter and keyboard focus restored
    await page.locator('#excel-tables-panel').waitFor({ state: 'visible' });
    assert.equal(await page.inputValue('#excel-table-filter'), 'V3_NE_HI');
    // Reopening the sheet renders the panel before its row receives focus.
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-sheet-tag') === 'V3_NE_HI');
    const focusedTag = await page.evaluate(() => ({
      sheetTag: document.activeElement?.getAttribute?.('data-sheet-tag') || '',
      currentRow: document.querySelector('#excel-sheet-table tbody tr[aria-current="true"]')?.dataset.row || ''
    }));
    assert.equal(focusedTag.sheetTag, 'V3_NE_HI');
    assert.equal(focusedTag.currentRow, '2');

    // Verify unlinked row NEW-007 remains inspectable with No 3D link state
    await page.fill('#excel-table-filter', 'NEW-007');
    const unlinkedBtn = page.locator('#excel-sheet-table tbody [data-sheet-tag="NEW-007"]').first();
    await unlinkedBtn.waitFor({ state: 'visible' });
    await unlinkedBtn.click();
    await page.locator('#tag-card').getByText('No 3D', { exact: true }).waitFor();

    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('D2: NWD tree shows independent Selected/Hidden/Not loaded states, real scene counters, and manual load after reload', { timeout: 120000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'td02-d2-'));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  const browser = await launchEdge();
  t.after(async () => {
    await browser.close();
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  });

  // Create isolated clean project with NWD model only
  const createResp = await fetch(portal.url + '/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'D2 NWD Project' })
  });
  assert.ok(createResp.ok);
  const { path: projPath } = await createResp.json();
  const projBase = projPath.endsWith('/') ? projPath : projPath + '/';
  const uploadResp = await fetch(portal.url + projBase + 'api/models', {
    method: 'POST',
    headers: { 'x-model-name': 'plant-d2.nwd' },
    body: nwdWithProperties()
  });
  assert.equal(uploadResp.status, 201);

  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1420, height: 860 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);

  // Hold only the first worker request so a tiny fixture has a deterministic
  // cancellation window. The next open must use a new worker and real bytes.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    let paused;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (!paused && message?.type === 'nwOpen' && !sessionStorage.getItem('held-first-open')) {
        sessionStorage.setItem('held-first-open', '1');
        paused = this;
        window.firstOpenPaused = true;
        return;
      }
      return send.call(this, message, ...rest);
    };
    Worker.prototype.terminate = function () {
      if (this === paused) window.firstWorkerStopped = true;
      return terminate.call(this);
    };
  });
  await page.goto(portal.url + projPath);
  await page.waitForFunction(() => window.firstOpenPaused);
  const stop = page.locator('#scene-stop-layer');
  await stop.waitFor();
  await stop.press('Enter');
  await page.waitForFunction(() => window.firstWorkerStopped);
  const retry = page.locator('#scene-retry-btn');
  await retry.waitFor();
  assert.equal(await page.locator('#show-model-support').isVisible(), false);
  assert.equal(await page.locator('#model-fed-list input:checked').count(), 0);
  assert.equal(await page.locator('#model-fed-list .model-fed-item').count(), 1);
  assert.equal(await page.locator('#ifc-upload-btn').isEnabled(), true);
  await retry.press('Enter');
  const tree = page.locator('#tag-tree');
  const rootRow = tree.locator('.nwd-row').filter({ hasText: 'TestPlant' }).first();
  await rootRow.waitFor({ state: 'visible' });

  // 1. Start: unloaded, 0 objects rendered
  assert.equal(await rootRow.getAttribute('data-unloaded'), 'true');
  assert.equal(await rootRow.getAttribute('data-hidden'), 'false');
  await rootRow.locator('.tree-state-pill.is-unloaded').waitFor({ state: 'visible' });
  assert.equal(await rootRow.locator('.tree-state-pill.is-unloaded').innerText(), 'Not loaded');
  const diagBefore = await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__);
  assert.equal(diagBefore.visible, 0);

  // 2. Expand node: still unloaded (expanding != loading, collapsed != hidden)
  await rootRow.locator('.nwd-exp').click();
  const childRow = tree.locator('.nwd-row').filter({ hasText: 'V-101' }).first();
  await childRow.waitFor({ state: 'visible' });
  assert.equal(await childRow.getAttribute('data-unloaded'), 'true');
  assert.equal(await childRow.getAttribute('data-hidden'), 'false');
  assert.equal(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__.visible), 0);

  // 3. Load branch manually
  await rootRow.locator('.nwd-geometry').click();
  await page.waitForFunction(() => (window.__TECTUM_SCENE_DIAGNOSTICS__?.visible ?? 0) > 0);
  const diagLoaded = await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__);
  assert.ok(diagLoaded.visible > 0);
  assert.equal(await childRow.getAttribute('data-unloaded'), 'false');

  // 4. Select V-101 -> Selected pill visible, picked > 0
  await childRow.locator('.nwd-name').click();
  await page.waitForFunction(() => (window.__TECTUM_SCENE_DIAGNOSTICS__?.picked ?? 0) > 0);
  assert.equal(await childRow.getAttribute('data-selected'), 'true');
  assert.equal(await childRow.getAttribute('data-hidden'), 'false');
  assert.equal(await childRow.locator('.tree-state-pill.is-selected').innerText(), 'Selected');

  // 5. Hide selected via prominent Scene tools quick bar -> real draw/pick counters drop, row stays Selected AND Hidden
  await page.locator('#scene-quick-hide').click();
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.picked === 0 && window.__TECTUM_SCENE_DIAGNOSTICS__?.hiddenCount > 0);
  const diagHidden = await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__);
  assert.equal(diagHidden.picked, 0);
  assert.ok(diagHidden.visible < diagLoaded.visible, 'Hiding object must reduce rendered object count');
  assert.equal(await childRow.getAttribute('data-selected'), 'true', 'Row must remain selected while hidden');
  assert.equal(await childRow.getAttribute('data-hidden'), 'true', 'Row must show independent hidden state');
  assert.equal(await childRow.locator('.tree-state-pill.is-selected').innerText(), 'Selected');
  assert.equal(await childRow.locator('.tree-state-pill.is-hidden').innerText(), 'Hidden');

  // Verify EN -> RU switch updates tree state pills cleanly
  const languageSwitch = page.locator('#header-utilities .language-switch');
  const backToTree = page.locator('#catalog-return-source');
  const selection = page.locator('#selection-panel');
  const selectionActions = selection.locator('.selection-actions');
  async function assertSelectionLabels(back, count, color, exportXlsx) {
    assert.equal(await backToTree.innerText(), back);
    assert.equal(await selection.locator('.selection-count').innerText(), count);
    assert.equal(await selectionActions.getByRole('button', { name: color, exact: true }).count(), 1);
    assert.equal(await selectionActions.getByRole('button', { name: exportXlsx, exact: true }).count(), 1);
  }
  await assertSelectionLabels('Back to tree', 'NWD nodes — 1', 'Color selection', 'Export XLSX');
  await languageSwitch.click();
  await assertSelectionLabels('Вернуться к дереву', 'Узлов NWD — 1', 'Окрасить выборку', 'Экспорт XLSX');
  assert.deepEqual(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__), diagHidden);
  assert.equal(await childRow.locator('.tree-state-pill.is-selected').innerText(), 'Выделено');
  assert.equal(await childRow.locator('.tree-state-pill.is-hidden').innerText(), 'Скрыто');
  const actions = page.locator('#active-project option:is([value=new],[value=delete])');
  const toast = page.locator('#portal-toast');
  await maybeShot(page, 'hidden-ru.png');
  assert.deepEqual(await actions.allTextContents(), ['Новый проект…', 'Удалить этот проект…']);
  assert.equal(await toast.locator('span').innerText(), 'Выбранные элементы скрыты');
  assert.equal(await toast.locator('button').innerText(), 'Отменить');
  await languageSwitch.click();
  await assertSelectionLabels('Back to tree', 'NWD nodes — 1', 'Color selection', 'Export XLSX');

  assert.deepEqual(await actions.allTextContents(), ['New project…', 'Delete this project…']);
  assert.equal(await toast.locator('span').innerText(), 'Selected elements hidden');
  assert.equal(await toast.locator('button').innerText(), 'Undo');

  // 6. Restore visibility -> geometry returns without dropping selection
  await page.locator('#scene-quick-restore').click();
  await page.waitForFunction((expected) => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible === expected && window.__TECTUM_SCENE_DIAGNOSTICS__?.picked > 0, diagLoaded.visible);
  assert.equal(await childRow.getAttribute('data-selected'), 'true');
  assert.equal(await childRow.getAttribute('data-hidden'), 'false');

  await backToTree.click();
  assert.equal(await childRow.locator('.nwd-name').evaluate(node => node === document.activeElement), true);
  await childRow.getByRole('checkbox').check();
  const exportAction = selectionActions.getByRole('button', { name: 'Export XLSX', exact: true });
  await exportAction.focus();
  await languageSwitch.evaluate(node => node.click());
  const exportActionRu = selectionActions.getByRole('button', { name: 'Экспорт XLSX', exact: true });
  assert.equal(await exportActionRu.evaluate(node => node === document.activeElement), true);
  await languageSwitch.evaluate(node => node.click());
  assert.equal(await exportAction.evaluate(node => node === document.activeElement), true);

  // 7. Reload page -> NWD branch stays unloaded until user manually loads it
  await page.reload();
  const rootAfterReload = page.locator('#tag-tree .nwd-row').filter({ hasText: 'TestPlant' }).first();
  await rootAfterReload.waitFor({ state: 'visible' });
  assert.equal(await rootAfterReload.getAttribute('data-unloaded'), 'true');
  assert.equal(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible ?? 0), 0);

  assert.deepEqual(errors, []);
  await page.close();
});

test('D3 & D4: Both Viewers (R1/R2, 20/40m, docs, errors), EN/RU at 1420/800, keyboard focus return, zero byte mutation', { timeout: 180000 }, async (t) => {
  const pdfBytes = await makeTwoPagePdf('Snapshot cover page', 'Snapshot anchor for V3_NE_HI on page 2');
  const dir = await mkdtemp(join(tmpdir(), 'td02-d34-'));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  const viewerPort = 18779;
  const viewerUrl = `http://127.0.0.1:${viewerPort}/report-model.html`;
  const viewerProc = spawn(process.execPath, [join(process.cwd(), 'metabase', 'model-server.mjs')], {
    env: { ...process.env, TECTUM_VIEWER_PORT: String(viewerPort), TECTUM_IFC_ORIGIN: portal.url },
    stdio: 'ignore'
  });
  const browser = await launchEdge();
  t.after(async () => {
    await browser.close();
    if (viewerProc.exitCode === null) { viewerProc.kill(); await once(viewerProc, 'exit'); }
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  });

  for (let i = 0; i < 50; i++) {
    if (viewerProc.exitCode !== null) throw new Error('Viewer process exited early');
    if (await fetch(viewerUrl).then((r) => r.ok, () => false)) break;
    await delay(100);
  }

  const origin = new URL(viewerUrl).origin;
  // A successful client-side fallback can hide an unavailable packaged IFC worker.
  const mesh = await fetch(origin + '/api/models/default/mesh');
  assert.equal(mesh.status, 200);
  const bytes = Buffer.from(await mesh.arrayBuffer());
  assert.equal(bytes.toString('ascii', 0, 4), 'P3DM');
  const metadata = JSON.parse(bytes.subarray(-bytes.readUInt32LE(20)).toString('utf8'));
  assert.equal(metadata.elements.length, 130); // IFC product shapes, including hidden geometry
  assert.equal(bytes.readUInt32LE(12), metadata.elements.length);
  assert.ok(metadata.elements.some(([guid]) => guid === '2Demo00000000000000121')); // EL201
  const upload = await fetch(portal.url + '/api/documents', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'inspection.pdf', content: pdfBytes.toString('base64'),
      locations: [{ page: 2, label: 'p.2', text: 'Inspection V3_NE_HI' }] })
  });
  assert.equal(upload.status, 201);
  const endpoint = '/api/documents?tag=V3_NE_HI';
  const mentions = await fetch(origin + endpoint);
  assert.equal(mentions.status, 200);
  const payload = await mentions.json();
  assert.deepEqual(payload, await (await fetch(portal.url + endpoint)).json());
  assert.equal(payload.mentions[0].page, 2);
  assert.deepEqual((await (await fetch(origin + '/api/documents?tag=v3_ne_hi')).json()).mentions, []);
  assert.equal((await fetch(origin + '/api/documents')).status, 400);
  assert.equal((await fetch(origin + endpoint + '&tag=other')).status, 400);
  assert.equal((await fetch(origin + '/api/documents/1/file')).status, 404);
  assert.equal((await fetch(origin + endpoint, { method: 'POST' })).status, 405);
  assert.equal((await fetch(origin + endpoint, { headers: { 'x-forwarded-for': '127.0.0.1' } })).status, 403);

  // --- Part A: Publish R1 and R2 from Portable + verify zero byte mutation across EN->RU->EN ---
  const authorPage = await browser.newPage({ locale: 'en-US', offline: true, acceptDownloads: true, viewport: { width: 1420, height: 860 } });
  const authorErrors = [];
  const authorExternal = [];
  authorPage.on('pageerror', (e) => authorErrors.push(e.message));
  authorPage.on('request', (r) => { if (/^https?:/.test(r.url())) authorExternal.push(r.url()); });
  authorPage.setDefaultTimeout(25000);

  await authorPage.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'estimate', { configurable: true, value: async () => ({ usage: 1048576, quota: 1073741824 }) });
  });
  await authorPage.goto(pathToFileURL(portableFile).href);
  await authorPage.locator('#portable-storage-estimate').waitFor({ state: 'visible' });
  // Live EN -> RU -> EN switch on Portable start screen without reload: storage estimate, connection & scene message update cleanly
  assert.match(await authorPage.locator('#portable-storage-estimate').innerText(), /^Browser storage:/);
  assert.equal(await authorPage.locator('#connection').innerText(), 'Select project folder');
  await authorPage.locator('#portable-project-dialog .language-switch').click();
  assert.match(await authorPage.locator('#portable-storage-estimate').innerText(), /^Хранилище браузера:/);
  assert.equal(await authorPage.locator('#connection').innerText(), 'Выберите папку проекта');
  assert.equal(await authorPage.locator('#scene-message').innerText(), 'Выберите папку проекта или создайте новый проект.');
  await authorPage.locator('#portable-project-dialog .language-switch').click();
  assert.match(await authorPage.locator('#portable-storage-estimate').innerText(), /^Browser storage:/);

  await authorPage.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await authorPage.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true);
  await authorPage.getByText('Model loaded', { exact: true }).waitFor();

  // Attach synthetic 2-page PDF mentioning V3_NE_HI on page 2
  await authorPage.locator('#workflow-nav .workflow-tab[data-workflow="documents"]').click();
  await authorPage.locator('#documents-dialog[open]').waitFor();
  await authorPage.locator('#documents-file').setInputFiles({ name: 'pump-passport.pdf', mimeType: 'application/pdf', buffer: pdfBytes });
  await authorPage.locator('#documents-submit').click();
  await authorPage.waitForFunction(() => /Saved version 1/i.test(document.getElementById('documents-status')?.textContent || ''));
  await authorPage.locator('#documents-close').click();
  await authorPage.locator('#documents-dialog').waitFor({ state: 'hidden' });

  // Verify database bytes SHA-256 are 100% unchanged across EN -> RU -> EN switch!
  const dbHashBefore = await authorPage.evaluate(() => Array.from(window.__TECTUM_RUNTIME__.getCatalog().exportBytes()));
  const shaBefore = sha256Hex(Buffer.from(dbHashBefore));
  await authorPage.locator('#settings-open').click();
  await authorPage.locator('#settings-dialog[open]').waitFor();
  await authorPage.locator('#settings-language').selectOption('ru');
  assert.equal(await authorPage.locator('html').getAttribute('lang'), 'ru');
  // Escape closes Settings and returns focus to #settings-open
  await authorPage.keyboard.press('Escape');
  await authorPage.locator('#settings-dialog').waitFor({ state: 'hidden' });
  await authorPage.waitForFunction(() => document.activeElement?.id === 'settings-open');
  const dbHashRu = await authorPage.evaluate(() => Array.from(window.__TECTUM_RUNTIME__.getCatalog().exportBytes()));
  assert.equal(sha256Hex(Buffer.from(dbHashRu)), shaBefore, 'Switching to RU must not mutate database bytes');
  await authorPage.locator('#header-utilities .language-switch').click();
  assert.equal(await authorPage.locator('html').getAttribute('lang'), 'en');
  const dbHashAfter = await authorPage.evaluate(() => Array.from(window.__TECTUM_RUNTIME__.getCatalog().exportBytes()));
  assert.equal(sha256Hex(Buffer.from(dbHashAfter)), shaBefore, 'Switching back to EN must not mutate database bytes');

  // Publish R1 bundle
  await authorPage.locator('#workflow-nav .workflow-tab[data-workflow="reports"]').click();
  await authorPage.locator('#snapshot-dialog[open]').waitFor();
  await Promise.all([authorPage.waitForEvent('download'), authorPage.locator('#snapshot-publish-confirm').click()]);
  await authorPage.locator('#snapshot-success').waitFor();
  const [r1BundleDl] = await Promise.all([authorPage.waitForEvent('download'), authorPage.locator('#snapshot-download-report-bundle').click()]);
  const r1Zip = await JSZip.loadAsync(await readFile(await r1BundleDl.path()));
  const lastR1 = await authorPage.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().settings.get('snapshot.last', null));
  assert.equal(lastR1.revision, 1);
  assert.equal(await authorPage.locator('#project-revision-badge').innerText(), 'R1');
  await authorPage.locator('#snapshot-close').click();

  // Add unlinked tag NO-GEOM-01 and publish R2 bundle
  await authorPage.evaluate(() => {
    window.__TECTUM_RUNTIME__.getCatalog().importExcel({
      name: 'Extra', source: 'extra.csv', sheet: 'Extra', headerRow: 1,
      headers: ['Tag', 'Status'], tagColumn: 0, rows: [['NO-GEOM-01', 'Planned']]
    });
  });
  await authorPage.locator('#workflow-nav .workflow-tab[data-workflow="reports"]').click();
  await authorPage.locator('#snapshot-dialog[open]').waitFor();
  await Promise.all([authorPage.waitForEvent('download'), authorPage.locator('#snapshot-publish-confirm').click()]);
  await authorPage.locator('#snapshot-success').waitFor();
  const [r2BundleDl] = await Promise.all([authorPage.waitForEvent('download'), authorPage.locator('#snapshot-download-report-bundle').click()]);
  const r2Zip = await JSZip.loadAsync(await readFile(await r2BundleDl.path()));
  assert.equal(await authorPage.locator('#project-revision-badge').innerText(), 'R2');
  await authorPage.locator('#snapshot-close').click();

  // Extract R1, R2, and unavailable R99 (viewer.html without viewer-data.json) into portal's snapshots folder
  const sid = lastR1.snapshotId;
  await grantLocalSnapshot(dir, sid, [1, 2, 95, 96, 99]);
  for (const [rev, zip] of [[1, r1Zip], [2, r2Zip]]) {
    const prefix = `r/${sid}/${rev}/`;
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir || !name.startsWith(prefix)) continue;
      const dest = join(dir, 'snapshots', sid, String(rev), name.slice(prefix.length));
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, await entry.async('nodebuffer'));
    }
  }
  for (const revision of [95, 96]) {
    const folder = join(dir, 'snapshots', sid, String(revision));
    await mkdir(folder, { recursive: true });
    const html = await r1Zip.file(`r/${sid}/1/viewer.html`).async('string');
    assert.match(html.slice(0, 2000), /frame-src 'none'/);
    const data = JSON.parse(await r1Zip.file(`r/${sid}/1/viewer-data.json`).async('string'));
    data.manifest.revision = revision;
    data.tags = [{ code: 'EL201', geometryIds: ['a'] }, { code: 'EL201', geometryIds: ['a', 'b'] }];
    if (revision === 96) data.tags.reverse();
    await writeFile(join(folder, 'viewer.html'), html);
    await writeFile(join(folder, 'viewer-data.json'), JSON.stringify(data));
  }
  const r99Dest = join(dir, 'snapshots', sid, '99', 'viewer.html');
  await mkdir(dirname(r99Dest), { recursive: true });
  await writeFile(r99Dest, await r1Zip.file(`r/${sid}/1/viewer.html`).async('nodebuffer'));

  // Capture Portable EN/RU screenshots at 1420 & 800 + assert zero overflow, live pluralization & current-language ARIA
  for (const code of ['en', 'ru']) {
    if (code === 'ru') await authorPage.locator('#header-utilities .language-switch').click();
    assert.equal(await authorPage.locator('html').getAttribute('lang'), code);
    const shownText = await authorPage.locator('#shown-count').innerText();
    if (code === 'ru') {
      assert.match(shownText, /^В кадре \d+ объект/);
      assert.doesNotMatch(shownText, /objects/i, 'Live EN->RU switch must localize shown-count noun');
    } else {
      assert.match(shownText, /^In frame \d+ object/);
    }
    const expectedSwitchAria = code === 'en' ? 'Switch interface to Russian' : 'Переключить интерфейс на английский';
    assert.equal(await authorPage.locator('#header-utilities .language-switch').getAttribute('aria-label'), expectedSwitchAria);
    for (const width of [1420, 800]) {
      await authorPage.setViewportSize({ width, height: 844 });
      await authorPage.waitForTimeout(250);
      assert.equal(await authorPage.evaluate(() => document.documentElement.scrollWidth), width, `Portable overflow at ${code} ${width}px`);
      await maybeShot(authorPage, `portable-${code}-${width}.png`);
    }
  }
  assert.deepEqual(authorExternal, []);
  assert.deepEqual(authorErrors, []);
  await authorPage.close();

  // --- Part B: D3 on Snapshot Viewer R1, R2 (20m & 40m, docs, unknown tag, no geometry, unavailable rev) ---
  const snapPage = await browser.newPage({ locale: 'en-US', viewport: { width: 1420, height: 844 } });
  const snapErrors = [];
  snapPage.on('pageerror', (e) => snapErrors.push(e.message));
  snapPage.setDefaultTimeout(25000);

  await snapPage.goto(`${portal.url}/r/${sid}/1/viewer.html#tag=V3_NE_HI&side=20&mode=context`);
  await snapPage.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true);
  await snapPage.waitForFunction(() => (document.getElementById('snapshot-report-status')?.textContent || '').includes('V3_NE_HI'));
  assert.match(await snapPage.locator('#snapshot-report-badge').innerText(), /Snapshot R1 · V3_NE_HI · Read-only/);
  const r1Diag20 = await snapPage.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__);
  assert.ok(r1Diag20.ids > 0 && r1Diag20.picked === r1Diag20.ids, 'R1 selected tag must not be clipped at 20m');

  // Switch to 40m and verify no clipping
  await snapPage.selectOption('#snapshot-report-side', '40');
  await snapPage.waitForFunction(() => (document.getElementById('snapshot-report-status')?.textContent || '').includes('cube 40 m'));
  const r1Diag40 = await snapPage.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__);
  assert.equal(r1Diag40.picked, r1Diag40.ids, 'R1 selected tag must not be clipped at 40m');

  // Linked document anchor in Snapshot Viewer
  await snapPage.locator('#snapshot-docs-panel > summary').click();
  const snapDocBtn = snapPage.locator('.snapshot-doc-btn').first();
  await snapDocBtn.waitFor({ state: 'visible' });
  assert.match(await snapDocBtn.innerText(), /Open pump-passport\.pdf, page 2/);
  await snapDocBtn.click();
  await snapPage.locator('.snapshot-doc-preview').waitFor({ state: 'visible' });
  assert.equal(await snapPage.locator('.snapshot-doc-tag').innerText(), 'V3_NE_HI');
  assert.equal(await snapPage.locator('.snapshot-doc-excerpt').count(), 0);
  await snapPage.locator('#snapshot-doc-preview-back').click();

  // A directly opened revision has no originating report.
  assert.equal(await snapPage.locator('#snapshot-report-back').isVisible(), false);

  // Snapshot Viewer EN/RU screenshots at 1420 & 800 + language persistence
  for (const code of ['en', 'ru']) {
    if (code === 'ru') await snapPage.locator('#snapshot-report-actions .language-switch').click();
    assert.equal(await snapPage.locator('html').getAttribute('lang'), code);
    for (const width of [1420, 800]) {
      await snapPage.setViewportSize({ width, height: 844 });
      await snapPage.waitForTimeout(200);
      assert.equal(await snapPage.evaluate(() => document.documentElement.scrollWidth), width, `Snapshot viewer overflow at ${code} ${width}px`);
      await maybeShot(snapPage, `snapshot-viewer-${code}-${width}.png`);
    }
  }
  await snapPage.setViewportSize({ width: 1420, height: 844 });
  // Switch back to EN, test unknown tag on R1 in EN and RU + recovery button
  await snapPage.locator('#snapshot-report-actions .language-switch').click();
  await snapPage.evaluate(() => { location.hash = '#tag=NO_SUCH_TAG&side=20&mode=context'; });
  await snapPage.waitForFunction(() => /Tag NO_SUCH_TAG is absent from this revision\./.test(document.getElementById('snapshot-report-status')?.textContent || ''));
  await snapPage.locator('#snapshot-report-actions .language-switch').click();
  assert.match(await snapPage.locator('#snapshot-report-status').innerText(), /Тег NO_SUCH_TAG отсутствует в этой редакции\./);
  await snapPage.locator('#snapshot-report-reset-overview').click();
  await snapPage.waitForFunction(() => (document.getElementById('snapshot-report-status')?.textContent || '').includes('Выберите тег'));
  await snapPage.locator('#snapshot-report-actions .language-switch').click();

  // R2 has NO-GEOM-01 -> localized no-geometry state
  await snapPage.goto(`${portal.url}/r/${sid}/2/viewer.html#tag=NO-GEOM-01&side=20&mode=context`);
  await snapPage.waitForFunction(() => /No geometry is linked to tag NO-GEOM-01\./.test(document.getElementById('snapshot-report-status')?.textContent || ''));
  assert.match(await snapPage.locator('#snapshot-report-badge').innerText(), /Snapshot R2/);
  await snapPage.locator('#snapshot-report-actions .language-switch').click();
  assert.match(await snapPage.locator('#snapshot-report-status').innerText(), /С тегом NO-GEOM-01 не связана геометрия\./);
  await snapPage.locator('#snapshot-report-actions .language-switch').click();

  // Unavailable revision R99 -> localized revision-unavailable error in EN & RU
  for (const revision of [95, 96]) {
    await snapPage.goto(`${portal.url}/r/${sid}/${revision}/viewer.html#tag=EL201`);
    const status = snapPage.locator('#snapshot-report-status[role=alert]');
    assert.match(await status.innerText(), /Multiple rows define tag EL201/);
    assert.equal(await snapPage.locator('canvas').count(), 0);
    await snapPage.locator('#snapshot-report-actions .language-switch').click();
    assert.match(await status.innerText(), /Тег EL201 указан в нескольких строках/);
    await maybeShot(snapPage, 'conflict-' + revision + '.png');
    await snapPage.locator('#snapshot-report-actions .language-switch').click();
  }
  await snapPage.goto(`${portal.url}/r/${sid}/99/viewer.html`);
  await snapPage.waitForFunction(() => /Snapshot revision 99 is unavailable\./.test(document.getElementById('snapshot-report-status')?.textContent || ''));
  await snapPage.locator('#snapshot-report-actions .language-switch').click();
  assert.match(await snapPage.locator('#snapshot-report-status').innerText(), /Редакция снимка 99 недоступна\./);
  assert.deepEqual(snapErrors, []);
  await snapPage.close();

  // --- Part C: Dashboard 3D Viewer (report-model.html) & Desktop web D4 checks + screenshots ---
  for (const [edition, targetUrl] of [['desktop', portal.url], ['viewer', viewerUrl]]) {
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1420, height: 844 } });
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.setDefaultTimeout(25000);
    await page.goto(targetUrl);
    if (edition === 'desktop') {
      await page.getByText('Model loaded', { exact: true }).waitFor();
    } else {
      await page.waitForFunction(() => (document.getElementById('status')?.textContent || '').includes('Select a tag in the report'));
    }

    const switchSel = edition === 'viewer' ? '.report-actions .language-switch' : '#header-utilities .language-switch';
    for (const code of ['en', 'ru']) {
      if (code === 'ru') {
        await page.setViewportSize({ width: 1420, height: 844 });
        await page.locator(switchSel).first().press('Enter');
        await page.waitForFunction(() => document.documentElement.lang === 'ru');
      }
      assert.equal(await page.locator('html').getAttribute('lang'), code);
      const expectedSwitch = code === 'en' ? 'Switch interface to Russian' : 'Переключить интерфейс на английский';
      assert.equal(await page.locator(switchSel).first().getAttribute('aria-label'), expectedSwitch);
      if (edition === 'viewer') {
        assert.equal(
          (await page.locator('#status').innerText()).trim(),
          code === 'en' ? 'Select a tag in the report' : 'Выберите тег в отчёте',
          'Dashboard Viewer empty hint must localize immediately on EN/RU toggle'
        );
      }
      for (const width of [1420, 800]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${edition} overflow at ${code} ${width}px`);
        // Keyboard Tab / Shift+Tab check
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await maybeShot(page, `${edition}-${code}-${width}.png`);
      }
    }
    // Verify language persists across reload
    await page.reload();
    await page.locator(switchSel).first().waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    if (edition === 'viewer') {
      await page.waitForFunction(() => (document.getElementById('status')?.textContent || '').trim() === 'Выберите тег в отчёте');
    }
    assert.deepEqual(errs, []);
    await page.close();
  }
});
