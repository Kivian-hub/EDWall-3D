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
