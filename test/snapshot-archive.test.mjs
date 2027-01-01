import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { buildSnapshotManifest, serializeSnapshotManifest } from '../core/snapshot/manifest.mjs';
import { buildSnapshotArchive, readSnapshotArchive } from '../core/snapshot/archive.mjs';

const bytes = text => new TextEncoder().encode(text);
function fixture() {
  const files = [{ path: 'data/project.sqlite', bytes: bytes('db') }, { path: 'models/plant.nwd', bytes: bytes('model') }];
  const manifest = buildSnapshotManifest({ snapshotId:'pump-a1b2c3', revision:7, createdAt:'2026-12-17T12:00:00.000Z', source:'Portable HTML', counts:{tags:1,documents:0,objects:1}, files });
  return { manifest, files };
}

test('snapshot archive contains the canonical manifest and verifies every stored byte', async () => {
  const { manifest, files } = fixture();
  const archive = await buildSnapshotArchive(manifest, files);
  const zip = await JSZip.loadAsync(archive);
  assert.ok(zip.file('snapshot.json'));
  assert.equal(await zip.file('snapshot.json').async('string'), serializeSnapshotManifest(manifest));
  const read = await readSnapshotArchive(archive);
  assert.deepEqual(read.manifest, manifest);
  assert.equal(new TextDecoder().decode(read.files.get('models/plant.nwd')), 'model');
});

test('snapshot archive rejects tampered bytes, missing files and a manifest that disagrees with its contents', async () => {
  const { manifest, files } = fixture();
  const archive = await buildSnapshotArchive(manifest, files);
  const zip = await JSZip.loadAsync(archive);
  zip.file('models/plant.nwd', bytes('MODEL'));
  const tampered = await zip.generateAsync({ type:'uint8array' });
  await assert.rejects(readSnapshotArchive(tampered), error => error.code === 'SNAPSHOT_ARCHIVE_CHECKSUM');
  const missingZip = await JSZip.loadAsync(archive); missingZip.remove('models/plant.nwd');
  await assert.rejects(readSnapshotArchive(await missingZip.generateAsync({ type:'uint8array' })), error => error.code === 'SNAPSHOT_ARCHIVE_MISSING');
  await assert.rejects(buildSnapshotArchive(manifest, [files[0]]), error => error.code === 'SNAPSHOT_ARCHIVE_MISSING');
});

test('snapshot reader enforces member size while reading a compressed project', async () => {
  const {manifest, files} = fixture();
  const zip = await JSZip.loadAsync(await buildSnapshotArchive(manifest, files));
  const options = {type:'uint8array', compression:'DEFLATE'};
  const read = await readSnapshotArchive(await zip.generateAsync(options));
  assert.deepEqual(read.manifest, manifest);
  zip.file(files[0].path, bytes('longer database'));
  await assert.rejects(readSnapshotArchive(await zip.generateAsync(options)),
    error => error.code === 'SNAPSHOT_ARCHIVE_CHECKSUM');
});
