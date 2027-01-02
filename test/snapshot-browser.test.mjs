import { grantLocalSnapshot } from './snapshot-policy-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import JSZip from 'jszip';
import { readSnapshotArchive } from '../core/snapshot/archive.mjs';
import { startPortal } from '../server/server.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

function launchSnapshotBrowser() {
  return chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: [
      '--disable-background-networking', '--disable-component-update', '--disable-quic', '--disable-sync',
      '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
    ]
  });
}

async function assertNoReportCache(page) {
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name));
  const geometry = ['3d-portal-mesh-cache-v1', 'portal-nwd-session-index', 'tectum-nwd-branch-cache', 'tectum-geometry-stream-v1'];
  assert.deepEqual(databases.filter(name => geometry.includes(name)), [], 'reports keep decoded geometry and indexes in memory');
}

async function revealSnapshotOpener(page) {
  const nav = page.locator('#workflow-nav');
  await nav.waitFor({ state: 'visible', timeout: 15000 });
  const opener = nav.locator('[data-workflow="reports"]');
  await opener.waitFor({ state: 'visible', timeout: 15000 });
  return opener;
}

test('Portable publishes a verified pinned snapshot zip and advances only to a new revision', { timeout: 90000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'estimate', { configurable: true, value: async () => ({ usage: 1048576, quota: 1073741824 }) });
  });
  await page.goto(pathToFileURL(file).href);
  const primary = page.locator('#portable-start-primary');
  await primary.waitFor();
  assert.equal(await primary.getByRole('button', { name: 'Demo', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /New empty project/ }).count(), 1);
  assert.equal(await page.locator('#portable-open-opfs').count(), 0, 'file:// Portable must not offer OPFS');
  assert.match(await page.locator('#portable-storage-estimate').innerText(), /Browser storage: .* used of .* available/);
  await primary.getByRole('button', { name: /New empty project/ }).click();
  const opener = await revealSnapshotOpener(page);
  const snapshotDocument = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().documents.add({ name: 'snapshot-doc.docx', content: btoa('PK snapshot document'), locations: [{ label: 'Абзац 1', text: 'Document survives export.' }] }));
  assert.equal(snapshotDocument.revision, 1);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  assert.match(await page.locator('#snapshot-dialog').innerText(), /Publish snapshot/);

  const [download] = await Promise.all([
    page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()
  ]);
  const receipt = page.locator('#snapshot-dialog');
  const digest = receipt.locator('.snapshot-facts dd').last();
  await digest.waitFor({ state: 'visible' });
  assert.match(await digest.innerText(), /^[0-9a-f]{64}$/i);
  const dialogBox = await receipt.boundingBox();
  const digestBox = await digest.boundingBox();
  assert.ok(digestBox.x + digestBox.width <= dialogBox.x + dialogBox.width);
  assert.equal(await receipt.evaluate(node => node.scrollWidth > node.clientWidth), false);
  assert.equal(download.suggestedFilename().endsWith('.zip'), true);
  const downloadPath = await download.path();
  assert.ok(downloadPath);
  const archived = await readFile(downloadPath);
  const read = await readSnapshotArchive(new Uint8Array(archived));
  assert.equal(read.manifest.schema, 1);
  assert.equal(read.manifest.revision, 1);
  assert.equal(read.manifest.source, 'Portable HTML');
  assert.ok(read.manifest.snapshotId.length > 0);
  assert.equal(read.manifest.files.some(entry => entry.path === 'project.sqlite'), true);
  assert.deepEqual(read.manifest.counts, { tags: 0, documents: 1, objects: 0 });
  const documentBlob = read.manifest.files.find(entry => /^document-blobs\/[0-9a-f]{64}$/.test(entry.path));
  assert.ok(documentBlob, 'snapshot includes the external document blob');
  assert.equal(Buffer.from(read.files.get(documentBlob.path)).toString(), 'PK snapshot document');
  const exportedDbPath = join(tmpdir(), 'tectum-export-doc-' + Date.now() + '.sqlite');
  await writeFile(exportedDbPath, read.files.get('project.sqlite'));
  try {
    const exportedDb = openNodeDatabase(exportedDbPath);
    try { assert.deepEqual(exportedDb.prepare('SELECT name, revision FROM project_documents').all().map(row => ({ name: row.name, revision: row.revision })), [{ name: 'snapshot-doc.docx', revision: 1 }]); assert.equal(exportedDb.prepare('SELECT length(bytes) AS len FROM project_documents').get().len, 0, 'snapshot sqlite does not duplicate document bytes'); }
    finally { exportedDb.close(); }
  } finally { await rm(exportedDbPath, { force: true }); }
  await page.locator('#snapshot-success').waitFor();
  assert.match(await page.locator('#snapshot-success').innerText(), new RegExp(read.manifest.snapshotId));
  assert.match(await page.locator('#snapshot-dialog').innerText(), /Manifest SHA-256/);

  await page.locator('#snapshot-close').click();
  await opener.click();
  const nextText = await page.locator('#snapshot-dialog').innerText();
  assert.match(nextText, new RegExp('revision ' + (read.manifest.revision + 1)));
  assert.match(nextText, /Last published: revision 1/);
  await page.locator('#snapshot-close').click();
  await page.locator('#portable-project-btn').click();
  await page.locator('#portable-project-dialog[open]').waitFor();
  assert.match(await page.locator('#portable-archive-estimate').innerText(), /Project archive estimate: .*limit 1\.00 GB/);
  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Export .edwall.zip', exact: true }).click()
  ]);
  assert.match(zipDownload.suggestedFilename(), /\.edwall\.zip$/);
  const projectZipBytes = await readFile(await zipDownload.path());
  const projectZip = await JSZip.loadAsync(projectZipBytes);
  const archiveManifest = JSON.parse(await projectZip.file('backup-info.json').async('string'));
  assert.equal(archiveManifest.format, 'tectum-project');
  assert.equal(archiveManifest.archiveVersion, 1);
  assert.ok(archiveManifest.files.some(entry => entry.path === 'project.sqlite' && /^[0-9a-f]{64}$/.test(entry.sha256)));
  assert.ok(archiveManifest.files.some(entry => /^document-blobs\/[0-9a-f]{64}$/.test(entry.path)), 'project backup includes external document blobs');
  assert.deepEqual(errors, []);

  const importedPage = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const importErrors = [];
  importedPage.on('pageerror', error => importErrors.push(error.message));
  await importedPage.goto(pathToFileURL(file).href);
  await importedPage.locator('#portable-start-primary').waitFor({ state: 'visible' });
  await importedPage.locator('#portable-open-file').setInputFiles({ name: zipDownload.suggestedFilename(),
    mimeType: 'application/zip', buffer: await readFile(await zipDownload.path()) });
  await importedPage.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 15000 });
  const restoredSeries = await importedPage.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().settings.get('snapshot.series', null));
  assert.equal(restoredSeries.snapshotId, read.manifest.snapshotId);
  assert.equal(restoredSeries.nextRevision, 2);
  const importedDocument = await importedPage.evaluate(() => { const c = window.__TECTUM_RUNTIME__.getCatalog(); const doc = c.documents.list().find(item => item.name === 'snapshot-doc.docx'); const bytes = c.documents.file(doc.id).bytes; return { byteLength: bytes.byteLength, head: String.fromCharCode(...bytes.slice(0, 2)) }; });
  assert.deepEqual(importedDocument, { byteLength: 'PK snapshot document'.length, head: 'PK' });
  assert.deepEqual(importErrors, []);
  await importedPage.close();
});
test('Portable exposes direct import, documents and reports at desktop and 800px', { timeout: 90000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('button', { name: /New empty project/ }).click();
  const nav = page.locator('#workflow-nav');
  await nav.waitFor({ timeout: 15000 });
  assert.deepEqual(await nav.locator('.workflow-tab').allTextContents(),
    ['Import model', 'Import table', 'Documents', 'Reports', 'Advanced', 'Send register to Audit']);
  const appearance = page.locator('#theme-open');
  assert.equal(await appearance.isVisible(), true);
  assert.ok((await appearance.getAttribute('aria-label'))?.trim());
  await appearance.focus();
  await page.keyboard.press('Enter');
  await page.locator('#themes input[name="compact"]').press('Space');
  await page.locator('#themes select').selectOption('dark');
  await page.locator('#themes [data-save]').press('Enter');
  assert.equal(await page.locator('html').getAttribute('data-density'), 'compact');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.waitForFunction(() => document.activeElement?.id === 'theme-open');
  assert.equal(await page.locator('#soma-open').isVisible(), false);

  // A delayed dialog-close handler must not take focus back from a new target.
  const retained = await nav.evaluate(async node => {
    const from = node.querySelector('[data-workflow="import-model"]');
    const to = node.querySelector('[data-workflow="import-table"]');
    const dialog = document.getElementById('excel-dialog');
    from.focus();
    dialog.showModal();
    const closed = new Promise(done => dialog.addEventListener('close', () => requestAnimationFrame(done), { once: true }));
    dialog.close();
    to.focus();
    await closed;
    return document.activeElement === to;
  });
  assert.equal(retained, true);
  const modelChooser = page.waitForEvent('filechooser');
  await nav.getByRole('button', { name: 'Import model', exact: true }).click();
  assert.equal(await (await modelChooser).element().getAttribute('id'), 'ifc-upload-input');
  const tableChooser = page.waitForEvent('filechooser');
  await nav.getByRole('button', { name: 'Import table', exact: true }).click();
  assert.equal(await (await tableChooser).element().getAttribute('id'), 'excel-file');
  await page.keyboard.press('Escape');
  await nav.getByRole('button', { name: 'Documents', exact: true }).click();
  await page.locator('#documents-dialog[open]').waitFor();
  await page.locator('#documents-close').click();
  await nav.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  await page.locator('#snapshot-close').click();

  await nav.locator('summary.workflow-tab').click();
  assert.equal(await page.locator('.workflow-advanced-menu button').first().isVisible(), true);
  await page.keyboard.press('Escape');
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#catalog-pane-search').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.workflow-advanced').evaluate(node => node.open), false);
  assert.equal(await page.locator('#search-mode-ai, #ai-search-form').count(), 0);
  await nav.locator('summary.workflow-tab').click();
  assert.equal(await page.locator('.workflow-advanced-menu').getByRole('button', {name:'AI search'}).count(), 0);

  await page.setViewportSize({ width: 800, height: 768 });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
  assert.equal(await nav.isVisible(), true);
  assert.deepEqual(errors, []);
});
test('Portable Demo button opens the embedded demo from file:// without a folder picker or network', { timeout: 90000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  const demo = page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true });
  await demo.waitFor();
  await demo.click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 20000 });
  const result = await page.evaluate(async () => ({ tags: window.__TECTUM_RUNTIME__.getCatalog().tags().length,
    models: (await window.__TECTUM_RUNTIME__.store.listModelFiles()).length, dialog: document.getElementById('portable-project-dialog').open }));
  assert.ok(result.tags > 0, 'embedded demo registry should load');
  assert.ok(result.models > 0, 'embedded demo model should load');
  assert.equal(result.dialog, false);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
});
test('Portable refuses broken project files in the dialog and preserves the open project', { timeout: 90000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 768 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  await page.goto(pathToFileURL(file).href + '?lang=en');
  const dialog = page.locator('#portable-project-dialog');
  const input = page.locator('#portable-open-file');
  const alert = dialog.locator('.form-error[role=alert]');
  const retry = dialog.locator('[data-i18n="start.openFile"]');
  const damaged = Buffer.from('{}');
  async function refuse(name, pattern, buffer = damaged) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), retry.press('Enter')]);
    await picker.setFiles({ name, mimeType: 'application/octet-stream', buffer });
    await alert.waitFor({ timeout: 5000 });
    assert.match(await alert.innerText(), pattern);
    assert.doesNotMatch(await alert.innerText(), /End of data|file is not a database|Corrupted zip|TypeError|Error:/i);
    assert.equal(await retry.getAttribute('aria-describedby'), await alert.getAttribute('id'));
    assert.ok(await retry.evaluate(el => el === document.activeElement));
    assert.ok(await alert.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el === document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    }));
    assert.equal(await input.inputValue(), '');
  }
  await refuse('Damaged.zip', /ZIP.*Choose/i);
  await dialog.locator('.language-switch').press('Enter');
  assert.match(await alert.innerText(), /ZIP.*Выберите/);
  await refuse('Damaged.sqlite', /SQLite.*Выберите/);
  await dialog.locator('[data-i18n="start.demoPrimary"]').press('Enter');
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible > 0);
  async function backup() {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#portable-backup-quick').press('Enter')]);
    const buffer = await readFile(await download.path());
    const zip = await JSZip.loadAsync(buffer);
    const manifest = JSON.parse(await zip.file('backup-info.json').async('string'));
    return { buffer, zip, manifest };
  }
  const original = await backup();
  const database = await original.zip.file('project.sqlite').async('nodebuffer');
  const newer = Buffer.from(database);
  newer.writeUInt32BE(0x7fffffff, 60);
  const brokenArchive = original.zip.file('project.sqlite', damaged);
  const projectButton = page.locator('#portable-project-btn');
  await projectButton.press('Enter');
  await dialog.waitFor();
  assert.ok(await alert.isHidden());
  await refuse('Damaged.db', /SQLite.*Выберите/);
  await refuse('Damaged.db', /SQLite.*Выберите/);
  await refuse('Next.sqlite', /новой версии/, newer);
  await refuse('Missing.edwall.zip', /ZIP.*Выберите/, await brokenArchive.generateAsync({ type: 'nodebuffer' }));
  await dialog.locator('.language-switch').press('Enter');
  assert.match(await alert.innerText(), /ZIP.*Choose/i);
  await refuse('Empty.sqlite', /SQLite.*Choose/, Buffer.alloc(0));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement.id === 'portable-project-btn');
  assert.ok(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__.visible > 0));
  const recovered = await backup();
  assert.equal(recovered.manifest.projectName, original.manifest.projectName);
  assert.deepEqual(recovered.manifest.files, original.manifest.files);
  await projectButton.press('Enter');
  await dialog.waitFor();
  await refuse('Damaged.zip', /ZIP.*Choose/);
  await input.setInputFiles({ name: 'Project.edwall.zip', mimeType: 'application/zip', buffer: recovered.buffer });
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible > 0);
  await projectButton.press('Enter');
  await dialog.waitFor();
  await input.setInputFiles({ name: 'Good.db', mimeType: 'application/octet-stream', buffer: database });
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.__TECTUM_RUNTIME__.store.getState().projectName), 'Good');
  assert.ok(await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tags().length > 0));
  assert.deepEqual(errors, []);
});

