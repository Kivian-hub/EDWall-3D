import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const portable = process.env.IFC_PORTABLE_HTML || join(root, 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');

for (const mode of ['Desktop', 'Portable']) {
  test(mode + ' opens a worksheet first and returns from an unlinked tag', { timeout: 30000 }, async t => {
    const offline = mode === 'Portable';
    let url = pathToFileURL(portable).href;
    if (!offline) {
      const dir = await mkdtemp(join(tmpdir(), 'portal-first-file-'));
      const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
      t.after(async () => {
        await portal.close();
        await rm(dir, { recursive: true, force: true });
      });
      const response = await fetch(portal.url + '/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Ведомость' })
      });
      assert.ok(response.ok);
      url = portal.url + (await response.json()).path;
    }
    const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: 'ru-RU',  viewport: { width: 1366, height: 768 }, offline });
    await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
    page.setDefaultTimeout(7000);
    await page.goto(url);
    if (offline) await page.getByRole('button', { name: /Новый пустой проект/ }).click();
    const first = page.locator('#first-file');
    await first.getByRole('button', { name: 'Добавить модель' }).waitFor();
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'),
      first.getByRole('button', { name: 'Добавить таблицу' }).click()
    ]);
    await picker.setFiles(join(root, 'test', 'fixtures', 'registry.xlsx'));
    await page.selectOption('#excel-sheet', { label: 'Реестр' });
    await page.fill('#excel-header-row', '2');
    await page.selectOption('#excel-tag-column', '1');
    await page.locator('#excel-link-preview details:nth-of-type(3)').waitFor();
    assert.deepEqual(await page.locator('#excel-link-preview summary').allTextContents(),
      ['Связано · 0', 'Требует проверки · 0', 'Без 3D · 2']);
    await page.locator('#excel-submit').click();
    await page.locator('#excel-sheet-table tbody').getByText('Готов',{exact:true}).waitFor();
    await page.locator('#header-utilities .language-switch').click();
    await page.getByRole('button',{name:'Switch interface to Russian'}).first().waitFor();
    assert.equal(await page.locator('#excel-sheet-table tbody').getByText('Готов',{exact:true}).count(),1);
    assert.equal(await page.locator('#excel-sheet-table tbody').getByText('В работе',{exact:true}).count(),1);
    await page.locator('#header-utilities .language-switch').click();
    await page.fill('#excel-table-filter', 'NEW-007');
    await page.getByRole('button', { name: 'Открыть карточку NEW-007' }).click();
    await page.locator('#tag-card').getByText('Без 3D', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Вернуться к строке/ }).click();
    await page.locator('#excel-table-filter').waitFor();
    assert.equal(await page.inputValue('#excel-table-filter'), 'NEW-007');
  });
}

test('Portable at 200% desktop zoom keeps commands, the model and the search drawer usable', { timeout: 35000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, viewport: { width: 1024, height: 648 } });
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(portable).href);
  await page.getByRole('button', { name: /New empty project|Новый пустой проект/i }).click();
  const importButton = page.locator('[data-workflow="import-model"]');
  await importButton.waitFor();
  for (const [width, height] of [[512, 324], [683, 324], [720, 390]]) {
    await page.setViewportSize({width, height});
    const viewer = page.locator('#viewer');
    const size = await viewer.boundingBox();
    assert.ok(size && size.height >= height * 0.5, JSON.stringify({ width, height, size }));
    const commands = page.locator('#compact-commands > summary');
    assert.equal(await page.locator('#scene-tools-menu .scene-quick-bar #scene-fit-selection').count(), 1);
    await commands.press('Enter');
    await importButton.waitFor();
    await page.locator('#header-utilities button').first().waitFor();
    const advanced = page.locator('.workflow-advanced > summary');
    await advanced.press('Enter');
    await page.keyboard.press('Tab');
    await page.locator('.workflow-advanced-menu button:focus').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.workflow-advanced > summary:focus').waitFor();
    await page.keyboard.press('Escape');
    await importButton.waitFor({ state: 'hidden' });
    await page.locator('#compact-commands > summary:focus').waitFor();
    await page.locator('#catalog-toggle-search').click();
    const field = page.locator('#search');
    await field.waitFor();
    const input = await field.boundingBox();
    assert.ok(input && input.y >= 0 && input.y + input.height <= height, JSON.stringify(input));
    await page.locator('#catalog-toggle-search').click();
  }
  await page.setViewportSize({width: 1024, height: 648});
  await importButton.waitFor();
  assert.equal(await page.locator('#compact-commands').count(), 0);
  assert.equal(await page.locator('#scene-tools-dock > .scene-quick-bar #scene-fit-selection').count(), 1);
});
