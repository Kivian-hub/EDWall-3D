// O8 memory test: demo model loaded + three 50,000,000-byte PDFs uploaded/indexed via the documents UI.
// Run after `npm run build:all`: npm run benchmark:o8
/* global document, window */
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import PDFDocument from 'pdfkit';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function makePdf(index, target = 50_000_000) {
  const doc = new PDFDocument();
  const parts = [];
  doc.on('data', part => parts.push(part));
  const done = new Promise(resolve => doc.on('end', resolve));
  doc.text(`PV-001 memory limit marker ${index}.`);
  doc.end();
  await done;
  const base = Buffer.concat(parts);
  const padding = target - base.length;
  if (padding < 2) throw new Error('Target too small');
  return Buffer.concat([base, Buffer.from('\n%' + 'A'.repeat(padding - 2))]);
}
const dir = await mkdtemp(join(tmpdir(), 'tectum-o8-memory-'));
const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
const result = { files: [], node: {}, browserHeap: {} };
let nodePeak = process.memoryUsage();
try {
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
  const sampled = process.memoryUsage(); result.node.before = { rss: sampled.rss, heapUsed: sampled.heapUsed, external: sampled.external };
  nodePeak = sampled;
  const timer = setInterval(() => { const m = process.memoryUsage(); if (m.rss > nodePeak.rss) nodePeak = m; }, 100);
  await page.goto(portal.url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.getByText('Model loaded', { exact: true }).waitFor({ timeout: 120000 });
  await page.evaluate(() => window.__TECTUM_DOCUMENT_WORKSPACE__.show());
  await page.locator('#documents-dialog').waitFor();
  await page.evaluate(() => { window.__memPeak = performance.memory?.usedJSHeapSize || 0; window.__memTimer = setInterval(() => { window.__memPeak = Math.max(window.__memPeak, performance.memory?.usedJSHeapSize || 0); }, 100); });
  result.browserHeap.before = await page.evaluate(() => performance.memory?.usedJSHeapSize || null);
  for (let index = 1; index <= 3; index++) {
    const buffer = await makePdf(index);
    const name = 'memory-limit-' + index + '.pdf';
    const t0 = performance.now();
    await page.locator('#documents-file').setInputFiles({ name, mimeType: 'application/pdf', buffer }, { timeout: 180000 });
    await page.locator('#documents-submit').click();
    await page.waitForFunction(n => [...document.querySelectorAll('#documents-list button')].some(button => button.textContent.includes(n)), name, { timeout: 300000 });
    result.files.push({ name, bytes: buffer.length, ms: Math.round(performance.now() - t0) });
    const m = process.memoryUsage(); if (m.rss > nodePeak.rss) nodePeak = m;
  }
  clearInterval(timer);
  result.documents = (await (await fetch(portal.url + '/api/documents')).json()).documents.length;
  result.browserHeap.peak = await page.evaluate(() => window.__memPeak);
  result.browserHeap.after = await page.evaluate(() => performance.memory?.usedJSHeapSize || null);
  result.node.peak = { rss: nodePeak.rss, heapUsed: nodePeak.heapUsed, external: nodePeak.external };
  result.node.after = (() => { const m = process.memoryUsage(); return { rss: m.rss, heapUsed: m.heapUsed, external: m.external }; })();
  result.status = await page.locator('#documents-status').innerText();
} catch (error) { result.error = error.message; process.exitCode = 1; } finally { await browser.close(); await portal.close(); await rm(dir, { recursive: true, force: true }); console.log(JSON.stringify(result, null, 2)); }