test('Portable starts in both languages at 1024×768 and restores the one-click full backup in a clean profile', { timeout: 90000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  const route = pathToFileURL(file).href;
  const page = await browser.newPage({ locale: 'en-US', offline: true, viewport: { width: 1024, height: 768 } });
  await page.goto(route);
  const start = page.locator('#portable-project-dialog');
  const language = start.locator('.language-switch');
  await language.click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
  await language.click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await start.getByRole('button', { name: 'Demo', exact: true }).click();
  await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible > 0);
  await page.setViewportSize({ width: 800, height: 768 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup', exact: true }).click()
  ]);
  assert.match(backup.suggestedFilename(), /\.edwall\.zip$/);
  const restored = await browser.newPage({ locale: 'en-US', offline: true, viewport: { width: 800, height: 768 } });
  await restored.goto(route);
  await restored.locator('#portable-start-primary').waitFor({ state: 'visible' });
  await restored.locator('#portable-open-file').setInputFiles({
    name: backup.suggestedFilename(), mimeType: 'application/zip', buffer: await readFile(await backup.path())
  });
  await restored.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.visible > 0);
  await restored.locator('#catalog-toggle-search').click();
  await restored.locator('#search').fill('V3_NE_HI');
  await restored.getByRole('button', { name: 'V3_NE_HI', exact: true }).first().click();
  await restored.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.picked === 1);
  const passport = restored.getByRole('button', { name: /open .*passport\.pdf, page 2/i });
  if (!await passport.isVisible()) await restored.locator('#expand-detail').click();
  await passport.click();
  await restored.locator('#documents-pdf-page').waitFor();
  await restored.locator('#documents-pdf-full').click();
  const pdf = restored.locator('#documents-pdf-preview');
  await pdf.waitFor();
  assert.match(await pdf.getAttribute('src'), /#page=2\b/);
});

