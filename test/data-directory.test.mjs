import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resolveDataDirectory, legacyDataDirectoryCandidates, inspectDataDirectory, migrateLegacyDataDirectory } from '../server/data-directory.mjs';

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
    await rm(dir, { recursive: true, force: true });
  }
});
