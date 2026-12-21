import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';

async function listen(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

test('Web, Portable and report viewer refuse even a different local origin', {timeout:60000}, async t => {
  const dir = await mkdtemp(join(tmpdir(),'local-browser-'));
  const portal = await startPortal({port:0,dbPath:join(dir,'tags.sqlite')});
  t.after(async () => { await portal.close(); await rm(dir,{force:true,recursive:true}); });
  const hits = [];
  const other = createServer((req,res) => { hits.push(req.url); res.end('unexpected'); });
  const forbidden = await listen(other);
  t.after(() => other.close());
  const reservation = createServer();
  const viewer = await listen(reservation);
  await new Promise(resolve => reservation.close(resolve));
  const child = spawn(process.execPath,[fileURLToPath(new URL('../metabase/model-server.mjs',import.meta.url))],{
    windowsHide:true, env:{...process.env,TECTUM_VIEWER_PORT:new URL(viewer).port,TECTUM_IFC_ORIGIN:portal.url}
  });
  t.after(() => child.kill());
  for (let i=0;i<80;i++) {
    if (await fetch(viewer + '/health').then(r => r.ok, () => false)) break;
    await delay(100);
  }
  assert.equal((await fetch(viewer + '/api/tags')).status,200);
  const browser = await chromium.launch({channel:process.env.IFC_BROWSER || 'msedge',
    args:['--disable-background-networking','--disable-sync','--disable-extensions','--disable-component-update',
      '--no-first-run','--proxy-server=http://127.0.0.1:1']});
  t.after(() => browser.close());
  const portable = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML).href :
    new URL('../dist-portable/index.html',import.meta.url).href;
  for (const url of [portal.url+'/',portable,viewer+'/report-model.html']) {
    const page = await browser.newPage({ locale: 'ru-RU' });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    await page.addInitScript(() => { window.__viewerMessages = []; window.addEventListener('message', event => {
      if (typeof event.data?.type === 'string' && event.data.type.startsWith('tectum:')) window.__viewerMessages.push(event.data);
    }); });
    const requests = [], errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(url).origin) requests.push(r.url());
    });
    await page.goto(url);
    if (url.startsWith(viewer)) await page.waitForFunction(() => window.tectumReportBridge, null, {timeout:15000});
    if (url.startsWith(viewer)) {
      await page.evaluate(() => { location.hash = 'tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35'; });
      await page.waitForFunction(() => document.getElementById('side').value === '40' &&
        document.getElementById('opacity').value === '35' && document.getElementById('view').value === 'front' &&
        document.querySelector('#modes [data-mode="context"]').getAttribute('aria-pressed') === 'true');
      assert.match(await page.evaluate(() => location.hash), /tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35/);
      await page.evaluate(() => window.postMessage({ type: 'tectum:select', tag: 'V3_NE_HI', side: 10, mode: 'context', view: 'top', opacity: 50 }, location.origin));
      await page.waitForFunction(() => document.getElementById('side').value === '10' &&
        document.getElementById('opacity').value === '50' && document.getElementById('view').value === 'top');
      assert.match(await page.evaluate(() => location.hash), /side=10&mode=context&view=top&opacity=50/);
      await page.waitForFunction(() => window.__viewerMessages.some(m => m.type === 'tectum:ready'));
      await page.waitForFunction(() => window.__viewerMessages.some(m => m.type === 'tectum:context' && m.tag === 'V3_NE_HI'));
      assert.equal(await page.evaluate(() => window.__viewerMessages.some(m => m.type === 'tectum:context' && Number.isInteger(m.neighbors) && m.loaded === m.neighbors && m.total >= m.loaded)), true);
      await page.evaluate(() => window.postMessage({ type: 'tectum:select', side: 15 }, location.origin));
      await page.waitForFunction(() => window.__viewerMessages.some(m => m.type === 'tectum:error' && m.code === 'SNAPSHOT_VIEWER_INVALID_STATE'));
      assert.equal(await page.locator('#side').inputValue(), '10');
    }
    if (url === portal.url + '/') await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    assert.deepEqual(requests,[],url);
    assert.deepEqual(errors,[],url);
    const blocked = await page.evaluate(async origin => {
      const violations = [];
      document.addEventListener('securitypolicyviolation', e => violations.push(e.effectiveDirective));
      await new Promise(resolve => {
        const image = new Image();
        image.onload = image.onerror = resolve;
        image.src = origin+'/image';
      });
      await new Promise(resolve => setTimeout(resolve,100));
      return violations;
    },forbidden);
    assert.ok(blocked.includes('img-src'),url+' '+blocked);
    assert.equal(await page.evaluate(async origin => {
      try {
        await window.__TECTUM_NETWORK__.netFetch(origin + '/probe', { purpose: 'local-browser-test', connectorId: 'test' });
        return null;
      } catch (error) { return error.code; }
    }, forbidden), 'NETWORK_LOCAL_ONLY', url + ' must refuse another local origin through netFetch');
    if (url.startsWith(viewer)) {
      await page.locator('#settings-open').click();
      await page.locator('#settings-dialog[open]').waitFor();
      assert.match(await page.locator('#settings-dialog').innerText(), /Язык интерфейса/);
      await page.locator('#settings-language').selectOption('en');
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      assert.match(await page.locator('#settings-dialog').innerText(), /Interface language/);
      await page.locator('#settings-dialog .settings-close').click();
      await page.getByRole('button',{name:'Expand 3D'}).waitFor();
      await page.locator('#expand').click();
      await page.waitForFunction(() => !document.querySelector('#sets').disabled, null, {timeout:10000});
      const frame = page.frames().find(f => new URL(f.url()).pathname.endsWith('/expanded-portal.html'));
      assert.ok(frame);
      assert.equal(await frame.evaluate(async origin => {
        try {
          await window.__TECTUM_NETWORK__.netFetch(origin + '/expanded', { purpose: 'local-browser-test', connectorId: 'test' });
          return false;
        } catch (error) { return error.code === 'NETWORK_LOCAL_ONLY'; }
      }, forbidden), true);
      assert.deepEqual(errors,[]);
    }
    await page.close();
  }
  assert.deepEqual(hits,[]);
});