test('OPFS project keeps a snapshot revision under snapshots/<id>/<revision> without network', { timeout: 90000 }, async t => {
  const html = await readFile(process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html'));
  const server = createServer((req, res) => {
    if (req.url === '/EDWall-3D.html' || req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }));
  const url = 'http://127.0.0.1:' + server.address().port + '/EDWall-3D.html';
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.locator('#portable-open-opfs').click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 20000 });
  const opener = await revealSnapshotOpener(page);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()]);
  assert.match(download.suggestedFilename(), /^edwall-snapshot-.+-r1\.zip$/);
  await page.locator('#snapshot-success').waitFor();
  const stored = await page.evaluate(async () => {
    const state = window.__TECTUM_RUNTIME__.getCatalog().settings.get('snapshot.last', null);
    const root = await navigator.storage.getDirectory();
    const project = await root.getDirectoryHandle('tectum-3d-project');
    const series = await (await project.getDirectoryHandle('snapshots')).getDirectoryHandle(state.snapshotId);
    const rev = await series.getDirectoryHandle(String(state.revision));
    const manifest = JSON.parse(await (await (await rev.getFileHandle('snapshot.json')).getFile()).text());
    const db = await (await rev.getFileHandle('project.sqlite')).getFile();
    const viewer = await (await rev.getFileHandle('viewer.html')).getFile();
    const files = [{ path: 'project.sqlite', bytes: new Uint8Array(await db.arrayBuffer()) }];
    await window.__TECTUM_RUNTIME__.store.writeSnapshotRevision(manifest, files, 'replacement');
    const unchanged = await (await rev.getFileHandle('viewer.html')).getFile();
    return { state, manifest, dbBytes: db.size, viewerBytes: viewer.size, unchanged: unchanged.size === viewer.size };
  });
  assert.equal(stored.state.storedPath, 'snapshots/' + stored.state.snapshotId + '/1/snapshot.json');
  assert.equal(stored.manifest.snapshotId, stored.state.snapshotId);
  assert.equal(stored.manifest.revision, 1);
  assert.ok(stored.dbBytes > 0);
  assert.ok(stored.viewerBytes > 1_000_000);
  assert.equal(stored.unchanged, true);
  assert.match(await page.locator('#snapshot-dialog').innerText(), /Saved in project: snapshots\//);
  assert.deepEqual(errors, []);
});
test('Published snapshot downloads a standalone read-only 3D report that restores hash state from file://', { timeout: 120000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 20000 });
  await page.setInputFiles('#ifc-upload-input', {
    name: 'review.ifc', mimeType: 'application/octet-stream',
    buffer: await readFile(join(process.cwd(), 'examples', 'review.ifc'))
  });
  await page.waitForFunction(async () => (await window.__TECTUM_RUNTIME__.store.listModelFiles()).length === 2, null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled, null, { timeout: 30000 });
  await page.locator('#ifc-import-dialog [data-close]').click();
  await page.locator('#ifc-import-dialog').waitFor({ state: 'hidden' });
  const opener = await revealSnapshotOpener(page);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  const [zipDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()]);
  await page.locator('#snapshot-success').waitFor();
  const last = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().settings.get('snapshot.last', null));
  assert.match(zipDownload.suggestedFilename(), /\.zip$/);
  assert.ok(last?.snapshotId);
  const [reportDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-download-report').click()]);
  assert.match(reportDownload.suggestedFilename(), /^edwall-report-.+-r1\.html$/);
  const reportPath = await reportDownload.path();
  assert.ok(reportPath);
  const reportBytes = await readFile(reportPath);
  assert.ok(reportBytes.byteLength > 1_000_000);
  const reportHtmlPath = reportPath + '.html';
  await writeFile(reportHtmlPath, reportBytes);
  t.after(() => rm(reportHtmlPath, { force: true }));
  const report = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const reportErrors = []; report.on('pageerror', error => reportErrors.push(error.message));
  report.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') console.log('REPORT CONSOLE', message.type(), message.text()); });
  await report.goto(pathToFileURL(reportHtmlPath).href + '#tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35');
  try { await report.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 30000 }); }
  catch (error) { console.log('REPORT DIAGNOSTIC', JSON.stringify({ errors: reportErrors, body: (await report.locator('body').innerText()).slice(0, 1200), title: await report.title(), hasReport: await report.evaluate(() => Boolean(window.__TECTUM_SNAPSHOT_REPORT__)) })); throw error; }
  assert.equal((await report.locator('h1').innerText()).trim(), '3D snapshot report');
  assert.equal(await report.locator('#snapshot-report-side').inputValue(), '40');
  assert.equal(await report.locator('#snapshot-report-mode').inputValue(), 'context');
  assert.equal(await report.locator('#snapshot-report-view').inputValue(), 'front');
  assert.match(await report.locator('#snapshot-report-status').innerText(), /V3_NE_HI/);
  assert.match(await report.locator('#snapshot-report-status').innerText(), /cube 40 m/);
  const firstDiag = await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__);
  const firstTagIds = await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT__.tags.find(tag => tag.code === 'V3_NE_HI')?.geometryIds?.length ?? 0);
  assert.ok(firstTagIds > 0);
  assert.equal(firstDiag.tag, 'V3_NE_HI');
  assert.equal(firstDiag.ids, firstTagIds);
  assert.equal(firstDiag.picked, firstTagIds, 'tag geometry must never be clipped');
  assert.equal(firstDiag.neighbors, firstDiag.visible - firstDiag.picked);
  assert.equal(firstDiag.loaded, firstDiag.neighbors);
  assert.equal(firstDiag.total, Math.max(firstDiag.possibleNeighbors, firstDiag.neighbors));
  assert.ok(firstDiag.triangles > 0 && firstDiag.triangles <= 500000, 'reference snapshot stays within the 500k triangle bound');
  assert.match(await report.locator('#snapshot-report-status').innerText(),
    new RegExp('highlighted ' + firstDiag.picked + ' of ' + firstDiag.ids + ' · neighbours ' + firstDiag.neighbors));
  assert.equal(await report.locator('#snapshot-report-show-cube').isEnabled(), true);
  await report.locator('#snapshot-report-show-cube').click();
  assert.equal(await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT__.models.length), 2);
  assert.equal(await report.locator('#tag-tree').count(), 0);
  assert.equal(await report.locator('#snapshot-report-tag option').count() > 1, true);
  const secondTag = await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT__.tags.find(tag => tag.code !== 'V3_NE_HI' && Array.isArray(tag.geometryIds) && tag.geometryIds.length)?.code);
  assert.ok(secondTag, 'demo snapshot should expose another tag with geometry');
  await report.setViewportSize({ width: 800, height: 768 });
  await report.locator('#snapshot-tools-panel').evaluate(node => { node.open = false; });
  assert.equal(await report.locator('#snapshot-report-tag').isVisible(), true);
  assert.equal(await report.locator('#snapshot-report-back').isVisible(), false);
  await report.selectOption('#snapshot-report-tag', secondTag);
  await report.locator('#snapshot-tools-panel > summary').click();
  await report.waitForFunction(code => document.querySelector('#snapshot-report-status')?.textContent.includes(code), secondTag, { timeout: 30000 });
  await report.evaluate(() => document.querySelector('#snapshot-report-tag').dispatchEvent(new Event('change', { bubbles: true })));
  await report.waitForTimeout(250);
  for (const side of [10, 20, 40]) {
    await report.selectOption('#snapshot-report-side', String(side));
    await report.waitForFunction(s => document.querySelector('#snapshot-report-status')?.textContent.includes('cube ' + s + ' m'), String(side), { timeout: 30000 });
    const diag = await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__);
    assert.equal(diag.tag, secondTag);
    assert.ok(diag.ids > 0);
    assert.equal(diag.picked, diag.ids, 'tag geometry must never be clipped at ' + side + ' m');
    assert.equal(diag.neighbors, diag.visible - diag.picked);
    assert.equal(diag.loaded, diag.neighbors);
    assert.equal(diag.total, Math.max(diag.possibleNeighbors, diag.neighbors));
    assert.match(await report.locator('#snapshot-report-status').innerText(),
      new RegExp('cube ' + side + ' m · highlighted ' + diag.picked + ' of ' + diag.ids + ' · neighbours ' + diag.neighbors));
  }
  await report.selectOption('#snapshot-report-tag', '');
  await report.waitForFunction(() => document.querySelector('#snapshot-report-status')?.textContent === 'Select a tag to show its context.' && document.querySelector('#snapshot-report-tag').value === '', null, { timeout: 30000 });
  assert.equal(await report.locator('#snapshot-report-show-cube').isEnabled(), false);
  await report.close();

  const [bundleDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-download-report-bundle').click()]);
  assert.match(bundleDownload.suggestedFilename(), /^edwall-report-bundle-.+-r1\.zip$/);
  const bundlePath = await bundleDownload.path();
  const bundle = await JSZip.loadAsync(await readFile(bundlePath));
  const prefix = 'r/' + last.snapshotId + '/1/';
  assert.ok(bundle.file(prefix + 'viewer.html'));
  assert.ok(bundle.file(prefix + 'snapshot.json'));
  assert.equal(bundle.file(prefix + 'project.sqlite'), null);
  assert.ok(bundle.file(prefix + 'models/plant-room.ifc'));
  assert.ok((await page.locator('#snapshot-dialog').innerText()).includes('/r/' + last.snapshotId + '/1/viewer.html'));
  await page.close();
  assert.ok(bundle.file(prefix + 'viewer-data.json'));
  const bundleEntries = new Map();
  for (const [name, entry] of Object.entries(bundle.files)) if (!entry.dir) bundleEntries.set(name, await entry.async('nodebuffer'));
  const reportManifest = JSON.parse(bundleEntries.get(prefix + 'snapshot.json').toString('utf8'));
  assert.deepEqual(reportManifest.files.map(entry => entry.path).sort(),
    ['models/plant-room.ifc', 'models/review.ifc', 'viewer-data.json', 'viewer.html']);
  assert.equal(bundleEntries.size, reportManifest.files.length + 1);
  const bundleHtml = bundleEntries.get(prefix + 'viewer.html');
  const hostedData = JSON.parse(bundleEntries.get(prefix + 'viewer-data.json').toString('utf8'));
  assert.equal(hostedData.model.base64, undefined);
  assert.equal(hostedData.model.url, './models/plant-room.ifc');
  assert.deepEqual(hostedData.models.map(model => model.url).sort(),
    ['./models/plant-room.ifc', './models/review.ifc']);
  assert.match(bundleHtml.toString('utf8'), /__TECTUM_SNAPSHOT_REPORT_URL__/);
  const host = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(request.url?.split('?')[0] || ''); } catch { response.writeHead(400); response.end(); return; }
    const bytes = bundleEntries.get(pathname.startsWith('/') ? pathname.slice(1) : '');
    if (!bytes) { response.writeHead(404); response.end(); return; }
    const contentType = pathname.endsWith('.html') ? 'text/html; charset=utf-8' : pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    response.writeHead(200, { 'content-type': contentType }); response.end(bytes);
  });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { host.close(resolve); host.closeAllConnections?.(); }));
  const hostedUrl = 'http://127.0.0.1:' + host.address().port + '/' + prefix + 'viewer.html#tag=V3_NE_HI&side=20&mode=context';
  const hosted = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  await hosted.goto(hostedUrl);
  await hosted.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 30000 });
  assert.equal(await hosted.locator('h1').innerText(), '3D snapshot report');
  assert.match(await hosted.locator('#snapshot-report-status').innerText(), /V3_NE_HI/);
  await assertNoReportCache(hosted);
  await hosted.close();
  try {
  const routeDir = await mkdtemp(join(tmpdir(), 'edwall-snapshot-route-'));
  await grantLocalSnapshot(routeDir, last.snapshotId);
  for (const [name, bytes] of bundleEntries) {
    if (!name.startsWith(prefix)) continue;
    const destination = join(routeDir, 'snapshots', last.snapshotId, '1', name.slice(prefix.length));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
  let portal;
  try { portal = await startPortal({ port: 0, dbPath: join(routeDir, 'tags.sqlite') }); }
  catch (error) { console.log('PORTAL START ERROR', error.stack || error.message); throw error; }
  t.after(async () => { await portal.close(); await rm(routeDir, { recursive: true, force: true }); });
  const served = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const servedErrors = []; served.on('pageerror', error => servedErrors.push(error.message));
  const servedMessages = []; served.on('console', message => servedMessages.push(message.type() + ': ' + message.text()));
  served.on('requestfailed', request => servedMessages.push('FAILED ' + request.url() + ' ' + request.failure()?.errorText));
  try {
    const response = await served.goto(portal.url + '/r/' + last.snapshotId + '/1/viewer.html#tag=V3_NE_HI&side=20&mode=context');
    if (response?.status() !== 200) throw new Error('hosted viewer status ' + response?.status());
    await served.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 30000 });
    await served.waitForFunction(() => document.querySelector('#snapshot-report-status')?.textContent.includes('V3_NE_HI'), null, { timeout: 30000 });
    assert.match(await served.locator('#snapshot-report-status').innerText(), /V3_NE_HI/);
    await served.evaluate(() => { window.__tectumD2Messages = []; window.addEventListener('message', event => window.__tectumD2Messages.push(event.data)); });
    await served.evaluate(() => { location.hash = '#tag=NO_SUCH_TAG&side=20&mode=context'; });
    await served.waitForFunction(() => window.__tectumD2Messages.some(message => message?.type === 'tectum:error' && message.code === 'SNAPSHOT_TAG_NOT_FOUND'), null, { timeout: 30000 });
    await served.evaluate(() => { location.hash = '#tag=V3_NE_HI&side=15&mode=context'; });
    await served.waitForFunction(() => window.__tectumD2Messages.some(message => message?.code === 'SNAPSHOT_VIEWER_INVALID_STATE'), null, { timeout: 30000 });
    assert.equal(await served.locator('#snapshot-report-side').inputValue(), '20');
    await served.evaluate(() => { location.hash = '#tag=V3_NE_HI&side=40&mode=context'; });
    await served.waitForFunction(() => document.querySelector('#snapshot-report-side')?.value === '40' && (document.querySelector('#snapshot-report-status')?.textContent || '').includes('V3_NE_HI'), null, { timeout: 30000 });
    await served.evaluate(() => { window.postMessage({ type: 'tectum:select', tag: 'V3_NE_HI', side: 10, mode: 'isolate', view: 'top', opacity: 50 }, location.origin); });
    await served.waitForFunction(() => document.querySelector('#snapshot-report-side')?.value === '10' && document.querySelector('#snapshot-report-mode')?.value === 'isolate' && document.querySelector('#snapshot-report-view')?.value === 'top' && document.querySelector('#snapshot-report-opacity')?.value === '50', null, { timeout: 30000 });
    await served.evaluate(() => { window.postMessage({ type: 'kladis:select', tag: 'V3_NE_HI', side: 20 }, location.origin); });
    await served.waitForFunction(() => document.querySelector('#snapshot-report-side')?.value === '20');
    // This exact spelling is absent. A trim would accidentally select the real tag.
    await served.evaluate(() => { window.postMessage({ type: 'tectum:select', tag: ' V3_NE_HI ', mode: 'context' }, location.origin); });
    await served.waitForFunction(() => new URLSearchParams(location.hash.slice(1)).get('tag') === ' V3_NE_HI ' &&
      document.querySelector('#snapshot-report-status')?.textContent.includes('is absent'));
    assert.deepEqual(servedErrors, []);
    await assertNoReportCache(served);
    await rm(join(routeDir, 'snapshot-access.json'));
    const unavailable = await served.reload();
    assert.equal(unavailable.status(), 503, 'previously served assets require a current policy');
  } catch (error) {
    console.log('SERVED ERROR', error.name, error.message);
    try {
      const diag = await Promise.race([
        served.evaluate(() => ({ url: location.href, title: document.title, ready: window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, hasReport: Boolean(window.__TECTUM_SNAPSHOT_REPORT__), body: (document.body?.innerText || '').slice(0, 500), html: (document.body?.innerHTML || '').slice(0, 300) })),
        new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 5000))
      ]);
      console.log('SERVED DIAGNOSTIC', JSON.stringify({ ...diag, errors: servedErrors, messages: servedMessages.slice(-20) }));
    } catch (diagnosticError) { console.log('SERVED DIAGNOSTIC FAILED', diagnosticError.message); }
    await served.close().catch(() => {});
    throw error;
  }
  await served.close();
  } catch (hostedError) { console.log('HOSTED BLOCK ERROR', hostedError.stack || hostedError); throw hostedError; }

  assert.deepEqual(errors, []);
  assert.deepEqual(reportErrors, []);
});

