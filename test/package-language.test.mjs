import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// The scan covers everything `npm pack` would publish (runtime, types, README,
// license notices, package metadata). Test fixtures are intentionally outside
// the tarball and are not scanned: `.att` fixtures must carry CP1251 and
// UTF-16LE bytes, and generated test names may contain Cyrillic.
const root = resolve(import.meta.dirname, '..');
const packages = ['nwd-parser', 'rvm-parser'];
const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

function packedFiles(name) {
  const cwd = join(root, 'packages', name);
  const args = ['pack', '--dry-run', '--ignore-scripts', '--json'];
  const out = existsSync(npmCli)
    ? execFileSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8' })
    : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  const [packed] = JSON.parse(out);
  assert.ok(Array.isArray(packed?.files), name + ': npm pack did not return a file list');
  return packed.files.map((entry) => entry.path);
}

test('published npm parser packages contain no Cyrillic prose or Russian locale references', () => {
  for (const name of packages) {
    const dir = join(root, 'packages', name);
    const files = packedFiles(name);
    assert.ok(files.includes('README.md'), name + ' must publish its README');
    assert.ok(files.includes('index.mjs'), name + ' must publish its runtime entry point');
    assert.ok(files.every((file) => !file.startsWith('test/')), name + ' must not publish tests or fixtures');

    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8');
      assert.doesNotMatch(text, /\p{Script=Cyrillic}/u, `${name} publishes Cyrillic text in ${file}`);
      assert.doesNotMatch(text, /\bru[-_]RU\b/i, `${name} publishes a Russian locale reference in ${file}`);
    }
  }
});
