// Release smoke test for the actual Windows artifacts built by the release workflow.
// Usage: node scripts/smoke-release-windows.mjs --artifacts <directory> [--keep] [--browser msedge]
// It verifies SHA256SUMS.txt, all three ZIP inventories, opens the Portable HTML in a
// browser without network, starts the unpacked Desktop ZIP, then installs, updates
// with the application running, and uninstalls the real Setup.exe while checking
// that the user data directory survives.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { checkViewerExample } from './viewer-example.mjs';
import { ARTIFACTS, DISPLAY_NAME, PUBLIC_VERSION } from './release-identity.mjs';
import { verifyReleaseAssets, sha256File } from './verify-release-assets.mjs';

const root = resolve(import.meta.dirname, '..');
const base = process.env.RUNNER_TEMP || join(root, '.local', 'smoke');
mkdirSync(base, { recursive: true });
const work = mkdtempSync(join(base, 'release-'));

function parseArgs(argv) {
  const options = { artifacts: undefined, keep: false, browser: process.env.IFC_BROWSER || 'msedge' };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--artifacts') options.artifacts = argv[++index];
    else if (arg.startsWith('--artifacts=')) options.artifacts = arg.slice('--artifacts='.length);
    else if (arg === '--keep') options.keep = true;
    else if (arg === '--browser') options.browser = argv[++index];
    else throw new Error('Unknown argument: ' + arg);
  }
  if (!options.artifacts) throw new Error('Usage: node scripts/smoke-release-windows.mjs --artifacts <directory> [--keep] [--browser msedge]');
  return options;
}

function sleep(ms) { return new Promise((resolvePromise) => setTimeout(resolvePromise, ms)); }

async function waitFor(label, check, timeoutMs = 30000, intervalMs = 250) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await check();
      if (value) return value;
      lastError = undefined;
    } catch (error) { lastError = error; }
    await sleep(intervalMs);
  }
  throw new Error('Timed out waiting for ' + label + (lastError ? ': ' + lastError.message : ''));
}

function runProcess(exe, args, { timeout = 600000 } = {}) {
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error('Command failed (' + result.status + '): ' + exe + ' ' + args.join(' ') + '\n' + (result.stdout || '').slice(-3000) + '\n' + (result.stderr || '').slice(-3000));
  }
  return result;
}

function assertSafeEntry(name) {
  assert.ok(name && !name.startsWith('/') && !name.includes('\\') && !/^[A-Za-z]:/.test(name), 'Unsafe archive entry: ' + name);
  assert.ok(!name.split('/').includes('..'), 'Unsafe archive entry: ' + name);
}

async function extractZip(zipPath, destination) {
  const archive = await JSZip.loadAsync(readFileSync(zipPath));
  const files = {};
  for (const [name, entry] of Object.entries(archive.files)) {
    assertSafeEntry(name);
    if (entry.dir) continue;
    const output = join(destination, ...name.split('/'));
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, await entry.async('nodebuffer'));
    files[name] = output;
  }
  const manifest = JSON.parse(readFileSync(join(destination, 'SHA256.json'), 'utf8'));
  const names = Object.keys(files).filter((name) => name !== 'SHA256.json').sort();
  assert.deepEqual(names, Object.keys(manifest).sort(), 'SHA256.json inventory does not match ' + zipPath);
  for (const name of names) assert.equal(sha256File(files[name]), manifest[name], 'SHA256.json mismatch for ' + name);
  return { files, manifest };
}

