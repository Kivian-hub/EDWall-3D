import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DISPLAY_NAME, PACKAGE_NAME, SEMVER, PUBLIC_VERSION, TAG, DESKTOP_EXE, PORTABLE_HTML, PORTABLE_DIR, ARTIFACT_BASENAME, ARTIFACTS, ASSEMBLY_VERSION } from './release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const json = (name) => JSON.parse(read(name));
const pkg = json('package.json');
const lock = json('package-lock.json');

assert.equal(DISPLAY_NAME, 'Kladis 3D');
assert.equal(PACKAGE_NAME, 'kladis-3d');
assert.equal(SEMVER, pkg.version);
assert.equal(SEMVER, '0.1.0-beta');
assert.equal(PUBLIC_VERSION, '0.1-beta');
assert.equal(TAG, 'v' + PUBLIC_VERSION);
assert.equal(lock.version, SEMVER);
assert.equal(lock.packages['']?.version, SEMVER);
assert.equal(ASSEMBLY_VERSION, '0.1.0.0');
assert.deepEqual(ARTIFACTS, {
  setup: 'Kladis-3D-0.1-beta-Setup.exe',
  portable: 'Kladis-3D-0.1-beta-Portable.zip',
  windows: 'Kladis-3D-0.1-beta-Windows-x64.zip',
});
assert.equal(ARTIFACT_BASENAME, 'Kladis-3D-0.1-beta');
assert.equal(DESKTOP_EXE, 'Kladis3D.exe');
assert.equal(PORTABLE_HTML, 'Kladis3D.html');
assert.equal(PORTABLE_DIR, 'Kladis3D-Portable');

for (const [dir, name] of [['nwd-parser', '@kladis/nwd-parser'], ['rvm-parser', '@kladis/rvm-parser']]) {
  const child = json(`packages/${dir}/package.json`);
  assert.equal(child.name, name);
  assert.equal(child.version, SEMVER);
  assert.equal(lock.packages[`packages/${dir}`]?.version, SEMVER);
}

assert.match(read('server/api-routes.mjs'), /version:\s*PUBLIC_VERSION/);
assert.match(read('scripts/notices.mjs'), /DISPLAY_NAME/);
assert.match(read('scripts/release-windows.mjs'), /from '\.\/release-identity\.mjs'/);
assert.ok(!read('launcher/PortalLauncher.cs').includes('AssemblyVersion('), 'launcher must not hard-code the assembly version');
assert.match(read('launcher/build-exe.ps1'), /package\.json/);
assert.match(read('launcher/build-exe.ps1'), /VersionInfo\.g\.cs/);
for (const doc of ['README.md', 'README.ru.md']) {
  assert.ok(read(doc).includes(ARTIFACTS.setup), doc + ' must mention the current Desktop installer');
  assert.ok(read(doc).includes(ARTIFACTS.portable), doc + ' must mention the current portable artifact');
  assert.ok(read(doc).includes(ARTIFACTS.windows), doc + ' must mention the current desktop archive');
}
assert.ok(existsSync(join(root, 'installer', 'kladis-3d.iss')), 'The Inno Setup script is missing');
assert.ok(existsSync(join(root, '.github', 'workflows', 'release.yml')), 'The release workflow is missing');
assert.ok(existsSync(join(root, 'docs', 'CONCEPT.md')));
console.log(`Release identity verified: ${DISPLAY_NAME} ${PUBLIC_VERSION} (${SEMVER}), tag ${TAG}.`);
