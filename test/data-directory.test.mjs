import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PUBLIC_VERSION } from '../scripts/release-identity.mjs';
import { resolveDataDirectory, legacyDataDirectoryCandidates, inspectDataDirectory, migrateLegacyDataDirectory, upgradeInstalledData } from '../server/data-directory.mjs';

test('TECTUM_DATA_DIR overrides the data directory and installed builds use LocalAppData', () => {
  const localAppData = join(tmpdir(), 'Tectum-Data-Test', 'LocalAppData');
  assert.equal(resolveDataDirectory({ portalRoot: join(tmpdir(), 'Apps', 'Tectum 3D'), env: { TECTUM_DATA_DIR: join(tmpdir(), 'Data', 'Tectum') }, platform: 'win32' }), join(tmpdir(), 'Data', 'Tectum'));
  assert.equal(resolveDataDirectory({ portalRoot: join(localAppData, 'Programs', 'Tectum 3D'), env: {}, platform: 'win32', localAppData, programFiles: join(tmpdir(), 'Program Files') }), join(localAppData, 'Tectum3D', 'data'));
  assert.equal(resolveDataDirectory({ portalRoot: join(tmpdir(), 'Tectum-3D', 'Portal'), env: {}, platform: 'win32', localAppData }), join(tmpdir(), 'Tectum-3D', 'Portal', 'data'));
});

test('legacy data is discovered, copied with a backup, and never overwritten', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tectum-data-dir-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const oldDir = join(dir, 'old-data');
  const newDir = join(dir, 'Tectum3D', 'data');
  await mkdir(oldDir, { recursive: true });
  await writeFile(join(oldDir, 'tags.sqlite'), 'fake-old-db');
  await writeFile(join(oldDir, 'home-network.json'), '{}');
  assert.deepEqual(legacyDataDirectoryCandidates({ portalRoot: join(dir, 'Portal'), dataDirectory: newDir, env: { TECTUM_LEGACY_DATA_DIRS: oldDir }, platform: 'linux' }), [oldDir]);
  assert.equal(inspectDataDirectory(newDir).exists, false);
  const result = await migrateLegacyDataDirectory({ from: oldDir, to: newDir });
  assert.equal(await readFile(join(newDir, 'tags.sqlite'), 'utf8'), 'fake-old-db');
  assert.equal(await readFile(join(oldDir, 'tags.sqlite'), 'utf8'), 'fake-old-db');
  assert.ok(result.backup.startsWith(join(dir, 'Tectum3D', 'data-backups')));
  assert.equal((await readdir(oldDir)).sort().join(','), 'home-network.json,tags.sqlite');
  assert.throws(() => migrateLegacyDataDirectory({ from: oldDir, to: newDir }), /not empty/i);
  assert.equal(await readFile(join(newDir, 'tags.sqlite'), 'utf8'), 'fake-old-db');
});

test('startPortal uses TECTUM_DATA_DIR for its default database and creates the directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tectum-envdata-'));
  const data = join(dir, 'Tectum3D', 'data');
  const previous = process.env.TECTUM_DATA_DIR;
  const legacy = process.env.KLADIS_DATA_DIR;
  delete process.env.KLADIS_DATA_DIR;
  process.env.TECTUM_DATA_DIR = data;
  let portal;
  try {
    const mod = await import('../server/server.mjs?data-dir-test=' + Date.now());
    portal = await mod.startPortal({ port: 0 });
    assert.equal((await fetch(portal.url + '/api/health')).status, 200);
    assert.ok(existsSync(join(data, 'tags.sqlite')));
    assert.ok(existsSync(join(data, 'mesh-cache')));
  } finally {
    await portal?.close();
    if (previous === undefined) delete process.env.TECTUM_DATA_DIR; else process.env.TECTUM_DATA_DIR = previous;
    if (legacy !== undefined) process.env.KLADIS_DATA_DIR = legacy;
    await rm(dir, { recursive: true, force: true });
  }
});

