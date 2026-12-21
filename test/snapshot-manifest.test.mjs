import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshotId, buildSnapshotManifest, validateSnapshotManifest, snapshotManifestDigest, snapshotFilePath, snapshotViewerUrl, snapshotViewerLink, snapshotManifestFiles } from '../core/snapshot/manifest.mjs';

const file = (path, bytes) => ({ path, bytes });

test('snapshot contract builds a validated schema 1 manifest with stable revision and file hashes', () => {
  const manifest = buildSnapshotManifest({
    snapshotId: 'pump-a1b2c3', revision: 7, createdAt: '2026-12-17T12:00:00.000Z', source: 'Portable HTML',
    counts: { tags: 130, documents: 4, objects: 128 },
    files: [file('models/plant.nwd', new TextEncoder().encode('model')), file('data/project.sqlite', new TextEncoder().encode('db'))]
  });
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.snapshotId, 'pump-a1b2c3');
  assert.equal(manifest.revision, 7);
  assert.deepEqual(manifest.counts, { tags: 130, documents: 4, objects: 128 });
  assert.deepEqual(manifest.files.map(entry => entry.path), ['data/project.sqlite', 'models/plant.nwd']);
  assert.match(manifest.files[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(manifest.files[0].bytes, 2);
  assert.equal(snapshotManifestFiles(manifest), 2);
  assert.match(snapshotManifestDigest(manifest), /^[0-9a-f]{64}$/);
  assert.deepEqual(validateSnapshotManifest(JSON.parse(JSON.stringify(manifest))), manifest);
});

test('snapshot ids are readable, deterministic when a seed is supplied, and safe for URLs', () => {
  assert.equal(createSnapshotId('Pump station', 'a1b2c3'), 'pump-station-a1b2c3');
  assert.equal(createSnapshotId('Насосная станция', 'A1B2C3'), 'nasosnaya-stanciya-a1b2c3');
  assert.equal(createSnapshotId('***', 'a1b2c3'), 'project-a1b2c3');
  assert.equal(createSnapshotId('A'.repeat(200), 'a1b2c3').length <= 64, true);
  assert.throws(() => createSnapshotId('Pump', 'not-hex'), error => error.code === 'SNAPSHOT_INVALID_ID');
  assert.equal(snapshotFilePath('pump-a1b2c3', 7, 'snapshot.json'), 'snapshots/pump-a1b2c3/7/snapshot.json');
  assert.equal(snapshotViewerUrl('pump-a1b2c3', 7), '/r/pump-a1b2c3/7/viewer.html');
  assert.throws(() => snapshotViewerUrl('../bad', 7), error => error.code === 'SNAPSHOT_INVALID_ID');
  assert.throws(() => snapshotViewerUrl('pump', 0), error => error.code === 'SNAPSHOT_INVALID_REVISION');
  assert.equal(
    snapshotViewerLink('pump-a1b2c3', 7, { tag: 'EL201', side: 20, mode: 'context' }),
    '/r/pump-a1b2c3/7/viewer.html#tag=EL201&side=20&mode=context&view=iso&opacity=26'
  );
  assert.doesNotMatch(snapshotViewerLink('pump-a1b2c3', 7, { tag: 'EL201' }), /latest|token|access=/i);
  assert.throws(() => snapshotViewerLink('pump-a1b2c3', 7, { side: 15 }), error => error.code === 'SNAPSHOT_VIEWER_INVALID_STATE');
});

test('snapshot manifest rejects traversal, duplicates, invalid counts and malformed hashes', () => {
  const good = buildSnapshotManifest({ snapshotId: 'pump-a1b2c3', revision: 1, createdAt: '2026-12-17T12:00:00.000Z', source: 'Portable HTML', counts: { tags: 1, documents: 0, objects: 1 }, files: [file('models/a.ifc', new Uint8Array([1]))] });
  for (const badPath of ['../secret', '/absolute', 'models/../x', 'models\\x', 'models//x', '']) {
    assert.throws(() => buildSnapshotManifest({ ...good, files: [{ ...good.files[0], path: badPath }] }), error => error.code === 'SNAPSHOT_INVALID_FILE');
  }
  assert.throws(() => buildSnapshotManifest({ ...good, files: [file('models/a.ifc', new Uint8Array([1])), file('models/A.ifc', new Uint8Array([1]))] }), error => error.code === 'SNAPSHOT_DUPLICATE_FILE');
  assert.throws(() => validateSnapshotManifest({ ...good, counts: { tags: -1, documents: 0, objects: 1 } }), error => error.code === 'SNAPSHOT_INVALID_COUNT');
  assert.throws(() => validateSnapshotManifest({ ...good, files: [{ ...good.files[0], sha256: 'abc' }] }), error => error.code === 'SNAPSHOT_INVALID_FILE');
  assert.throws(() => validateSnapshotManifest({ ...good, revision: 1.5 }), error => error.code === 'SNAPSHOT_INVALID_REVISION');
});
