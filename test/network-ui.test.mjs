import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { saveServerNetworkPolicy } from '../server/network-policy-file.mjs';
import { startPortal } from '../server/server.mjs';

test('network mode settings warn, persist in the browser profile, approve origins, and show the egress log', { timeout: 60000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'network-ui-'));
  await saveServerNetworkPolicy(join(dir,'network-policy.json'),{mode:'internet',allowlist:[
    {scope:'internet',origin:'https://api.example.test',consumer:'metabase'}
  ]});
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });
  const browser = await chromium.launch({ channel: process.env.IFC_BROWSER || 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 850 } });
  // The sample origin is intercepted. Do not send requests beyond this test server.
  await page.route('**/*', route => route.request().url().startsWith(portal.url)
    ? route.continue() : route.abort());
  async function confirm(action = 'Apply') {
    const dialog = page.locator('dialog[open]').filter({
      has: page.getByRole('button', { name: 'Apply', exact: true })
    }).last();
    const message = await dialog.innerText();
    await dialog.getByRole('button', { name: action, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    return message;
  }
  await page.goto(portal.url);
  await page.locator('#network-mode-indicator').waitFor({ timeout: 15000 });
  assert.equal((await page.locator('#network-mode-indicator').innerText()).trim(), 'Local only');
  await page.locator('#network-mode-indicator').click();
  await page.locator('#settings-dialog[open]').waitFor();
  assert.equal(await page.locator('#network-mode-local').isChecked(), true);

  await page.locator('#network-mode-internet').check();
  const internetMessage = await confirm();
  assert.match(internetMessage, /request data/i);
  assert.match(internetMessage, /HTTPS/);
  await page.waitForFunction(() => document.getElementById('network-mode-indicator')?.textContent === 'Approved internet services');
  await page.locator('#network-origin-url').fill('https://api.example.test/v1');
  await page.locator('#network-origin-consumer').fill('metabase');
  await page.locator('#network-origin-label').fill('Example API');
  await page.locator('#network-origin-reason').fill('Read tag totals');
  await page.getByRole('button', { name: 'Approve origin', exact: true }).click();
  const originMessage = await confirm();
  assert.match(originMessage, /api\.example\.test/);
  await page.locator('.network-origin').filter({ hasText: 'https://api.example.test' }).waitFor();
  assert.match(await page.locator('#settings-network-mode').innerText(), /metabase/);

  await page.route('https://api.example.test/probe', (route) => route.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*', 'content-type': 'text/plain' } }));
  assert.equal(await page.evaluate(async () => (await window.__TECTUM_NETWORK__.netFetch('https://api.example.test/probe', { purpose: 'ui-test', connectorId: 'metabase' })).status), 200);
  await page.locator('#network-egress summary').click();
  await page.locator('#network-egress').waitFor({ state: 'visible' });
  assert.match(await page.locator('#network-egress').innerText(), /api\.example\.test/);
  assert.match(await page.locator('#network-egress').innerText(), /ui-test/);
  await page.locator('#network-forget-secrets').click();
  assert.match(await page.locator('#settings-network-mode').innerText(), /Session tokens cleared/);

  await page.reload();
  await page.locator('#network-mode-indicator').waitFor({ timeout: 15000 });
  assert.equal((await page.locator('#network-mode-indicator').innerText()).trim(), 'Approved internet services');
  await page.locator('#network-mode-indicator').click();
  await page.locator('#settings-dialog[open]').waitFor();
  await page.locator('.network-origin').filter({ hasText: 'https://api.example.test' }).waitFor();
  assert.equal(await page.locator('#network-mode-internet').isChecked(), true);

  await page.locator('#network-mode-lan').click();
  const dismissedMessage = await confirm('Cancel');
  assert.match(dismissedMessage, /Local network/i);
  assert.equal((await page.locator('#network-mode-indicator').innerText()).trim(), 'Approved internet services');
  await page.locator('#network-mode-lan').click();
  await confirm();
  await page.waitForFunction(() => document.getElementById('network-mode-indicator')?.textContent === 'Local network');
  await page.locator('#network-mode-local').click();
  await page.waitForFunction(() => document.getElementById('network-mode-indicator')?.textContent === 'Local only');
  assert.equal(await page.locator('#settings-dialog').evaluate((node) => node.open), true);
});
