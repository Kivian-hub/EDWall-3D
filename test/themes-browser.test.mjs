import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { appearanceKey } from '../src/atlas-appearance.js';

const appearance = page => page.evaluate(() => {
  const { themeMode, theme, sceneBackground } = document.documentElement.dataset;
  return [themeMode, theme, sceneBackground];
});
const preference = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), appearanceKey);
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

test('Desktop migrates appearance and keeps the scene state when Atlas changes', { timeout: 45000 }, async t => {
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
  await choose(page, 'light');
  assert.deepEqual(await appearance(page), ['light', 'light', 'plain']);
  await page.keyboard.press('Escape');
  assert.deepEqual(await appearance(page), ['dark', 'dark', 'plain']);
  assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  await trigger.click();
  await choose(page, 'light');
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
  assert.deepEqual(await appearance(page), ['light', 'light', 'plain']);
  assert.equal(await page.evaluate(() => localStorage.getItem('3d-portal-theme')), 'macos');
  await trigger.click();
  await choose(page, 'auto');
  await apply(page);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(tone => document.documentElement.dataset.theme === tone, colorScheme);
    assert.deepEqual(await preference(page), { version: 1, mode: 'auto', background: false });
  }
  assert.deepEqual(external, []);
});

test('Portable can choose Atlas offline on the start screen when storage is denied', { timeout: 35000 }, async t => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', colorScheme: 'light', offline: true, viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } });
  });
  const requests = [];
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  await page.goto(url.href);
  await page.locator('.portable-brand .theme-trigger').click();
  await choose(page, 'dark');
  await page.locator('#themes input[name="background"]').uncheck();
  await apply(page);
  await page.getByRole('button', { name: 'New empty project (in browser memory)', exact: true }).click();
  await page.locator('#first-file').waitFor();
  assert.deepEqual(await appearance(page), ['dark', 'dark', 'plain']);
  assert.deepEqual(requests, []);
});
