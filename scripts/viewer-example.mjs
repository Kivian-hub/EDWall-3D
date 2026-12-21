// Create the sample through the same offline export that a Portable user runs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

async function offlinePage(channel, run) {
  const browser = await chromium.launch({
    channel, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const page = await browser.newPage({
      locale: 'en-US', offline: true, acceptDownloads: true, serviceWorkers: 'block',
      viewport: { width: 1440, height: 900 }
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => { if (/^https?:/i.test(req.url())) errors.push(req.url()); });
    const result = await run(page);
    assert.deepEqual(errors, [], 'The example must work without HTTP requests or page errors');
    return result;
  } finally { await browser.close(); }
}

export function buildViewerExample(portablePath, channel = process.env.IFC_BROWSER || 'msedge') {
  return offlinePage(channel, async page => {
    await page.goto(pathToFileURL(portablePath).href);
    await page.locator('#portable-start-primary').getByRole('button', { name: 'Demo', exact: true }).click();
    await page.getByText('Model loaded', { exact: true }).waitFor();
    await page.locator('#workflow-nav [data-workflow="reports"]').click();
    const download = async selector => {
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
      assert.equal(await file.failure(), null);
      return file;
    };
    // The full backup is private. Leave it in the temporary browser context.
    await download('#snapshot-publish-confirm');
    const report = await download('#snapshot-download-report');
    assert.match(report.suggestedFilename(), /^edwall-report-.+-r1\.html$/);
    return readFile(await report.path());
  });
}

export function checkViewerExample(reportPath, channel = process.env.IFC_BROWSER || 'msedge') {
  return offlinePage(channel, async page => {
    await page.goto(pathToFileURL(reportPath).href);
    await page.waitForFunction(() => globalThis.__TECTUM_SNAPSHOT_REPORT_READY__ === true);
    assert.equal(await page.locator('h1').innerText(), '3D snapshot report');
    assert.equal(await page.locator('#workflow-nav').isVisible(), false);
    await page.selectOption('#snapshot-report-tag', 'V3_NE_HI');
    await page.waitForFunction(() => globalThis.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__?.tag === 'V3_NE_HI');
    const scene = await page.evaluate(() => globalThis.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__);
    assert.equal(scene.ids, 1);
    assert.equal(scene.picked, 1);
    assert.ok(scene.triangles > 0 && scene.neighbors > 0);
    assert.equal(await page.locator('#snapshot-report-side').inputValue(), '20');
    return scene;
  });
}