test('installed upgrade preserves committed WAL records in nested projects, keeps rollback bytes and never overwrites RC4', async t => {
  const localAppData = await mkdtemp(join(tmpdir(), 'installed-upgrade-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const portalRoot = join(localAppData, 'Programs', 'Tectum 3D');
  const old = join(localAppData, 'Kladis3D', 'data');
  const target = join(localAppData, 'Tectum3D', 'data');
  const options = { portalRoot, localAppData, platform: 'win32', env: {} };
  const project = join('projects', 'station', 'tags.sqlite');
  await mkdir(join(old, 'projects', 'station'), { recursive: true });
  await writeFile(join(old, 'home-network.json'), '{"autoDetectLan":true}');
  await writeFile(join(old, 'network-policy.json'), '{"mode":"internet"}');
  await writeFile(join(old, 'projects', 'station', 'marker.txt'), 'keep');
  const source = new DatabaseSync(join(old, project));
  try {
    source.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE tags(id TEXT); INSERT INTO tags VALUES('V001');");
    const dbBytes = await readFile(join(old, project));
    const walBytes = await readFile(join(old, project + '-wal'));
    assert.ok(walBytes.length);
    assert.deepEqual(legacyDataDirectoryCandidates({ ...options, dataDirectory: target }), [old]);
    const other = join(localAppData, 'alternate');
    assert.equal(upgradeInstalledData({ ...options, env: { TECTUM_DATA_DIR: other } }), null);
    assert.equal(upgradeInstalledData({ ...options, portalRoot: join(localAppData, 'zip') }), null);
    assert.equal(existsSync(target), false);
    const result = upgradeInstalledData(options);
    assert.equal(result.from, old);
    assert.equal(result.to, target);
    for (const root of [old, result.backup]) {
      assert.deepEqual(await readFile(join(root, project)), dbBytes);
      assert.deepEqual(await readFile(join(root, project + '-wal')), walBytes);
      assert.equal(JSON.parse(await readFile(join(root, 'home-network.json'))).autoDetectLan, true);
    }
    assert.equal(JSON.parse(await readFile(join(target, 'home-network.json'))).autoDetectLan, false);
    assert.equal(JSON.parse(await readFile(join(target, 'network-policy.json'))).mode, 'local');
    const imported = new DatabaseSync(join(target, project));
    try { assert.equal(imported.prepare('SELECT id FROM tags').get().id, 'V001'); }
    finally { imported.close(); }
    const marker = join(target, 'projects', 'station', 'marker.txt');
    assert.equal(await readFile(marker, 'utf8'), 'keep');
    await writeFile(marker, 'RC4 changes');
    assert.equal(upgradeInstalledData(options), null);
    assert.equal(await readFile(marker, 'utf8'), 'RC4 changes');
  } finally { source.close(); }
});

test('invalid or competing legacy sources fail before exposing a partial target', async t => {
  const localAppData = await mkdtemp(join(tmpdir(), 'upgrade-negative-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const portalRoot = join(localAppData, 'Programs', 'Tectum 3D');
  const old = join(localAppData, 'Kladis3D', 'data');
  const alt = join(localAppData, 'Programs', 'Kladis 3D', 'data');
  const options = { portalRoot, localAppData, platform: 'win32', env: {} };
  const target = join(localAppData, 'Tectum3D', 'data');
  for (const root of [old, alt]) {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'tags.sqlite'), 'invalid');
  }
  assert.throws(() => upgradeInstalledData(options), /multiple/i);
  await rm(join(alt, 'tags.sqlite'));
  assert.throws(() => upgradeInstalledData(options), /database/i);
  assert.equal(existsSync(target), false);
  assert.equal(await readFile(join(old, 'tags.sqlite'), 'utf8'), 'invalid');
  assert.throws(() => migrateLegacyDataDirectory({ from: old, to: join(old, 'nested') }), /overlap/i);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'keep.txt'), 'preserve');
  assert.throws(() => upgradeInstalledData(options), /not empty/i);
  assert.equal(await readFile(join(target, 'keep.txt'), 'utf8'), 'preserve');
});

