import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLinks, checkInstallExamples, checkDownloads } from '../scripts/verify-docs.mjs';
import { ARTIFACTS, TAG } from '../scripts/release-identity.mjs';

test('Release tables link to the matching files and checksum manifest', () => {
  const names = [...Object.values(ARTIFACTS), 'SHA256SUMS.txt'];
  const heading = 'File for '+TAG.slice(1).replace(/-rc\.(\d+)$/, ' Alpha $1');
  const header = `| Task | ${heading} |\n`;
  const captions = ['Windows Setup', 'Portable ZIP', 'Windows x64 ZIP', 'Dashboard Viewer ZIP', 'SHA256SUMS.txt'];
  const table = header+names.map((file, i) =>
    '| [' + captions[i] + '](https://github.com/Kivian-hub/EDWall-3D/releases/download/' + TAG + '/' + file + ') |'
  ).join('\n');
  checkDownloads('README.md', table+'\n![Earlier screenshot](old.png)');
  assert.throws(() => checkDownloads('README.md', table.replace(heading,'File for 1.3 Alpha 6')), /outdated/);
  assert.throws(() => checkDownloads('README.md', header+names.join('\n')), /direct download/);
  assert.throws(() => checkDownloads('README.md', table.replace('/' + TAG + '/', '/old/')), /direct download/);
  assert.throws(() => checkDownloads('README.md', table.replace('SHA256SUMS.txt', 'other')), /SHA256SUMS/);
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