test('Snapshot report loads both IFC and NWD models from the frozen snapshot', { timeout: 150000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 20000 });
  await page.setInputFiles('#ifc-upload-input', {
    name: 'native-sample.nwd', mimeType: 'application/octet-stream',
    buffer: await readFile(join(process.cwd(), 'test', 'fixtures', 'native-sample.nwc'))
  });
  await page.waitForFunction(async () => (await window.__TECTUM_RUNTIME__.store.listModelFiles()).some(model => model.format === 'nwd'), null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled, null, { timeout: 30000 });
  if (await page.locator('#ifc-import-dialog').isVisible()) {
    await page.locator('#ifc-import-dialog [data-close]').click();
    await page.locator('#ifc-import-dialog').waitFor({ state: 'hidden' });
  }
  const opener = await revealSnapshotOpener(page);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  const [zipDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()]);
  assert.match(zipDownload.suggestedFilename(), /\.zip$/);
  await page.locator('#snapshot-success').waitFor();
  const [reportDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-download-report').click()]);
  const reportPath = await reportDownload.path();
  const reportHtmlPath = reportPath + '.html';
  await writeFile(reportHtmlPath, await readFile(reportPath));
  t.after(() => rm(reportHtmlPath, { force: true }));
  const report = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const reportErrors = []; report.on('pageerror', error => reportErrors.push(error.message));
  await report.goto(pathToFileURL(reportHtmlPath).href + '#tag=V3_NE_HI&side=20&mode=context');
  await report.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 50000 });
  const formats = await report.evaluate(() => window.__TECTUM_SNAPSHOT_REPORT__.models.map(model => model.format).sort());
  assert.deepEqual(formats, ['ifc', 'nwd']);
  await assertNoReportCache(report);
  await report.waitForFunction(() => document.querySelector('#snapshot-report-status')?.textContent.includes('V3_NE_HI'), null, { timeout: 30000 });
  assert.match(await report.locator('#snapshot-report-status').innerText(), /V3_NE_HI/);
  assert.deepEqual(errors, []);
  assert.deepEqual(reportErrors, []);
});

