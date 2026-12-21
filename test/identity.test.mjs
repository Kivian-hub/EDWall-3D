import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DISPLAY_NAME, PACKAGE_NAME, SEMVER, PUBLIC_VERSION, TAG, ARTIFACTS, ASSEMBLY_VERSION } from '../scripts/release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');

test('release identity is derived from package.json and maps the public tag', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(DISPLAY_NAME, 'Tectum 3D');
  assert.equal(PACKAGE_NAME, pkg.name);
  assert.equal(SEMVER, pkg.version);
  assert.equal(SEMVER, lock.version);
  assert.equal(PUBLIC_VERSION, SEMVER);
  assert.equal(TAG, 'v' + PUBLIC_VERSION);
  assert.equal(ASSEMBLY_VERSION, SEMVER.split('-')[0] + '.0');
  assert.deepEqual(ARTIFACTS, {
    setup: `Tectum-3D-${SEMVER}-Setup.exe`,
    portable: `Tectum-3D-${SEMVER}-Portable.zip`,
    windows: `Tectum-3D-${SEMVER}-Windows-x64.zip`,
    viewer: `Tectum-3D-${SEMVER}-Dashboard-Viewer.zip`,
  });
});

test('workspace packages share the single version and @tectum scope', () => {
  for (const [dir, expected] of [['nwd-parser', '@tectum-3d/nwd-parser'], ['rvm-parser', '@tectum-3d/rvm-parser']]) {
    const pkg = JSON.parse(read(`packages/${dir}/package.json`));
    assert.equal(pkg.name, expected);
    assert.equal(pkg.version, SEMVER);
  }
});

test('runtime and release entry points consume the identity module', () => {
  assert.match(read('server/api-routes.mjs'), /version:\s*PUBLIC_VERSION/);
  assert.match(read('scripts/notices.mjs'), /DISPLAY_NAME/);
  assert.match(read('scripts/release-windows.mjs'), /release-identity\.mjs/);
  assert.ok(!read('launcher/PortalLauncher.cs').includes('AssemblyVersion('));
  assert.match(read('launcher/build-exe.ps1'), /VersionInfo\.g\.cs/);
});
