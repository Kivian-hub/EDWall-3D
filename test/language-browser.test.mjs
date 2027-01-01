import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { NAVISWORKS_CONVERSION_HINT } from '../src/navisworks-conversion-hint.js';

for (const portable of [false, true]) {
  test((portable ? 'Portable' : 'Desktop') + ' defaults to English, saves Russian choice, and keeps all EN controls clean', { timeout: 65000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'languages-'));
    const portal = portable ? null : await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
    const browser = await chromium.launch({
      channel: process.env.IFC_BROWSER || 'msedge',
      args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1']
    });
    t.after(async () => { await browser.close(); await portal?.close(); await rm(dir, { recursive: true, force: true }); });

    const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
    const url = portable ? pathToFileURL(file).href : portal.url;

    // 1. Default language is ALWAYS English — even on a Russian (ru-RU) browser locale!
    const page = await browser.newPage({ offline: portable, locale: 'ru-RU', viewport: { width: 1420, height: 860 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url()) && (portable || new URL(r.url()).origin !== portal.url)) errors.push(r.url()); });
    page.setDefaultTimeout(14000);
    await page.goto(url);
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.locator('.skip-link[href="#viewer"]').textContent(), 'Skip to 3D model');

    const selector = portable ? 'dialog[open] .language-switch' : '#header-utilities .language-switch';
    if (portable) {
      await page.getByRole('button', { name: 'Choose project folder' }).waitFor();
      await page.getByText('Component licenses', { exact: true }).click();
      assert.match(await page.locator('.component-licenses pre').innerText(), /Mozilla Public License/);
      await page.getByText('Component licenses', { exact: true }).click();
    } else {
      await page.getByText('Model loaded', { exact: true }).waitFor();
      // ViewCube English face labels must be idiomatic and fit inside cube without overflow
      assert.equal(await page.locator('.vc-face.vc-back').getAttribute('title'), 'Cube face: Back');
      assert.equal(await page.locator('.vc-face.vc-front').getAttribute('title'), 'Cube face: Front');
      const botFace = page.locator('.vc-face.vc-bottom');
      assert.equal(await botFace.innerText(), 'Bot');
      assert.equal(await botFace.getAttribute('title'), 'Cube face: Bottom');
      const botOverflow = await botFace.evaluate(el => el.scrollWidth > el.clientWidth + 2);
      assert.equal(botOverflow, false, 'ViewCube Bottom label must not overflow');

      // Shortcuts <kbd> must show English mouse actions (no ЛКМ/ПКМ)
      await page.locator('#shortcuts-open').click();
      const shortcutsText = await page.locator('#shortcuts-dialog').innerText();
      assert.match(shortcutsText, /Ctrl\+Click/);
      assert.match(shortcutsText, /Right-click/);
      assert.doesNotMatch(shortcutsText, /ЛКМ|ПКМ/);
      await page.keyboard.press('Escape');

      // Ctrl+K search must match English command titles and close on first Escape
      await page.keyboard.press('Control+k');
      await page.locator('#cmd-palette-input').fill('overview');
      assert.ok(await page.locator('#cmd-palette-list .cmd-item').count() >= 1);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.cmd-palette-dialog[open]').count(), 0);

      await page.locator('#catalog-toggle-search').click();
      assert.equal(await page.locator('[data-search-mode], #ai-search-form').count(), 0);
      await page.getByRole('searchbox', { name: 'Search', exact: true }).waitFor();
      const header = page.locator('#catalog-pane-search .catalog-heading');
      assert.equal(await header.getByText('Search', { exact: true }).count(), 1);
      await page.locator('#search').fill('V3_NE_HI');
      await page.getByRole('button', { name: 'V3_NE_HI', exact: true }).click();
      await page.getByText('Highlighted 1 of 1', { exact: true }).waitFor();
      const cardTextEn = await page.locator('#tag-card').innerText();
      assert.match(cardTextEn, /\bValves\b/);
      assert.match(cardTextEn, /\bPlant room\b/);
      assert.doesNotMatch(cardTextEn, /Клапаны|Техническое помещение/);

      // IFC Audit + Link Wizard EN controls must have zero Cyrillic leaks
      await page.locator('#catalog-toggle-model').click();
      await page.locator('#audit-open').click();
      const auditCurrentText = await page.locator('#audit-current').innerText();
      assert.match(auditCurrentText, /^Current model\. Tags with geometry — 130, without geometry — 0\.$/);
      await page.keyboard.press('Escape');

      await page.locator('#link-wizard-open').click();
      const ruleDefaultVal = await page.locator('#link-wizard-dialog input[type=text]').nth(3).inputValue();
      assert.equal(ruleDefaultVal, 'Default rule');
      await page.keyboard.press('Escape');
    }

    // 1a. Language is available in Settings, applies immediately and survives reload.
    const settingsOpen = portable ? '#portable-project-dialog .settings-trigger' : '#settings-open';
    await page.locator(settingsOpen).click();
    await page.locator('#settings-dialog[open]').waitFor();
    assert.equal(await page.locator('#settings-language').inputValue(), 'en');
    assert.match(await page.locator('#settings-dialog').innerText(), /Interface language/);
    await page.locator('#settings-language').selectOption('ru');
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    assert.equal(await page.locator('.skip-link[href="#viewer"]').textContent(), 'Перейти к 3D-модели');
    assert.match(await page.locator('#settings-dialog').innerText(), /Язык интерфейса/);
    await page.locator('#settings-dialog .settings-close').click();
    await page.reload();
    await page.locator(settingsOpen).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    await page.locator(settingsOpen).click();
    await page.locator('#settings-language').selectOption('en');
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.locator('#settings-dialog .settings-close').click();

    // 2. Switch to Russian and verify the choice is SAVED across page reload!
    await page.locator(selector).click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
    if (portable) {
      await page.getByRole('button', { name: 'Выбрать папку проекта' }).waitFor();
    } else {
      await page.getByText('Модель загружена', { exact: true }).waitFor();
      const cardTextRu = await page.locator('#tag-card').innerText();
      assert.match(cardTextRu, /Клапаны/);
      assert.match(cardTextRu, /Техническое помещение/);
    }
    await page.reload();
    await page.locator(selector).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'ru');

    // 3. Switch back to English and verify responsive header + Portable empty workspace name
    await page.locator(selector).click();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    if (portable) {
      await page.getByRole('button', { name: /New empty project/ }).click();
      await page.getByRole('button', { name: 'Add model', exact: true }).waitFor();
      assert.equal(await page.locator('#model-name').innerText(), 'New project');
    } else {
      await page.getByText('Model loaded', { exact: true }).waitFor();
      await page.locator('#catalog-toggle-search').click();
      await page.locator('#search').fill('V3_NE_HI');
    }

    for (const width of [1420, 800]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(400);
      const toggle = page.locator('#header-utilities .language-switch');
      const bounds = await toggle.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
      await toggle.click();
      assert.equal(await page.locator('html').getAttribute('lang'), 'ru');
      if (!portable) {
        assert.equal(await page.locator('#search').inputValue(), 'V3_NE_HI');
        const statusText = await page.locator('#exact-search-status').innerText();
        const coverageText = await page.locator('#project-search-coverage').innerText();
        assert.doesNotMatch(statusText, /\bTags:/);
        assert.doesNotMatch(coverageText, /\b(Tags|Table rows|Other models)\b/);
      }
      if (width === 800) {
        const layout = await page.evaluate(() => {
          const overlaps = (a, b) => a && b && a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 &&
            a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect() || null;
          const hdr = document.querySelector('.portal-header');
          const nav = document.querySelector('.workflow-nav');
          const meta = rect('.portal-title-meta'), conn = rect('.connection'), utils = rect('.header-utilities');
          return {
            hdrOverflow: hdr ? hdr.scrollWidth > hdr.clientWidth + 1 : false,
            navOverflow: nav ? nav.scrollWidth > nav.clientWidth + 1 : false,
            overlapMetaConn: overlaps(meta, conn),
            overlapMetaUtils: overlaps(meta, utils),
            overlapConnUtils: overlaps(conn, utils),
          };
        });
        assert.equal(layout.hdrOverflow, false, 'header must not overflow horizontally at 800px');
        assert.equal(layout.navOverflow, false, 'workflow nav must not clip horizontally at 800px');
        assert.equal(layout.overlapMetaConn, false, 'title meta must not overlap connection status at 800px');
        assert.equal(layout.overlapMetaUtils, false, 'title meta must not overlap header utilities at 800px');
        assert.equal(layout.overlapConnUtils, false, 'connection status must not overlap header utilities at 800px');
        if (portable) {
          assert.equal(await page.locator('#first-file strong').innerText(), 'Добавьте первый файл');
          assert.equal(await page.locator('#connection').innerText(), 'Нет модели');
          const advanced = page.locator('.workflow-advanced > summary');
          await advanced.click();
          const lastAction = page.locator('.workflow-advanced-menu button').last();
          await lastAction.click({ trial: true, timeout: 5000 });
          const menuBounds = await page.locator('.workflow-advanced-menu').boundingBox();
          assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= width);
          await page.keyboard.press('Escape');
          await lastAction.waitFor({ state: 'hidden' });
        }
      }
      await toggle.click();
      assert.equal(await page.locator('html').getAttribute('lang'), 'en');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }

    // A Russian worker error wrapped by the UI must become fully English in English mode,
    // including the embedded NwcIO guidance.
    const probe = await page.evaluate(async (message) => {
      const el = document.createElement('div');
      el.textContent = message;
      document.body.append(el);
      await new Promise((resolve) => setTimeout(resolve, 80));
      const text = el.textContent;
      el.remove();
      return text;
    }, "Не удалось открыть модель: " + NAVISWORKS_CONVERSION_HINT);
    assert.match(probe, /^Failed to open model: This Navisworks file needs conversion/);
    assert.doesNotMatch(probe, /NWCIO_PATH|runtime\\|Cannot read properties/);
    assert.doesNotMatch(probe, /[А-Яа-яЁё]/);

    assert.deepEqual(errors, []);
  });
}

