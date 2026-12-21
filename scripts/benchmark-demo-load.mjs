/* global document */
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(process.argv[2] || 'dist-demo');
const RUNS = Number(process.argv[3] || 5);
const GZIP = process.argv.includes('--gzip');
const PREFIX = '/EDWall-3D';
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.wasm':'application/wasm', '.sqlite':'application/octet-stream', '.ifc':'application/octet-stream', '.xlsx':'application/octet-stream', '.csv':'text/csv', '.png':'image/png' };
const serverBytes = new Map();
let serverEncodedTotal = 0;
let requests = 0;
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://demo.local').pathname);
    if (!pathname.startsWith(PREFIX + '/')) { res.writeHead(404).end('Not found'); return; }
    let rel = pathname.slice(PREFIX.length); if (rel === '/') rel = '/index.html';
    const file = resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    const gzip = GZIP && /gzip/.test(req.headers['accept-encoding'] || '');
    const sent = gzip ? gzipSync(body) : body;
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Content-Length': sent.length, 'Cache-Control': 'no-store', ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
    res.end(sent);
    requests++;
    serverBytes.set(rel, (serverBytes.get(rel) || 0) + body.length);
    serverEncodedTotal += sent.length;
  } catch { res.writeHead(404).end('Not found'); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const runs = [];
const failures = [];
for (let i = 0; i < RUNS; i++) {
  serverBytes.clear(); requests = 0; serverEncodedTotal = 0;
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } });
    const external = []; page.on('request', r => { const u = r.url(); if (/^https?:/.test(u) && new URL(u).origin !== origin) external.push(u); });
    page.on('pageerror', e => failures.push('pageerror: ' + e.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Performance.enable');
    const urls = new Map(); const finished = new Map();
    cdp.on('Network.requestWillBeSent', e => urls.set(e.requestId, e.request.url));
    cdp.on('Network.loadingFinished', e => finished.set(e.requestId, e.encodedDataLength));
    await page.goto(origin + PREFIX + '/', { waitUntil: 'commit' });
    await page.locator('#demo-bar').waitFor({ timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('#connection')?.dataset.state === 'ready', null, { timeout: 60000 });
    const readyMs = await page.evaluate(() => performance.now());
    const conn = await page.locator('#connection').innerText();
    const metrics = await cdp.send('Performance.getMetrics');
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const paint = Object.fromEntries(performance.getEntriesByType('paint').map(e => [e.name, Math.round(e.startTime)]));
      return { nav: { responseEnd: Math.round(nav.responseEnd), dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd) }, paint };
    });
    const byUrl = [...finished.entries()].map(([id, len]) => ({ url: (urls.get(id) || '').replace(origin, ''), bytes: len })).filter(x => x.url.startsWith('/'));
    byUrl.sort((a,b) => b.bytes - a.bytes);
    const transferred = byUrl.reduce((s,x) => s + x.bytes, 0);
    const m = Object.fromEntries(metrics.metrics.map(x => [x.name, x.value]));
    runs.push({ run: i + 1, readyMs: Math.round(readyMs), fcp: after.paint['first-contentful-paint'], loadEnd: after.nav.load, dcl: after.nav.dcl, requests: byUrl.length, cdpBytes: transferred, serverBytes: [...serverBytes.values()].reduce((a,b)=>a+b,0), encodedBytes: serverEncodedTotal, heapUsed: m.JSHeapUsedSize, heapTotal: m.JSHeapTotalSize, connection: conn, external, byUrl });
  } finally { await browser.close(); }
}
const med = a => [...a].sort((x,y)=>x-y)[Math.floor(a.length/2)];
console.log(JSON.stringify({ runs, summary: { encodedBytes: runs.map(r=>r.encodedBytes), readyMs: runs.map(r=>r.readyMs), readyMedian: med(runs.map(r=>r.readyMs)), fcp: runs.map(r=>r.fcp), loadEnd: runs.map(r=>r.loadEnd), cdpBytes: runs.map(r=>r.cdpBytes), heapUsed: runs.map(r=>r.heapUsed) }, failures, single: runs[0]?.byUrl }, null, 2));
server.close();