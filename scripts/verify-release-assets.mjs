// Verify the bytes that the release workflow is about to attest and publish.
// Usage:
//   node scripts/verify-release-assets.mjs <artifact-directory>
//   node scripts/verify-release-assets.mjs <artifact-directory> --draft-json <gh-release-view.json>
//   node scripts/verify-release-assets.mjs <artifact-directory> --published-json <gh-release-view.json>
//
// The release metadata is the JSON produced by:
//   gh release view "$TAG" --json isDraft,isPrerelease,tagName,assets

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARTIFACTS, PUBLIC_VERSION, TAG } from './release-identity.mjs';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function verifyReleaseAssets(directory) {
  const root = resolve(directory);
  assert.ok(existsSync(root) && statSync(root).isDirectory(), 'Release artifact directory not found: ' + root);
  const sumsPath = join(root, 'SHA256SUMS.txt');
  assert.ok(existsSync(sumsPath), 'Missing SHA256SUMS.txt in ' + root);
  const lines = readFileSync(sumsPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const entries = lines.map((line) => {
    const match = /^([0-9a-f]{64})  ([^/\\]+)$/.exec(line);
    assert.ok(match, 'Invalid SHA256SUMS.txt line: ' + JSON.stringify(line));
    return { name: match[2], expected: match[1] };
  });
  const expectedNames = Object.values(ARTIFACTS).sort();
  assert.deepEqual(entries.map((entry) => entry.name).sort(), expectedNames,
    'SHA256SUMS.txt must list exactly the release artifacts for ' + PUBLIC_VERSION);
  const files = {};
  for (const entry of entries) {
    const path = join(root, entry.name);
    assert.ok(existsSync(path), 'Missing release artifact: ' + entry.name);
    assert.ok(statSync(path).size > 0, 'Empty release artifact: ' + entry.name);
    assert.equal(sha256File(path), entry.expected, 'SHA-256 mismatch for ' + entry.name);
    const header = readFileSync(path).subarray(0, 2).toString('latin1');
    if (entry.name === ARTIFACTS.setup) assert.equal(header, 'MZ', 'Setup.exe is not a Windows executable');
    else assert.equal(header, 'PK', entry.name + ' is not a ZIP archive');
    files[entry.name] = { sha256: entry.expected, size: statSync(path).size };
  }
  assert.equal(files[ARTIFACTS.setup] !== undefined, true);
  return { directory: root, tag: TAG, version: PUBLIC_VERSION, files };
}

export function verifyReleaseMetadata(metadata, local, { expectDraft = true } = {}) {
  assert.ok(metadata && typeof metadata === 'object', 'Release metadata JSON is required');
  assert.equal(metadata.isDraft, expectDraft, 'GitHub release draft state is not ' + expectDraft);
  assert.equal(metadata.isPrerelease, true, 'A release candidate must be a GitHub prerelease');
  assert.equal(metadata.tagName, TAG, 'GitHub release tag does not match the release identity');
  const assets = Array.isArray(metadata.assets) ? metadata.assets : [];
  const expectedNames = [...Object.values(ARTIFACTS), 'SHA256SUMS.txt'].sort();
  assert.deepEqual(assets.map((asset) => asset.name).sort(), expectedNames,
    'GitHub release assets must be exactly the release artifacts and SHA256SUMS.txt');
  for (const asset of assets) {
    const path = join(local.directory, asset.name);
    assert.equal(asset.size, statSync(path).size, 'GitHub asset size mismatch for ' + asset.name);
    if (asset.state !== undefined) assert.equal(asset.state, 'uploaded', 'GitHub asset is not uploaded: ' + asset.name);
    assert.equal(asset.digest, 'sha256:' + sha256File(path), 'GitHub asset digest mismatch for ' + asset.name);
  }
  return true;
}

function parseArgs(argv) {
  const options = { directory: undefined, draftJson: undefined, publishedJson: undefined };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--draft-json') options.draftJson = argv[++index];
    else if (arg === '--published-json') options.publishedJson = argv[++index];
    else if (arg.startsWith('--')) throw new Error('Unknown option: ' + arg);
    else if (!options.directory) options.directory = arg;
    else throw new Error('Unexpected argument: ' + arg);
  }
  if (!options.directory) throw new Error('Usage: node scripts/verify-release-assets.mjs <artifact-directory> [--draft-json <file> | --published-json <file>]');
  if (options.draftJson && options.publishedJson) throw new Error('Use either --draft-json or --published-json, not both.');
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const local = verifyReleaseAssets(options.directory);
  if (options.draftJson) {
    verifyReleaseMetadata(JSON.parse(readFileSync(options.draftJson, 'utf8')), local, { expectDraft: true });
  }
  if (options.publishedJson) {
    verifyReleaseMetadata(JSON.parse(readFileSync(options.publishedJson, 'utf8')), local, { expectDraft: false });
  }
  console.log(JSON.stringify(local, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error('verify-release-assets failed: ' + (error?.message || error));
    process.exitCode = 1;
  }
}
