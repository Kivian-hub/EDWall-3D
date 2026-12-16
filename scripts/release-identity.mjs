import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const semver = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(pkg.version);
if (!semver || !semver[4]) throw new Error('package.json version must be a prerelease semver');

export const DISPLAY_NAME = 'Kladis 3D';
export const PACKAGE_NAME = pkg.name;
export const SEMVER = pkg.version;
export const PUBLIC_VERSION = `${semver[1]}.${semver[2]}-${semver[4]}`;
export const TAG = `v${PUBLIC_VERSION}`;
export const DESKTOP_EXE = 'Kladis3D.exe';
export const PORTABLE_HTML = 'Kladis3D.html';
export const PORTABLE_DIR = 'Kladis3D-Portable';
export const ARTIFACT_BASENAME = `Kladis-3D-${PUBLIC_VERSION}`;
export const ARTIFACTS = Object.freeze({
  setup: `${ARTIFACT_BASENAME}-Setup.exe`,
  portable: `${ARTIFACT_BASENAME}-Portable.zip`,
  windows: `${ARTIFACT_BASENAME}-Windows-x64.zip`,
});
export const ASSEMBLY_VERSION = `${semver[1]}.${semver[2]}.${semver[3]}.0`;

if (PACKAGE_NAME !== 'kladis-3d') throw new Error('Unexpected package name: ' + PACKAGE_NAME);