async function getHealth() {
  try {
    const response = await fetch('http://127.0.0.1:8775/api/health', { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return null;
    return await response.json();
  } catch { return null; }
}

async function api(path, init) {
  const response = await fetch('http://127.0.0.1:8775' + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    signal: AbortSignal.timeout(30000)
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body };
}

function launchLauncher(exe, dataDirectory) {
  return spawn(exe, ['--headless-test'], {
    cwd: dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, TECTUM_DATA_DIR: dataDirectory }
  });
}

async function waitForHealth() {
  const health = await waitFor('EDWall-3D /api/health', async () => {
    const value = await getHealth();
    return value && value.app === 'tectum' ? value : null;
  }, 45000, 300);
  assert.equal(health.version, PUBLIC_VERSION, 'Installed /api/health version does not match release identity');
  return health;
}

async function stopLauncher(exe, child) {
  assert.ok(await getHealth(), 'EDWall-3D is not answering before --stop');
  runProcess(exe, ['--stop'], { timeout: 30000 });
  await waitFor('EDWall-3D to stop listening', async () => (await getHealth()) === null, 20000);
  try { await waitFor('EDWall-3D launcher to exit', () => child.exitCode !== null, 20000); }
  catch (error) {
    try { child.kill(); } catch { /* already gone */ }
    throw error;
  }
}

const smokeRecord = 'SMOKE-001';
const importBody = {
  name: 'Release smoke',
  source: 'release-smoke.xlsx',
  sheet: 'Smoke',
  headerRow: 1,
  tagColumn: 0,
  headers: ['Tag', 'Status'],
  rows: [[smokeRecord, 'Ready']]
};

async function importSmokeRecord() {
  const imported = await api('/api/excel-import', { method: 'POST', body: JSON.stringify(importBody) });
  assert.equal(imported.status, 201, 'Smoke import failed: ' + JSON.stringify(imported.body).slice(0, 800));
  const found = await api('/api/search?q=' + encodeURIComponent(smokeRecord));
  assert.equal(found.status, 200);
  assert.ok(Array.isArray(found.body.codes) && found.body.codes.includes(smokeRecord), 'Smoke record was not found after import');
}

async function checkPortable(artifacts) {
  console.log('Smoke: Portable ZIP and offline HTML');
  const directory = join(work, 'portable');
  mkdirSync(directory);
  const { files } = await extractZip(join(artifacts, ARTIFACTS.portable), directory);
  for (const name of ['EDWall-3D.html', 'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'README.txt', 'START.md', 'Demo-Project/project.sqlite',
    'Examples/valve.nwd', 'Examples/unit-02.rvm', 'Examples/unit-02.att']) {
    assert.ok(files[name], 'Portable ZIP is missing ' + name);
  }
  const browser = await chromium.launch({
    channel: options.browser,
    args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1']
  });
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    const externalRequests = [];
    const pageErrors = [];
    page.on('request', (request) => { if (/^https?:/i.test(request.url())) externalRequests.push(request.url()); });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(pathToFileURL(join(directory, 'EDWall-3D.html')).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.getByRole('button', { name: 'Choose project folder' }).waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(500);
    assert.ok((await page.title()).startsWith(DISPLAY_NAME), 'Portable title must use the release name');
    assert.deepEqual(externalRequests, [], 'Portable HTML made an HTTP request');
    assert.deepEqual(pageErrors, [], 'Portable HTML raised a page error');
    await page.getByText('Component licenses', { exact: true }).click();
    assert.match(await page.locator('.component-licenses pre').innerText(), /Mozilla Public License/);
    await context.close();
  } finally {
    await browser.close();
  }
}

async function checkWindowsZip(artifacts) {
  console.log('Smoke: Windows-x64 ZIP and its bundled Node.js');
  const directory = join(work, 'windows-x64');
  mkdirSync(directory);
  const { files } = await extractZip(join(artifacts, ARTIFACTS.windows), directory);
  for (const name of [
    'EDWall-3D.exe', 'runtime/node.exe', 'runtime/LICENSE.txt', 'LICENSE', 'THIRD-PARTY-NOTICES.txt',
    'EDWall-3D/server/server.mjs', 'EDWall-3D/dist/index.html', 'EDWall-3D/core/catalog/schema-version.mjs',
    'EDWall-3D/node_modules/three/package.json', 'EDWall-3D/scripts/migrate-data-dir.mjs',
    'Demo-Project/registry/registry.xlsx', 'Examples/review.ifc'
  ]) {
    assert.ok(files[name], 'Windows-x64 ZIP is missing ' + name);
  }
  assert.ok(!Object.keys(files).some((name) => /(^|\/)data\/(tags\.sqlite|home-network\.json|projects\/)/.test(name)), 'Windows-x64 ZIP contains user data');
  const start = readFileSync(files['START.md'], 'utf8');
  assert.ok(start.includes('EDWall-3D.exe') && !/START\.html|EDWall-3D\.html|server\.mjs/.test(start));
  for (const lang of ['ru', 'en']) {
    const name = 'images/windows-search-' + lang + '.png';
    assert.ok(start.includes('](' + name + ')') && files[name], 'Missing Windows example ' + name);
  }
  const nodeVersion = runProcess(files['runtime/node.exe'], ['--version'], { timeout: 30000 }).stdout.trim();
  assert.match(nodeVersion, /^v24\./, 'Bundled Node.js is not version 24');
  const zipExe = files['EDWall-3D.exe'];
  const child = launchLauncher(zipExe, join(work, 'zip-userdata'));
  await waitForHealth();
  await stopLauncher(zipExe, child);
}

async function checkInstaller(artifacts) {
  console.log('Smoke: Setup.exe install, update with the app running, uninstall');
  const setup = join(artifacts, ARTIFACTS.setup);
  const installDir = join(work, 'install');
  const dataDir = join(work, 'userdata');
  const installLog = join(work, 'install.log');
  const installArgs = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/DIR=' + installDir, '/LOG=' + installLog];

  runProcess(setup, installArgs);
  for (const relativePath of [
    'EDWall-3D.exe', 'runtime/node.exe', 'runtime/LICENSE.txt', 'LICENSE', 'THIRD-PARTY-NOTICES.txt',
    'server/server.mjs', 'dist/index.html', 'core/catalog/schema-version.mjs', 'node_modules/three/package.json',
    'Demo-Project/project.sqlite', 'Examples/review.ifc'
  ]) {
    assert.ok(existsSync(join(installDir, ...relativePath.split('/'))), 'Installed app is missing ' + relativePath);
  }
  assert.ok(!existsSync(join(installDir, 'data', 'tags.sqlite')), 'Installer created user data inside the program directory');
  const uninstallerName = readdirSync(installDir).find((name) => /^unins\d+\.exe$/i.test(name));
  assert.ok(uninstallerName, 'Inno Setup uninstaller was not created');
  const uninstaller = join(installDir, uninstallerName);
  const startShortcut = process.env.APPDATA
    ? join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', DISPLAY_NAME, DISPLAY_NAME + '.lnk') : null;
  if (startShortcut) assert.ok(existsSync(startShortcut), 'Start-menu shortcut was not created');

  // First run: start the installed launcher, let it create its data directory and
  // import a record through the local API.
  let child = launchLauncher(join(installDir, 'EDWall-3D.exe'), dataDir);
  await waitForHealth();
  await waitFor('tags.sqlite in TECTUM_DATA_DIR', () => existsSync(join(dataDir, 'tags.sqlite')), 20000);
  await importSmokeRecord();
  writeFileSync(join(dataDir, 'release-smoke-marker.json'), JSON.stringify({ version: PUBLIC_VERSION, record: smokeRecord }) + '\n');
  await stopLauncher(join(installDir, 'EDWall-3D.exe'), child);
  const databaseBeforeUpdate = sha256File(join(dataDir, 'tags.sqlite'));

  // The launcher is running again when Setup.exe starts the update. Setup asks it
  // to stop through --stop, replaces only program files, and must not touch data.
  child = launchLauncher(join(installDir, 'EDWall-3D.exe'), dataDir);
  await waitForHealth();
  runProcess(setup, installArgs);
  assert.equal(await getHealth(), null, 'Installer should have stopped the running EDWall-3D');
  assert.equal(sha256File(join(dataDir, 'tags.sqlite')), databaseBeforeUpdate, 'Upgrade changed the user database');
  assert.ok(existsSync(join(dataDir, 'release-smoke-marker.json')), 'Upgrade removed user data');

  child = launchLauncher(join(installDir, 'EDWall-3D.exe'), dataDir);
  await waitForHealth();
  const found = await api('/api/search?q=' + encodeURIComponent(smokeRecord));
  assert.equal(found.status, 200);
  assert.ok(found.body.codes.includes(smokeRecord), 'User record was lost after the in-place upgrade');
  await stopLauncher(join(installDir, 'EDWall-3D.exe'), child);

  runProcess(uninstaller, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { timeout: 300000 });
  await waitFor('uninstaller to remove EDWall-3D.exe', () => !existsSync(join(installDir, 'EDWall-3D.exe')), 20000);
  assert.ok(existsSync(join(dataDir, 'tags.sqlite')), 'Uninstall deleted the user database without consent');
  assert.ok(existsSync(join(dataDir, 'release-smoke-marker.json')), 'Uninstall deleted the user data directory without consent');
  if (startShortcut) assert.ok(!existsSync(startShortcut), 'Uninstall left the Start-menu shortcut behind');

  const { DatabaseSync } = await import('node:sqlite');
  const database = new DatabaseSync(join(dataDir, 'tags.sqlite'), { readOnly: true });
  try {
    const row = database.prepare('SELECT code FROM tags WHERE code = ?').get(smokeRecord);
    assert.equal(row?.code, smokeRecord, 'Smoke record is not preserved in the database after uninstall');
  } finally { database.close(); }
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
  const artifacts = resolve(options.artifacts);
  const local = verifyReleaseAssets(artifacts);
  console.log('Smoke: SHA256SUMS.txt verified for ' + Object.keys(local.files).join(', '));
  assert.equal(await getHealth(), null, 'Port 8775 is already serving /api/health before the smoke test');
  await checkPortable(artifacts);
  const { files } = await extractZip(join(artifacts, ARTIFACTS.viewer), join(work, 'viewer'));
  for (const file of ['Demo.html', 'report-model.html', 'START.md', 'SNAPSHOT-CONTRACT.md', 'SNAPSHOT-REPORT.md']) {
    assert.ok(files[file], 'Viewer ZIP is missing ' + file);
  }
  const guide = readFileSync(files['START.md'], 'utf8');
  for (const locale of ['en', 'ru']) {
    const image = 'images/dashboard-viewer-' + locale + '.png';
    assert.ok(guide.includes('](' + image + ')'), 'Missing illustration in guide: ' + image);
    assert.ok(files[image], 'Viewer ZIP is missing ' + image);
    assert.equal(sha256File(files[image]), sha256File(join(root, 'docs', image)), 'Stale illustration: ' + image);
  }
  console.log('Smoke: offline Dashboard Viewer', await checkViewerExample(files['Demo.html'], options.browser));
  await checkWindowsZip(artifacts);
  await checkInstaller(artifacts);
  console.log('Release smoke passed for ' + PUBLIC_VERSION + ': ' + artifacts);
  if (!options.keep) rmSync(work, { recursive: true, force: true });
} catch (error) {
  console.error('Release smoke failed: ' + (error?.stack || error));
  console.error('Smoke work directory kept at ' + work);
  process.exitCode = 1;
}
