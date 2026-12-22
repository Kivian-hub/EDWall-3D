import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startPortal } from '../server/server.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

const portable = process.env.IFC_PORTABLE_HTML || fileURLToPath(new URL('../release/EDWall-3D-Portable/EDWall-3D.html', import.meta.url));
const fixture = name => fileURLToPath(new URL('../examples/' + name, import.meta.url));

async function filter(page, field, value, property = '') {
  const form = page.locator('#model-tree-filter');
  await form.locator('#model-filter-field').selectOption(field);
  if (property) await form.locator('#model-filter-property').fill(property);
  await form.locator('#model-filter-value').fill(value);
  await form.getByRole('button', { name: 'Apply filter' }).click();
}

for (const edition of ['Desktop', 'Portable']) {
  test(edition + ' browses file hierarchies in a mixed model and filters attributes offline', { timeout: 110000 }, async t => {
    const offline = edition === 'Portable';
    const dir = await mkdtemp(join(tmpdir(), 'model-tree-'));
    const portal = offline ? null : await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
    const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
    t.after(async () => { await browser.close(); await portal?.close(); await rm(dir, { recursive: true, force: true }); });
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 }, offline });
    page.setDefaultTimeout(12000);
    const external = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = request.url();
      if (/^https?:/.test(url) && (offline || new URL(url).origin !== portal.url)) external.push(url);
    });
    await page.goto(offline ? pathToFileURL(portable).href : portal.url);
    if (offline) await page.getByRole('button', { name: /New empty project/ }).click();
    else await page.getByText('Model loaded', { exact: true }).waitFor({ timeout: 30000 });

    for (const models of [[fixture('review.ifc')], [fixture('unit-02.rvm'), fixture('unit-02.att')]]) {
      await page.setInputFiles('#ifc-upload-input', models);
      // Check the geometry hierarchy before creating any tags from the model.
      const close = page.locator('#ifc-import-dialog[open] [data-close]');
      await close.click({ timeout: 30000 });
      await page.waitForFunction(() => !document.getElementById('ifc-upload-btn').disabled, null, { timeout: 30000 });
    }
    const tree = page.locator('#tag-tree');
    const ifc = tree.locator('.model-hierarchy').filter({ hasText: 'review' });
    const rvm = tree.locator('.model-hierarchy').filter({ hasText: 'unit-02' });
    await ifc.getByRole('button', { name: 'Expand EDWall-3D Lab', exact: true }).click();
    await ifc.getByRole('button', { name: 'Expand Plant level', exact: true }).click();
    await ifc.getByRole('button', { name: 'S1-BODY housing', exact: true }).waitFor();
    await rvm.getByRole('button', { name: 'Expand SITE-02', exact: true }).click();
    await rvm.getByRole('button', { name: 'V-205', exact: true }).waitFor();

    await filter(page, 'property', '/A150', 'ATT.SPEC');
    await rvm.getByRole('button', { name: 'Expand SITE-02', exact: true }).click();
    await rvm.getByRole('button', { name: 'V-205', exact: true }).click();
    await page.waitForFunction(() => window.__TECTUM_SCENE_DIAGNOSTICS__?.picked > 0);
    assert.equal(await ifc.getByText('No matching objects.', { exact: true }).count(), 1);
    const rvmEye = rvm.getByRole('button', { name: 'Hide V-205', exact: true });
    const before = await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__.visible);
    await rvmEye.click();
    await page.waitForFunction(count => window.__TECTUM_SCENE_DIAGNOSTICS__.visible < count, before);
    await rvm.getByRole('button', { name: 'Show V-205', exact: true }).click();
    await page.waitForFunction(count => window.__TECTUM_SCENE_DIAGNOSTICS__.visible === count, before);
    await page.locator('#model-filter-clear').click();

    await page.setInputFiles('#ifc-upload-input', {
      name: 'properties.nwd', mimeType: 'application/octet-stream', buffer: nwdWithProperties({ extraLeaves: 5 })
    });
    const nwd = tree.locator('.nwd-section').filter({ hasText: 'properties' });
    await nwd.getByRole('button', { name: 'Expand TestPlant', exact: true }).waitFor({ timeout: 30000 });
    const countBefore = await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__.visible);
    await filter(page, 'property', '0', 'Масса, кг');
    await nwd.getByRole('button', { name: 'V-101', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__TECTUM_SCENE_DIAGNOSTICS__.visible), countBefore);
    assert.equal(await nwd.locator('.nwd-geometry-more').count(), 0);
    await page.locator('#model-filter-clear').click();
    const eye = nwd.locator('.nwd-row').filter({ has: page.getByRole('button', { name: 'TestPlant', exact: true }) }).locator('.nwd-geometry');
    await eye.click();
    await eye.and(nwd.locator('[aria-pressed="true"]')).waitFor({timeout: 30000});
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  });
}

test('Portable reports incomplete branch geometry at the budget and offers one eye control', { timeout: 45000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (['nwAdoptPlan', 'nwLoad'].includes(message.type) && message.payload?.subtree != null) {
        message = { ...message, payload: { ...message.payload, triangleCap: window.simulateBudget ? 0 : message.payload.triangleCap } };
      }
      return post.call(this, message, ...rest);
    };
  });
  await page.goto(pathToFileURL(portable).href);
  await page.evaluate(() => { window.simulateBudget = true; });
  await page.getByRole('button', { name: /New empty project/ }).click();
  const example = nwdWithProperties({ extraLeaves: 8 });
  await page.setInputFiles('#ifc-upload-input', { name: 'budget.nwd', mimeType: 'application/octet-stream', buffer: example });
  const nwd = page.locator('#tag-tree .nwd-section').filter({ hasText: 'budget' });
  const eye = nwd.locator('.nwd-row').filter({ has: page.getByRole('button', { name: 'TestPlant', exact: true }) }).locator('.nwd-geometry');
  await eye.click();
  await nwd.getByRole('alert').filter({ hasText: 'The full model could not be loaded.' }).waitFor();
  assert.equal(await eye.getAttribute('aria-pressed'), 'false');
  assert.equal(await nwd.locator('.nwd-geometry-more').count(), 0);
  await page.evaluate(() => { window.simulateBudget = false; });
  await eye.click();
  await nwd.getByRole('alert').waitFor({state:'hidden'});
  assert.equal(await eye.getAttribute('aria-pressed'), 'true');
  await eye.click();
  await eye.and(nwd.locator('[aria-pressed="false"]')).waitFor();
  assert.equal(await eye.getAttribute('aria-pressed'), 'false');
});
