import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../dist-demo', import.meta.url));
const DEMO_PATH = '/EDWall-3D';
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.sqlite':'application/octet-stream', '.ifc':'application/octet-stream', '.xlsx':'application/octet-stream', '.csv':'text/csv', '.png':'image/png' };
const megabyte = 1024 * 1024;

async function startDemoServer(t) {
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://demo.local').pathname);
      if (!pathname.startsWith(DEMO_PATH + '/')) { res.writeHead(404).end('Not found'); return; }
      let rel = pathname.slice(DEMO_PATH.length);
      if (rel === '/') rel = '/index.html';
      const file = resolve(root, '.' + rel);
      if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => {
    server.close(done);
    // Test after-hooks run in registration order: without this, server.close
    // can wait forever for the still-open browser connection before the next
    // after-hook gets a chance to close the browser.
    server.closeAllConnections?.();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

// The static initial shell is HTML, the entry module, and its stylesheet. Worker
// chunks, wasm files and demo databases are fetched at runtime by the features
// that need them (the pump model's IFC worker is one such runtime request).
function readInitialPayload() {
  const htmlPath = resolve(root, 'index.html');
  const html = readFileSync(htmlPath);
  const text = html.toString('utf8');
  const script = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/i.exec(text);
  assert.ok(script, 'demo index.html must reference a module entry');
  assert.match(script[1], /^\.\//, 'demo asset URLs must stay relative for /EDWall-3D/ deployment');
  const entryFile = resolve(root, script[1].split(/[?#]/)[0].slice(2));
  assert.ok(entryFile.startsWith(root + sep), 'entry module must stay inside dist-demo');
  const styles = [...text.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)].map(match => match[1]);
  const styleBytes = styles.reduce((sum, href) => {
    assert.match(href, /^\.\//, 'demo stylesheets must stay relative for /EDWall-3D/ deployment');
    const file = resolve(root, href.split(/[?#]/)[0].slice(2));
    assert.ok(file.startsWith(root + sep), 'stylesheet must stay inside dist-demo');
    return sum + statSync(file).size;
  }, 0);
  const entryBytes = statSync(entryFile).size;
  return { htmlBytes: html.length, entryFile, entryBytes, styleBytes, totalBytes: html.length + entryBytes + styleBytes };
}

test('static Live Demo shows the conflict, matching passport page and review case without a backend', { timeout: 60000 }, async t => {
  if (!existsSync(resolve(root, 'index.html'))) {
    t.skip('Run npm run build:demo before the browser demo test.');
    return;
  }
  const origin = await startDemoServer(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = request.url();
    if (/^https?:/.test(url) && new URL(url).origin !== origin) external.push(url);
  });
  await page.goto(origin + DEMO_PATH + '/');
  await page.locator('#demo-bar').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#connection')?.dataset.state === 'ready', null, { timeout: 60000 });
  const barBox = await page.locator('#demo-bar').boundingBox();
  assert.ok(barBox && barBox.height <= 64, `expected compact demo bar <= 64px, got ${barBox?.height}`);
  assert.equal(await page.locator('.demo-bar-pitch').isVisible(), false, 'demo description must stay hidden when healthy');

  await page.getByRole('button', { name: 'Show value conflict' }).click();
  await page.getByRole('heading', { name: 'V3_NE_HI', exact: true }).waitFor();
  const origins = page.locator('.value-origins').first();
  await origins.locator('summary').click();
  await origins.getByText('Different values', { exact: true }).first().waitFor();
  const text = await origins.innerText();
  assert.match(text, /In progress/);
  assert.match(text, /Ready/);
  assert.match(text, /register-en\.xlsx/);
  assert.match(text, /site-update\.csv/);

  const passport = page.locator('#tag-card .card-document-anchor-btn').filter({ hasText: 'pump-station-valve-passport.pdf' });
  await passport.click();
  await page.locator('#documents-pdf-page').waitFor();
  await page.locator('#documents-pdf-full').click();
  const pdf = page.locator('#documents-pdf-preview');
  await pdf.waitFor({ state: 'visible' });
  assert.match(await pdf.getAttribute('src'), /#page=2\b/);
  await page.locator('#documents-close').click();

  await page.getByRole('button', { name: 'Try the review case' }).click();
  await page.locator('#excel-dialog').waitFor({ state: 'visible', timeout: 30000 });
  const preview = page.locator('#excel-link-preview');
  await preview.getByText('Needs review · 1', { exact: true }).waitFor({ timeout: 20000 });
  await preview.getByText('Linked · 1', { exact: true }).waitFor();
  await preview.getByText('No 3D · 1', { exact: true }).waitFor();
  await preview.locator('details').nth(1).locator('summary').click();
  await preview.getByText('Row 3 · REVIEW-01 · Pending', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});

test('Live Demo subpath stays within the initial JS and payload budget, shows licenses and opens a local file', { timeout: 90000 }, async t => {
  if (!existsSync(resolve(root, 'index.html'))) {
    t.skip('Run npm run build:demo before the browser demo test.');
    return;
  }
  const budget = readInitialPayload();
  t.diagnostic(`entry JS ${budget.entryBytes} B; static initial payload ${budget.totalBytes} B (HTML + entry JS + CSS)`);
  assert.ok(budget.entryBytes < 3 * megabyte, `entry JS must be under 3 MiB: ${budget.entryBytes}`);
  assert.ok(budget.totalBytes < 5 * megabyte, `static initial payload must be under 5 MiB: ${budget.totalBytes}`);
  const html = readFileSync(resolve(root, 'index.html'), 'utf8');
  assert.match(html, /<template id="component-notices">/, 'component notices template must be embedded in the demo HTML');
  assert.match(html, /web-ifc 0\.0\.81/);
  assert.match(html, /Mozilla Public License/);

  const origin = await startDemoServer(t);
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  const errors = [];
  const external = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = request.url();
    if (/^https?:/.test(url) && new URL(url).origin !== origin) external.push(url);
  });
  await page.goto(origin + DEMO_PATH + '/');
  await page.locator('#demo-bar').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#connection')?.dataset.state === 'ready', null, { timeout: 60000 });
  const barBox = await page.locator('#demo-bar').boundingBox();
  assert.ok(barBox && barBox.height <= 64, `expected compact demo bar <= 64px, got ${barBox?.height}`);
  assert.equal(await page.locator('.demo-bar-pitch').isVisible(), false, 'demo description must stay hidden when healthy');
  assert.deepEqual(external, []);

  assert.equal(await page.locator('#component-notices').count(), 1);
  const notices = await page.locator('#component-notices').evaluate(node => node.content.textContent);
  assert.match(notices, /web-ifc 0\.0\.81/);
  assert.match(notices, /Mozilla Public License/);
  assert.match(notices, /Apache License/);
  await page.locator('#portable-project-btn').click();
  const dialog = page.locator('#portable-project-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  const licenses = dialog.locator('.component-licenses summary');
  await licenses.waitFor();
  await licenses.click();
  const licenseText = await dialog.locator('.component-licenses pre').innerText();
  assert.match(licenseText, /Mozilla Public License/);
  assert.match(licenseText, /web-ifc/);
  await dialog.evaluate(node => node.close());

  await page.getByRole('button', { name: 'Open your .nwd / .rvm / .ifc (local only)' }).waitFor();
  assert.equal((await page.locator('#demo-local-badge').innerText()).trim(), '0 bytes uploaded — parsed locally');
  const before = await page.locator('.model-fed-item').count();
  const bytes = Array.from(readFileSync(new URL('../examples/review.ifc', import.meta.url)));
  await page.evaluate(({ bytes, name }) => {
    const data = new window.DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/octet-stream' }));
    document.querySelector('#demo-dropzone').dispatchEvent(new window.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, { bytes, name: 'review.ifc' });
  await page.waitForFunction(count => document.querySelectorAll('.model-fed-item').length > count, before, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#scene-progress-wrap')?.hidden === true, null, { timeout: 60000 });
  assert.match(await page.locator('.model-fed-item').last().innerText(), /review/);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
});
