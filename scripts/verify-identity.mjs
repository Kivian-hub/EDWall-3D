import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DISPLAY_NAME, PACKAGE_NAME, SEMVER, PUBLIC_VERSION, TAG, DESKTOP_EXE, PORTABLE_HTML, PORTABLE_DIR, ARTIFACT_BASENAME, ARTIFACTS, ASSEMBLY_VERSION } from './release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const json = (name) => JSON.parse(read(name));
const pkg = json('package.json');
const lock = json('package-lock.json');

for (const mode of ['light', 'dark']) {
  const wordmark = read('src/brand/edwall-' + mode + '.svg');
  assert.ok(wordmark.includes('aria-label="' + DISPLAY_NAME + '"'));
  assert.ok(wordmark.includes('>EDWall<tspan') && wordmark.includes('>-3D</tspan>'));
}
for (const name of ['index.html', 'report-model.html', 'src/locales/en.json', 'src/locales/ru.json', 'README.md', 'README.ru.md']) {
  assert.doesNotMatch(read(name), /Tectum 3D|Tectum3D\.(exe|html)|Tectum-3D-/i, name);
}
assert.equal(DISPLAY_NAME, 'EDWall-3D');
assert.equal(PACKAGE_NAME, 'edwall-3d');
assert.equal(SEMVER, pkg.version);
assert.equal(PUBLIC_VERSION, SEMVER);
assert.equal(TAG, 'v' + PUBLIC_VERSION);
assert.equal(lock.version, SEMVER);
assert.equal(lock.packages['']?.version, SEMVER);
assert.equal(ASSEMBLY_VERSION, SEMVER.split('-')[0] + '.0');
assert.deepEqual(ARTIFACTS, {
  setup: `EDWall-3D-${SEMVER}-Setup.exe`,
  portable: `EDWall-3D-${SEMVER}-Portable.zip`,
  windows: `EDWall-3D-${SEMVER}-Windows-x64.zip`,
  viewer: `EDWall-3D-${SEMVER}-Dashboard-Viewer.zip`,
});
assert.equal(ARTIFACT_BASENAME, `EDWall-3D-${SEMVER}`);
assert.equal(DESKTOP_EXE, 'EDWall-3D.exe');
assert.equal(PORTABLE_HTML, 'EDWall-3D.html');
assert.equal(PORTABLE_DIR, 'EDWall-3D-Portable');

for (const [dir, name] of [['nwd-parser', '@edwall-3d/nwd-parser'], ['rvm-parser', '@edwall-3d/rvm-parser']]) {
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
  assert.ok(read(doc).includes(ARTIFACTS.viewer), doc + ' must mention the current Viewer archive');
}
assert.ok(read('docs/QUICKSTART.md').includes(SEMVER), 'The bundled quick start must name the current version');
assert.ok(read('docs/VIEWER-QUICKSTART.md').includes(ARTIFACTS.viewer), 'The Viewer quick start must name its package');
assert.ok(read('index.html').includes('<title>' + DISPLAY_NAME + '</title>'), 'The application title must use the release name');
assert.equal(json('public/manifest.webmanifest').short_name, DISPLAY_NAME);
assert.ok(read('installer/edwall-3d.iss').includes('#define MyAppName "' + DISPLAY_NAME + '"'), 'The installer must use the release name');
assert.ok(existsSync(join(root, '.github', 'workflows', 'release.yml')), 'The release workflow is missing');
assert.ok(existsSync(join(root, 'docs', 'CONCEPT.md')));
console.log(`Release identity verified: ${DISPLAY_NAME} ${PUBLIC_VERSION} (${SEMVER}), tag ${TAG}.`);
