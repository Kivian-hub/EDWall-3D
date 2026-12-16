// Pack both parser workspaces once and record their version, file list and checksums.
// Usage: node scripts/pack-npm-release.mjs <empty-output-directory>
import { resolve } from 'node:path';
import { packNpmRelease } from './npm-release.mjs';

try {
  const output = resolve(process.argv[2] || process.env.KLADIS_NPM_RELEASE_DIR || 'release/artifacts/npm-release');
  const manifest = packNpmRelease(output);
  console.log(JSON.stringify({ directory: output, packages: manifest.packages.map((entry) => ({ name: entry.name, version: entry.version, filename: entry.filename, sha256: entry.sha256 })) }, null, 2));
} catch (error) {
  console.error('pack-npm-release failed: ' + (error?.message || error));
  process.exitCode = 1;
}