test('Hub launch options are temporary in Portable and preserve saved preferences', async t => {
  const browser = await chromium.launch({
    channel: process.env.IFC_BROWSER || 'msedge',
    args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1']
  });
  t.after(() => browser.close());
  const file = process.env.IFC_PORTABLE_HTML || join(process.cwd(), 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  const url = pathToFileURL(file).href;
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 768 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  const preferences = () => page.evaluate(() => [
    document.documentElement.lang, document.documentElement.dataset.themeMode
  ]);
  const go = async suffix => {
    await page.goto(url + suffix);
    await page.locator('dialog[open] .language-switch').first().waitFor();
  };
  await go('?lang=ru&theme=dark');
  assert.deepEqual(await preferences(), ['ru', 'dark']);
  await go('');
  assert.deepEqual(await preferences(), ['en', 'auto']);
  await page.evaluate(() => {
    localStorage.setItem('tectum.language', 'ru');
    localStorage.setItem('edwall-3d-atlas-appearance', JSON.stringify({ version: 1, mode: 'dark', background: false }));
  });
  await go('?lang=en&theme=light');
  assert.deepEqual(await preferences(), ['en', 'light']);
  assert.equal(await page.locator('html').getAttribute('data-scene-background'), 'plain');
  await go('?lang=unknown&theme=sky');
  assert.deepEqual(await preferences(), ['ru', 'dark']);
  await go('?lang=en&lang=ru&theme=light&theme=dark');
  assert.deepEqual(await preferences(), ['ru', 'dark']);
  assert.deepEqual(errors, []);
});