test('NWD snapshot report resolves a branch tag and loads its geometry on demand', { timeout: 150000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-nwd-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const database = join(directory, 'project.sqlite');
  const db = openNodeDatabase(database);
  const catalog = createCatalog(db);
  try {
    catalog.importIfc([
      { code: 'TestPlant', globalIds: ['0000000000000000000001'] },
      { code: 'V-101', globalIds: ['0000000000000000000002'] }
    ]);
    db.prepare('DELETE FROM tag_geometry WHERE tag_code = ?').run('V-101');
    db.prepare(`INSERT INTO tags (code, ifc_name, ifc_class, category, storey, module, pbs, discipline, attributes_json)
      VALUES (?, '', '', ?, '', '', '', '', ?)`).run('NWD-REG-ALIAS', 'Точное',
      JSON.stringify({ 'Ветка NWD': 'TestPlant', 'Имя объекта в NWD': 'V-101', 'Объектов в ветке': 1 }));
  } finally { catalog.close(); }
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.locator('#portable-start-primary').waitFor({ state: 'visible' });
  await page.setInputFiles('#portable-open-file', { name: 'project.sqlite', mimeType: 'application/octet-stream', buffer: await readFile(database) });
  await page.waitForFunction(() => window.__TECTUM_RUNTIME__?.isReady === true, null, { timeout: 20000 });
  const seeded = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tags().find(tag => tag.code === 'NWD-REG-ALIAS'));
  assert.equal(seeded?.nwdBranch, 'TestPlant');
  assert.equal(seeded?.nwdName, 'V-101');
  await page.setInputFiles('#ifc-upload-input', { name: 'native-sample.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties() });
  await page.waitForFunction(async () => (await window.__TECTUM_RUNTIME__.store.listModelFiles()).some(model => model.format === 'nwd'), null, { timeout: 30000 });
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled, null, { timeout: 30000 });
  const opener = await revealSnapshotOpener(page);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  const [zipDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()]);
  assert.match(zipDownload.suggestedFilename(), /\.zip$/);
  await page.locator('#snapshot-success').waitFor();
  const [reportDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-download-report').click()]);
  const reportHtmlPath = (await reportDownload.path()) + '.html';
  await writeFile(reportHtmlPath, await readFile(await reportDownload.path()));
  t.after(() => rm(reportHtmlPath, { force: true }));
  const report = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const reportErrors = []; report.on('pageerror', error => reportErrors.push(error.message));
  await report.goto(pathToFileURL(reportHtmlPath).href + '#tag=NWD-REG-ALIAS&side=20&mode=context');
  await report.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 50000 });
  await report.waitForFunction(() => document.querySelector('#snapshot-report-status')?.textContent.includes('NWD-REG-ALIAS'), null, { timeout: 30000 });
  assert.match(await report.locator('#snapshot-report-status').innerText(), /NWD-REG-ALIAS/);
  assert.match(await report.locator('#snapshot-report-status').innerText(), /cube 20 m/);
  assert.equal(await report.locator('#snapshot-report-all-cube').isEnabled(), false);
  await assertNoReportCache(report);
  assert.deepEqual(errors, []);
  assert.deepEqual(reportErrors, []);
});

