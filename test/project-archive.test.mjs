import test from 'node:test';
import assert from 'node:assert/strict';
import { projectArchiveFilename, PROJECT_ARCHIVE_EXTENSION } from '../src/project-archive.js';
import { createProjectStore, isOpfsProtocolAllowed } from '../src/project-store.js';

test('Portable project archive has one .edwall.zip extension and sanitizes project names', () => {
  assert.equal(PROJECT_ARCHIVE_EXTENSION, '.edwall.zip');
  assert.equal(projectArchiveFilename('Pump station'), 'Pump station.edwall.zip');
  assert.equal(projectArchiveFilename('a/b:c*?'), 'a_b_c__.edwall.zip');
  assert.equal(projectArchiveFilename('project.edwall.zip'), 'project.edwall.zip');
  assert.equal(projectArchiveFilename('Legacy.TECTUM.zip'), 'Legacy.edwall.zip');
  assert.equal(projectArchiveFilename(''), 'project.edwall.zip');
});

test('OPFS accepts only http(s) locations; file:// stays zip/memory', () => {
  assert.equal(isOpfsProtocolAllowed({ protocol: 'http:' }), true);
  assert.equal(isOpfsProtocolAllowed({ protocol: 'https:' }), true);
  assert.equal(isOpfsProtocolAllowed({ protocol: 'file:' }), false);
  assert.equal(isOpfsProtocolAllowed(null), true);
});

test('OPFS resumes existing Kladis storage and never hides an existing Tectum database', async t => {
  const files = new Map([['kladis-3d-project', new Uint8Array([1, 2, 3])]]);
  const created = [];
  const missing = () => { throw Object.assign(new Error('missing'), { name: 'NotFoundError' }); };
  const root = {
    async getDirectoryHandle(name, { create }) {
      if (create) created.push(name);
      const bytes = files.get(name);
      if (!bytes && !create) missing();
      return {
        name, async getFileHandle(key) {
          if (key !== 'project.sqlite' || !bytes) missing();
          return { getFile: async () => new Blob([bytes]) };
        }
      };
    }
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous);
    else delete globalThis.navigator;
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { storage: { getDirectory: async () => root } } });
  const store = createProjectStore();
  assert.equal((await store.getOpfsProjectInfo())?.databaseSizeBytes, 3);
  assert.deepEqual((await store.openOpfs()).dbBytes, files.get('kladis-3d-project'));
  assert.deepEqual(created, []);
  files.set('tectum-3d-project', new Uint8Array([9, 8]));
  assert.deepEqual((await store.openOpfs()).dbBytes, files.get('tectum-3d-project'));
  assert.deepEqual(created, []);
  files.clear();
  await store.openOpfs();
  assert.deepEqual(created, ['tectum-3d-project']);
});
