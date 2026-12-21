// Verify the pre-built npm tarballs and publish them with OIDC trusted publishing.
// Usage: node scripts/publish-npm-release.mjs <npm-release-directory> [--verify-only]
// Publishing is refused outside GitHub Actions. No NPM_TOKEN is read or required.
import { resolve } from 'node:path';
import { publishNpmRelease, verifyNpmRelease } from './npm-release.mjs';

try {
  const args = process.argv.slice(2);
  const verifyOnly = args.includes('--verify-only');
  const directory = args.find((arg) => !arg.startsWith('--')) || process.env.TECTUM_NPM_RELEASE_DIR || 'release/artifacts/npm-release';
  if (verifyOnly) {
    const manifest = verifyNpmRelease(resolve(directory));
    console.log('Verified npm release: ' + manifest.packages.map((entry) => entry.name + '@' + entry.version).join(', '));
  } else {
    publishNpmRelease(resolve(directory));
  }
} catch (error) {
  console.error('publish-npm-release failed: ' + (error?.message || error));
  process.exitCode = 1;
}
