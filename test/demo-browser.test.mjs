import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../dist-demo', import.meta.url));
const types = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.sqlite':'application/octet-stream', '.ifc':'application/octet-stream', '.xlsx':'application/octet-stream', '.csv':'text/csv', '.png':'image/png' };

test('static Live Demo shows the conflict and review case without a backend', { timeout: 60000 }, async t => {
  if (!existsSync(resolve(root, 'index.html'))) {
    t.skip('Run npm run build:demo before the browser demo test.');
    return;
  }
  const server = createServer(async (req, res) => {
    try {
      let pathname = decodeURIComponent(new URL(req.url, 'http://demo.local').pathname);
      if (pathname === '/') pathname = '/index.html';
      const file = resolve(root, '.' + pathname);
      if (!file.startsWith(root + '\\') && file !== root) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;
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
  await page.goto(origin + '/');
  await page.locator('#demo-bar').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('#connection')?.dataset.state === 'ready', null, { timeout: 60000 });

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