test('RC4 backup precedes startup and is not replaced by edited data on a repeated launch', async t => {
  const localAppData = await mkdtemp(join(tmpdir(), 'rc4-upgrade-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const portalRoot = join(localAppData, 'Programs', 'Tectum 3D');
  const options = { portalRoot, localAppData, platform: 'win32', env: {}, version: 'test' };
  const target = join(localAppData, 'Tectum3D', 'data');
  const old = join(localAppData, 'Kladis3D', 'data');
  for (const dir of [target, old]) await mkdir(dir, { recursive: true });
  await writeFile(join(old, 'tags.sqlite'), 'untouched');
  const db = new DatabaseSync(join(target, 'tags.sqlite'));
  db.exec('CREATE TABLE tags(id TEXT)');
  db.close();
  await writeFile(join(target, 'marker.txt'), 'rc4');
  const { backup } = upgradeInstalledData(options);
  assert.deepEqual(await readFile(join(backup, 'tags.sqlite')), await readFile(join(target, 'tags.sqlite')));
  await writeFile(join(target, 'marker.txt'), 'new');
  assert.equal(upgradeInstalledData(options), null);
  assert.equal(await readFile(join(target, 'marker.txt'), 'utf8'), 'new');
  assert.equal(await readFile(join(backup, 'marker.txt'), 'utf8'), 'rc4');
  assert.equal(await readFile(join(old, 'tags.sqlite'), 'utf8'), 'untouched');
});

test('custom installation marker and registered Kladis path are distinct from ZIP builds', async t => {
  const localAppData = await mkdtemp(join(tmpdir(), 'custom-upgrade-'));
  t.after(() => rm(localAppData, { recursive: true, force: true }));
  const portalRoot = join(localAppData, 'My apps', 'Tectum');
  const legacy = join(localAppData, 'My apps', 'Kladis');
  const options = { portalRoot, localAppData, platform: 'win32', env: { TECTUM_PREVIOUS_INSTALL: legacy } };
  await mkdir(portalRoot, { recursive: true });
  await mkdir(join(legacy, 'data'), { recursive: true });
  const db = new DatabaseSync(join(legacy, 'data', 'tags.sqlite'));
  db.exec('CREATE TABLE tags(id TEXT)');
  db.close();
  assert.equal(upgradeInstalledData(options), null);
  await writeFile(join(portalRoot, 'tectum-installed.ini'), '[Setup]');
  const { from, to } = upgradeInstalledData(options);
  assert.equal(from, join(legacy, 'data'));
  assert.equal(to, join(localAppData, 'Tectum3D', 'data'));
  assert.deepEqual(await readFile(join(to, 'tags.sqlite')), await readFile(join(from, 'tags.sqlite')));
});

test('bundled upgrade command imports once on Windows and stays inert on other platforms', async t => {
  const local = await mkdtemp(join(tmpdir(), 'upgrade-cli-'));
  t.after(() => rm(local, { recursive: true, force: true }));
  const app = join(local, 'Programs', 'Tectum 3D');
  const old = join(local, 'Kladis3D', 'data');
  const target = join(local, 'Tectum3D', 'data');
  const command = 'scripts/migrate-data-dir.mjs';
  for (const file of [command, 'scripts/release-identity.mjs', 'server/data-directory.mjs', 'package.json']) {
    await mkdir(dirname(join(app, file)), { recursive: true });
    await copyFile(join(import.meta.dirname, '..', file), join(app, file));
  }
  await mkdir(old, { recursive: true });
  const db = new DatabaseSync(join(old, 'tags.sqlite'));
  db.exec('CREATE TABLE tags(id TEXT)');
  db.close();
  const env = { ...process.env, LOCALAPPDATA: local };
  for (const key of ['TECTUM_DATA_DIR', 'KLADIS_DATA_DIR', 'TECTUM_PREVIOUS_INSTALL']) delete env[key];
  const run = () => execFileSync(process.execPath, [command, '--installed-upgrade'], { env, cwd: app, encoding: 'utf8', windowsHide: true });
  const output = run();
  if (process.platform !== 'win32') {
    assert.equal(existsSync(target), false);
    return;
  }
  const { backup } = JSON.parse(await readFile(join(target, '.tectum-installed-' + PUBLIC_VERSION + '.json'), 'utf8'));
  assert.ok(output.includes(backup));
  assert.deepEqual(await readFile(join(backup, 'tags.sqlite')), await readFile(join(old, 'tags.sqlite')));
  assert.equal(run(), '');
});
