/* global window, document */
import assert from 'node:assert/strict';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { snapshotManifestDigest } from '../core/snapshot/manifest.mjs';

const [workspaceArg, artifacts] = process.argv.slice(2);
const workspace = resolve(workspaceArg);
const app = join(workspace, 'app');
const policy = join(app, 'snapshot-access.json');
const rows = JSON.parse(await readFile(join(artifacts, 'viewer-revisions.json'), 'utf8'));
const snapshotId = new URL(rows[0].url).pathname.split('/')[2];
await mkdir(app, { recursive: true });
await symlink(join(workspace, 'published', 'r'), join(app, 'snapshots'), 'junction');
const grant = revisions => writeFile(policy, JSON.stringify({
  version: 1, localOwner: 'allow',
  projects: { 'pump-station': [snapshotId] },
  users: { 'local-owner': { grants: [{
    project: 'pump-station', snapshotId, revisions, expiresAt: '2099-01-01T00:00:00.000Z'
  }] } }
}));
await grant([1]);
const options = { port: 18804, dbPath: join(app, 'project.sqlite'), snapshotAccessFile: policy };
let server = await startPortal(options);
let browser;
const evidence = { requests: [], blockedExternal: [], pageErrors: [], console: [], steps: [] };
try {
  assert.equal(server.url, 'http://127.0.0.1:18804');
  assert.equal((await fetch(rows[1].url)).status, 403);
  evidence.steps.push('Unassigned revision 2: 403');
  await grant([1, 2]);
  browser = await chromium.launch({
    channel: 'msedge',
    args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1']
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' });
  await context.route(/^https?:/, route => {
    const url = route.request().url();
    evidence.requests.push(url);
    if (new URL(url).origin === server.url) return route.continue();
    evidence.blockedExternal.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => evidence.pageErrors.push(error.message));
  page.on('console', message => {
    if (['warning', 'error'].includes(message.type())) evidence.console.push({ type: message.type(), text: message.text() });
  });
  let protectedFiles;
  for (const { tag, revision, url, sha256 } of rows) {
    const manifestUrl = new URL('snapshot.json', url);
    const manifestResponse = await fetch(manifestUrl);
    assert.equal(manifestResponse.status, 200);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.revision, revision);
    if (revision === 1) protectedFiles = ['snapshot.json', ...manifest.files.map(file => file.path)];
    assert.equal(snapshotManifestDigest(manifest), sha256);
    const publicationUrl = url.split('#')[0];
    const receiptFile = new URL(publicationUrl).pathname.slice(1).replaceAll('/', '_') + '.json';
    const receipt = JSON.parse(await readFile(join(workspace, 'published', 'links', receiptFile), 'utf8'));
    assert.equal(receipt.href, publicationUrl);
    assert.equal((await page.goto(receipt.href)).status(), 200);
    await page.goto(url);
    await page.waitForFunction(tag => window.__TECTUM_SNAPSHOT_REPORT_READY__ &&
      document.querySelector('#snapshot-report-status')?.textContent.includes(tag + ' · cube 20 m · highlighted 1 of 1'),
    tag, { timeout: 30000 });
    assert.equal(page.url(), url);
    const status = await page.locator('#snapshot-report-status').textContent();
    evidence.steps.push({ url, status, revision, counts: manifest.counts, sha256 });
    await page.screenshot({ path: join(artifacts, 'viewer-r' + revision + '.png') });
  }
  await grant([2]);
  for (const asset of protectedFiles) {
    assert.equal((await fetch(new URL(asset, rows[0].url))).status, 403);
    evidence.steps.push('Revoked r1 ' + asset + ': 403');
  }
  await server.close();
  server = await startPortal(options);
  assert.equal((await fetch(rows[0].url)).status, 403);
  await grant([1, 2]);
  assert.equal((await fetch(rows[0].url)).status, 200);
  evidence.steps.push('Restart: still 403; restore: 200');
  assert.equal((await fetch(new URL('project.sqlite', rows[0].url))).status, 404);
  assert.deepEqual(evidence.blockedExternal, []);
  assert.deepEqual(evidence.pageErrors, []);
} finally {
  await browser?.close();
  await server.close();
  await writeFile(join(artifacts, 'viewer-e2e.json'), JSON.stringify(evidence, null, 2) + '\n');
}
