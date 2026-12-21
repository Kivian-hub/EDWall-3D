// Shared helpers for packing, verifying and trusted-publishing the two parser packages.
// The tarballs are created once in the build job and are never re-packed for publication.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SEMVER, PUBLIC_VERSION, TAG } from './release-identity.mjs';

const root = resolve(import.meta.dirname, '..');

export const PACKAGE_DEFINITIONS = [
  { dir: 'nwd-parser', name: '@tectum-3d/nwd-parser' },
  { dir: 'rvm-parser', name: '@tectum-3d/rvm-parser' }
];
const MANIFEST_NAME = 'npm-packages.json';
const REQUIRED_FILES = ['LICENSE', 'NOTICE', 'README.md', 'index.d.ts', 'index.mjs'];

export function npmCliPath() {
  const path = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    resolve(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
  ].find(candidate => candidate && existsSync(candidate));
  assert.ok(path, 'npm CLI not found for this Node installation');
  return path;
}

function digest(algo, bytes) {
  return createHash(algo).update(bytes).digest('hex');
}

function integrity(bytes) {
  return 'sha512-' + createHash('sha512').update(bytes).digest('base64');
}

// Read the regular-file names directly from an npm tarball so the manifest file list
// is checked against the bytes that will be published, not just trusted on faith.
function tarballFiles(path) {
  const bytes = gunzipSync(readFileSync(path));
  const names = [];
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((value) => value === 0)) break;
    const text = (start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '').trim();
    const name = text(0, 100);
    const prefix = text(345, 155);
    const sizeText = header.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim();
    const size = parseInt(sizeText || '0', 8);
    assert.ok(Number.isFinite(size) && size >= 0, 'Invalid tar size in ' + path);
    const type = String.fromCharCode(header[156] || 48);
    const fullName = prefix ? prefix + '/' + name : name;
    if (type === '0' || type === '\0') names.push(fullName.replace(/^package\//, ''));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return names.sort();
}

export function packNpmRelease(outputDirectory = process.env.TECTUM_NPM_RELEASE_DIR || join(root, 'release', 'artifacts', 'npm-release')) {
  const output = resolve(outputDirectory);
  if (existsSync(output)) {
    assert.ok(statSync(output).isDirectory(), 'NPM output path is not a directory: ' + output);
    assert.equal(readdirSync(output).length, 0, 'NPM output directory must be empty: ' + output);
  } else {
    mkdirSync(output, { recursive: true });
  }
  const npm = npmCliPath();
  const packages = [];
  for (const definition of PACKAGE_DEFINITIONS) {
    const packageDirectory = join(root, 'packages', definition.dir);
    const packedJson = execFileSync(process.execPath, [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', output], {
      cwd: packageDirectory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
    });
    const packed = JSON.parse(packedJson);
    assert.equal(packed.length, 1, 'npm pack must produce exactly one tarball for ' + definition.name);
    const entry = packed[0];
    assert.equal(entry.name, definition.name);
    assert.equal(entry.version, SEMVER);
    assert.ok(entry.filename === 'tectum-3d-' + definition.dir + '-' + SEMVER + '.tgz', 'Unexpected tarball name: ' + entry.filename);
    const path = join(output, entry.filename);
    assert.ok(existsSync(path), 'npm pack did not create ' + path);
    const bytes = readFileSync(path);
    const files = entry.files.map((file) => file.path).sort();
    for (const required of REQUIRED_FILES) assert.ok(files.includes(required), definition.name + ' is missing ' + required);
    assert.ok(files.every((file) => !/^test\//.test(file) && !/\.test\.mjs$/.test(file)), definition.name + ' must not ship tests');
    assert.equal(entry.shasum, digest('sha1', bytes));
    assert.equal(entry.integrity, integrity(bytes));
    packages.push({
      name: entry.name,
      version: entry.version,
      filename: entry.filename,
      sha256: digest('sha256', bytes),
      integrity: entry.integrity,
      files
    });
  }
  const manifest = {
    tag: TAG,
    version: SEMVER,
    publicVersion: PUBLIC_VERSION,
    commit: process.env.GITHUB_SHA || null,
    packages
  };
  writeFileSync(join(output, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export function verifyNpmRelease(outputDirectory) {
  const output = resolve(outputDirectory);
  const manifestPath = join(output, MANIFEST_NAME);
  assert.ok(existsSync(manifestPath), 'Missing npm release manifest: ' + manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.version, SEMVER);
  assert.equal(manifest.tag, TAG);
  assert.equal(manifest.publicVersion, PUBLIC_VERSION);
  if (process.env.GITHUB_SHA) {
    assert.equal(manifest.commit, process.env.GITHUB_SHA, 'npm manifest commit does not match this workflow commit');
  }
  assert.equal(manifest.packages.length, PACKAGE_DEFINITIONS.length);
  assert.deepEqual(manifest.packages.map((entry) => entry.name).sort(), PACKAGE_DEFINITIONS.map((entry) => entry.name).sort());
  for (const entry of manifest.packages) {
    assert.equal(entry.version, SEMVER, entry.name + ' version does not match release identity');
    assert.ok(!entry.filename.includes('/') && !entry.filename.includes('\\'), 'Invalid tarball filename: ' + entry.filename);
    const path = join(output, entry.filename);
    assert.ok(existsSync(path), 'Missing npm tarball: ' + entry.filename);
    const bytes = readFileSync(path);
    assert.equal(entry.sha256, digest('sha256', bytes), 'npm tarball SHA-256 mismatch: ' + entry.filename);
    assert.equal(entry.integrity, integrity(bytes), 'npm tarball integrity mismatch: ' + entry.filename);
    assert.deepEqual(entry.files.slice().sort(), tarballFiles(path), 'Manifest files do not match tarball ' + entry.filename);
    for (const required of REQUIRED_FILES) assert.ok(entry.files.includes(required), entry.name + ' is missing ' + required);
    assert.ok(entry.files.every((file) => !/^test\//.test(file) && !/\.test\.mjs$/.test(file)), entry.name + ' must not ship tests');
  }
  return manifest;
}

export function publishNpmRelease(outputDirectory) {
  const manifest = verifyNpmRelease(outputDirectory);
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('npm publication uses GitHub OIDC trusted publishing and is only allowed inside GitHub Actions.');
  }
  const npm = npmCliPath();
  for (const entry of manifest.packages) {
    console.log('Publishing ' + entry.name + '@' + entry.version + ' with provenance...');
    execFileSync(process.execPath, [npm, 'publish', join(resolve(outputDirectory), entry.filename), '--provenance', '--tag', 'next', '--access', 'public', '--ignore-scripts'], {
      cwd: root, stdio: 'inherit'
    });
  }
  return manifest;
}
