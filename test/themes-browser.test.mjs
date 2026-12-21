import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';

const mode = page => page.locator('html').getAttribute('data-theme-mode');
const stored = page => page.evaluate(() => localStorage.getItem('3d-portal-theme'));
const apply = page => page.locator('#themes [data-save]').click();
const background = page => page.getByRole('switch', { name: 'Рисунок фона' });
const appearance = page => page.evaluate(() => {
  const { themeMode, theme, sceneBackground } = document.documentElement.dataset;
  return [themeMode, theme, sceneBackground];
});

async function saveView(page, name) {
  await page.locator('#scene-tools-menu > summary').click();
  await page.getByRole('button', { name: 'Сохранить вид', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Сохранить вид', exact: true });
  await dialog.getByRole('textbox', { name: 'Название вида' }).fill(name);
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}

test('Desktop previews all themes without changing the selection, camera or model colors', { timeout: 45000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tectum-themes-'));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1366, height: 820 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(8000);
  await page.goto(portal.url);
  await page.getByText('Модель загружена', { exact: true }).waitFor({ timeout: 15000 });
  await page.locator('#catalog-toggle-search').click();
  await page.locator('#search').fill('V3_NE_HI');
  await page.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
  await page.getByRole('heading', { name: 'V3_NE_HI', exact: true }).waitFor();
  await saveView(page, 'До');
  const open = page.locator('#theme-open');
  await open.click();
  await page.locator('[data-choice=matrix]').click();
  await page.keyboard.press('ArrowRight');
  assert.equal(await mode(page), 'fallout');
  await page.locator('[data-tone=dark]').click();
  await background(page).click();
  assert.deepEqual(await appearance(page), ['fallout', 'dark', 'plain']);
  assert.equal(await stored(page), null);
  await page.keyboard.press('Escape');
  assert.deepEqual(await appearance(page), ['light', 'light', 'theme']);
  await open.click();
  const visited = new Set();
  for (const group of await page.locator('#themes [data-group]').all()) {
    await group.click();
    for (const option of await page.locator('.theme-option').all()) {
      await option.click();
      const id = await option.getAttribute('data-choice');
      assert.equal(await mode(page), id);
      if (await group.getAttribute('data-group') === '0') {
        for (const tone of ['light', 'dark']) {
          await page.locator('[data-tone=' + tone + ']').click();
          assert.deepEqual(await appearance(page), [id, tone, 'theme']);
          await background(page).click();
          assert.deepEqual(await appearance(page), [id, tone, 'plain']);
          await background(page).click();
        }
      }
      visited.add(id);
    }
  }
  assert.equal(visited.size, 16);
  assert.ok(visited.has('macos') && visited.has('ipados'));
  await page.locator('[data-group="0"]').click();
  await page.locator('[data-choice=macos]').click();
  await background(page).click();
  await apply(page);
  assert.equal(await stored(page), 'macos');
  await saveView(page, 'После');
  const { views } = await (await fetch(portal.url + '/api/views')).json();
  const [before, after] = ['До', 'После'].map(name => views.find(view => view.name === name).state);
  assert.deepEqual(before.codes, ['V3_NE_HI']);
  for (const key of ['camera', 'codes', 'style', 'projection']) assert.deepEqual(after[key], before[key]);
  await page.reload();
  await open.waitFor();
  assert.deepEqual(await appearance(page), ['macos', 'dark', 'plain']);
  await open.click();
  await page.locator('[data-tone=light]').click();
  await background(page).click();
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  assert.deepEqual(await appearance(page), ['macos', 'dark', 'plain']);
  await open.click();
  await page.locator('[data-choice=auto]').click();
  await apply(page);
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction(tone => document.documentElement.dataset.theme === tone, colorScheme);
    assert.equal(await stored(page), 'auto');
  }
});

test('Portable can choose a theme offline before opening a project', async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'ru-RU',  offline: true, viewport: { width: 360, height: 700 } });
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  page.setDefaultTimeout(8000);
  const requests = [];
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
  const url = process.env.IFC_PORTABLE_HTML ? pathToFileURL(process.env.IFC_PORTABLE_HTML)
    : new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url);
  await page.goto(url.href);
  await page.locator('.portable-brand .theme-trigger').click();
  await page.locator('[data-choice=ipados]').click();
  await page.locator('[data-tone=dark]').click();
  await background(page).click();
  await apply(page);
  await page.getByRole('button', { name: /Новый пустой проект/ }).click();
  await page.locator('#first-file').waitFor();
  assert.deepEqual(await appearance(page), ['ipados', 'dark', 'plain']);
  assert.equal(await stored(page), 'ipados');
  assert.deepEqual(requests, []);
});
