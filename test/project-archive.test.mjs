import test from 'node:test';
import assert from 'node:assert/strict';
import { projectArchiveFilename, PROJECT_ARCHIVE_EXTENSION } from '../src/project-archive.js';
import { isOpfsProtocolAllowed } from '../src/project-store.js';

test('Portable project archive has one .tectum.zip extension and sanitizes project names', () => {
  assert.equal(PROJECT_ARCHIVE_EXTENSION, '.tectum.zip');
  assert.equal(projectArchiveFilename('Pump station'), 'Pump station.tectum.zip');
  assert.equal(projectArchiveFilename('a/b:c*?'), 'a_b_c__.tectum.zip');
  assert.equal(projectArchiveFilename('project.tectum.zip'), 'project.tectum.zip');
  assert.equal(projectArchiveFilename(''), 'project.tectum.zip');
});

test('OPFS accepts only http(s) locations; file:// stays zip/memory', () => {
  assert.equal(isOpfsProtocolAllowed({ protocol: 'http:' }), true);
  assert.equal(isOpfsProtocolAllowed({ protocol: 'https:' }), true);
  assert.equal(isOpfsProtocolAllowed({ protocol: 'file:' }), false);
  assert.equal(isOpfsProtocolAllowed(null), true);
});