test('RVM snapshot report loads paired ATT and resolves a seeded RVM tag', { timeout: 150000 }, async t => {
  const rvmText = Buffer.from([
    'HEAD', '1 2', 'PDMS Portable Test', '', '2026-12-08', 'tester',
    'MODL', '1 1', 'PLANT', 'UNIT-02',
    'CNTB', '1 1', '/SITE-02', '0 0 0', '1',
    'CNTB', '1 1', '/V-205', '0 0 0', '3',
    'PRIM', '1 1', '8',
    '1 0 0 0', '0 1 0 0', '0 0 1 0',
    '-0.5 -0.5 -1', '0.5 0.5 1',
    '0.3 1.5',
    'CNTE', '1 1',
    'CNTE', '1 1',
    'END:', '1 1'
  ].join('\n'), 'utf8');
  const attText = Buffer.from([
    'NEW /SITE-02', '  TYPE := SITE', '  NEW /V-205', '    TYPE := VALV', '    TAG := |V-205|',
    '    DESC := |Bypass valve|', '    :SPEC := |/A150|', '  END', 'END'
  ].join('\n'), 'utf8');
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU', acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('button', { name: /Новый пустой проект/i }).click();
  await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled);
  await page.setInputFiles('#ifc-upload-input', [
    { name: 'unit-02.rvm', mimeType: 'application/octet-stream', buffer: rvmText },
    { name: 'unit-02.att', mimeType: 'text/plain', buffer: attText }
  ]);
  const dialog = page.getByRole('dialog', { name: 'Импорт элементов RVM' });
  await dialog.waitFor({ state: 'visible', timeout: 15000 });
  await dialog.getByLabel('ATT.SPEC', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Импортировать элементы' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const tag = await page.evaluate(() => window.__TECTUM_RUNTIME__.getCatalog().tag('V-205'));
  assert.ok(tag?.geometryIds?.length, 'RVM tag V-205 must resolve to geometry');
  const opener = await revealSnapshotOpener(page);
  await opener.click();
  await page.locator('#snapshot-dialog[open]').waitFor();
  const [zipDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-publish-confirm').click()]);
  assert.match(zipDownload.suggestedFilename(), /\.zip$/);
  await page.locator('#snapshot-success').waitFor();
  const [reportDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#snapshot-download-report').click()]);
  const reportHtmlPath = (await reportDownload.path()) + '.html';
  await writeFile(reportHtmlPath, await readFile(await reportDownload.path()));
  t.after(() => rm(reportHtmlPath, { force: true }));
  const report = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  const reportErrors = []; report.on('pageerror', error => reportErrors.push(error.message));
  await report.goto(pathToFileURL(reportHtmlPath).href + '#tag=V-205&side=20&mode=context');
  await report.waitForFunction(() => window.__TECTUM_SNAPSHOT_REPORT_READY__ === true, null, { timeout: 50000 });
  await report.waitForFunction(() => document.querySelector('#snapshot-report-status')?.textContent.includes('V-205'), null, { timeout: 30000 });
  assert.match(await report.locator('#snapshot-report-status').innerText(), /V-205/);
  assert.deepEqual(errors, []);
  assert.deepEqual(reportErrors, []);
});

test('Portable keeps the Russian toolbar in view and prints the live view', { timeout: 60000 }, async t => {
  const browser = await launchSnapshotBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('button', { name: 'Demo', exact: true }).click();
  await page.getByRole('button', { name: 'Hide EDWall-3D Lab' }).waitFor();
  await page.getByRole('button', { name: 'Switch interface to Russian' }).click();
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  for (const width of [1440, 1366, 1281, 1280, 1180, 1100, 1024, 800, 760, 720, 700, 680, 641, 512]) {
    await page.setViewportSize({ width, height: 600 });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const clipped = await page.evaluate(() => {
      const selectors = ['#connection', '#model-name', '#portable-save-status'];
      const issues = selectors.filter(selector => {
        const el = document.querySelector(selector);
        return el?.clientWidth && el.scrollWidth > el.clientWidth + 1;
      });
      if (document.documentElement.scrollWidth > window.innerWidth) issues.push('page');
      const logo = document.querySelector('.portal-brand').getBoundingClientRect();
      const language = document.querySelector('.header-utilities .language-switch').getBoundingClientRect();
      if (logo.width && language.left < logo.right && language.top < logo.bottom) issues.push('logo');
      return issues;
    });
    assert.deepEqual(clipped, [], 'Russian header at ' + width + 'px: ' + clipped.join(', '));
  }
  const revision = page.locator('.portal-title-meta .revision-badge');
  await revision.evaluate(element => { element.style.minWidth = '95px'; });
  const model = page.locator('#model-name');
  assert.ok(await model.isVisible(), 'The model name remains visible beside a wide revision badge');
  assert.ok(await model.evaluate(element => element.scrollWidth <= element.clientWidth + 1),
    'The header should wrap instead of squeezing the model name on a narrow window');
  await revision.evaluate(element => { element.style.removeProperty('min-width'); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  assert.match(await page.locator('.scene-print').textContent(), /Pump station/);
  assert.equal(await page.locator('.scene-print canvas').count(), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.equal(await page.locator('.scene-print').count(), 0);
});
