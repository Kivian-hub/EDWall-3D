import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLinks, checkInstallExamples, checkDownloads } from '../scripts/verify-docs.mjs';
import { readFileSync } from 'node:fs';

test('Release tables offer only published downloads in both languages', () => {
  for (const name of ['README.md', 'README.ru.md', 'docs/RELEASE-NOTES.md']) {
    const text = readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    checkDownloads(name, text);
    for (const file of ['EDWall-3D-Portable.zip', 'EDWall-3D-Server-Windows.zip', 'SHA256SUMS.txt']) {
      assert.throws(() => checkDownloads(name, text.replaceAll('/' + file, '/old')), /unknown download/);
      assert.throws(() => checkDownloads(name, text.replaceAll('/' + file, '')), /direct download/);
    }
    assert.throws(() => checkDownloads(name, text + '\nAlpha'), /outdated/);
    assert.throws(() => checkDownloads(name, text + '\nEDWall-3D-Test'), /outdated/);
    assert.throws(() => checkDownloads(name, text.replaceAll('EDWall-3D.exe', 'START.html')), /Windows executable/);
    if (name.startsWith('README')) {
      assert.throws(() => checkDownloads(name, text.replaceAll('-Setup.exe', '-old.exe')), /Windows installer/);
      assert.throws(() => checkDownloads(name, text + text), /exactly one/);
      assert.throws(() => checkDownloads(name, text.replace('EDWall-Portable.zip', 'old')), /suite link/);
    }
  }
});

function sample(link, body = '## Review\n\n## Review\n\n## Обзор') {
  return new Map([
    ['README.md', link],
    ['docs/guide.md', body],
    ['docs/view.png', '']
  ]);
}

test('Documentation uses tracked names, local fragments and case-sensitive image paths', () => {
  const valid = '[Review](docs/guide.md#review-1)\n[RU](docs/guide.md#обзор)\n<picture><source srcset="docs/view.png"></picture>';
  assert.equal(checkLinks(sample(valid), ['README.md']), 3);
  for (const url of ['docs/Guide.md', 'docs/guide.md#absent', 'docs/guide.md#review-2', '../README.md', 'missing.png']) {
    assert.throws(() => checkLinks(sample('[Bad](' + url + ')'), ['README.md']), /README.md:1/);
  }
  assert.throws(() => checkLinks(sample(valid + '\n<img src="docs/View.png">'), ['README.md']), /README.md:4/);
});

test('Documentation cannot hide a guide behind a cycle, example or second language', () => {
  const files = sample('```sh\n[Example](docs/guide.md)\n```', '[Self](guide.md)');
  files.set('README.ru.md', '[Other](README.md) [Guide](docs/guide.md)');
  assert.throws(() => checkLinks(files, ['README.ru.md','README.md']), /Unreachable.*README.md.*guide.md/);
});

test('Parser instructions must be usable without an assumed public registry entry', () => {
  assert.throws(() => checkInstallExamples('npm install @edwall-3d/nwd-parser'), /tarball/);
  assert.throws(() => checkInstallExamples('npm i --save @edwall-3d/rvm-parser'), /tarball/);
  assert.doesNotThrow(() => checkInstallExamples('npm install --offline ./example.tgz'));
});
