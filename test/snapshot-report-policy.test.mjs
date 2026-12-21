import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { buildSnapshotManifest } from '../core/snapshot/manifest.mjs';
import { buildSnapshotArchive, readSnapshotArchive } from '../core/snapshot/archive.mjs';
import { buildSnapshotReportBundle, snapshotReportPayload } from '../core/snapshot/report-bundle.mjs';
import { viewerRegistry } from '../core/snapshot/viewer-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SNAPSHOT_SINGLE_FILE_REPORT_LIMIT, singleFileReportFits } from '../core/snapshot/report-policy.mjs';

test('neither row order resolves duplicate exact codes, assemblies stay intact', () => {
  const assembly = { code: 'EL201', geometryIds: ['A', 'B'] };
  const single = { code: 'EL201', geometryIds: ['A'] };
  for (const rows of [[single, assembly], [assembly, single]]) {
    assert.throws(() => viewerRegistry(rows), { code: 'SNAPSHOT_DUPLICATE_TAG', tag: 'EL201' });
  }
  const tags = viewerRegistry([assembly, { code: 'el201' }, { code: 'EL0201' }]);
  assert.equal(tags.size, 3);
  assert.deepEqual(tags.get('EL201').geometryIds, ['A', 'B']);
});

test('single-file snapshot report limit is 24 MiB and measured as UTF-8 bytes', () => {
  assert.equal(SNAPSHOT_SINGLE_FILE_REPORT_LIMIT, 24 * 1024 * 1024);
  assert.equal(singleFileReportFits('a'.repeat(SNAPSHOT_SINGLE_FILE_REPORT_LIMIT)), true);
  assert.equal(singleFileReportFits('a'.repeat(SNAPSHOT_SINGLE_FILE_REPORT_LIMIT + 1)), false);
  assert.equal(singleFileReportFits('😀'.repeat(SNAPSHOT_SINGLE_FILE_REPORT_LIMIT / 4 + 1)), false);
  assert.throws(() => singleFileReportFits(null), TypeError);
});

test('private snapshot retains source files while reports contain only viewer data, anchors and paired models', async () => {
  const privatePaths = [
    'project.sqlite', 'attachments/private.pdf', 'registry/private.xlsx', 'document-blobs/a1',
    'models/private.txt', 'models/private.att', 'models/nested/private.ifc', 'models/private.nwf'
  ];
  const models = ['models/A #.ifc', 'models/P.nwd', 'models/Q.nwc', 'models/R.rvm', 'models/r.ATT'];
  const files = [...privatePaths, ...models].map(path => ({ path, bytes: new TextEncoder().encode(path) }));
  const manifest = buildSnapshotManifest({
    snapshotId: 'shop-01', revision: 4, source: 'Portable HTML', createdAt: '2026-12-21T12:00:00Z',
    counts: { tags: 1, documents: 1, objects: 2 }, files
  });
  const backup = await readSnapshotArchive(await buildSnapshotArchive(manifest, files));
  for (const file of files) assert.deepEqual(backup.files.get(file.path), file.bytes);
  const anchor = { id: 8, name: 'report.pdf', revision: 3, page: 4 };
  const input = {
    manifest, files, projectName: 'private project', language: 'en',
    tags: [{ code: ' V+1 ', displayName: 'Valve', geometryIds: ['1', '2'], category: 'private category', note: 'private note' }],
    documentsByTag: { ' V+1 ': [{ ...anchor, location: 'private location', excerpt: 'private text', note: 'private note' }] }
  };
  const single = snapshotReportPayload(input);
  assert.doesNotMatch(JSON.stringify(single), /private|project\.sqlite|document-blobs/);
  const zip = await JSZip.loadAsync(await buildSnapshotReportBundle(input, '<html>Viewer</html>'));
  const prefix = 'r/shop-01/4/';
  const report = JSON.parse(await zip.file(prefix + 'snapshot.json').async('string'));
  assert.deepEqual(report.files.map(file => file.path).sort(), [...models, 'viewer.html', 'viewer-data.json'].sort());
  assert.deepEqual(Object.keys(zip.files).sort(), [prefix + 'snapshot.json', ...report.files.map(file => prefix + file.path)].sort());
  for (const entry of report.files) {
    const bytes = await zip.file(prefix + entry.path).async('uint8array');
    assert.equal(bytes.byteLength, entry.bytes, entry.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, entry.path);
  }
  const hosted = JSON.parse(await zip.file(prefix + 'viewer-data.json').async('string'));
  assert.doesNotMatch(JSON.stringify(hosted), /private|project\.sqlite|document-blobs|base64/i);
  assert.deepEqual(hosted.manifest, single.manifest);
  assert.deepEqual(hosted.manifest.files.map(file => file.path).sort(), models.slice().sort());
  assert.deepEqual(hosted.tags, [{ code: ' V+1 ', name: 'Valve', geometryIds: ['1', '2'], documents: [anchor] }]);
  assert.deepEqual(hosted.tags, single.tags);
  assert.equal(hosted.models.find(model => model.format === 'rvm').attUrl, './models/r.ATT');
  assert.equal(hosted.models.find(model => model.format === 'ifc').url, './models/A%20%23.ifc');
  files.at(-1).bytes[0] ^= 1;
  await assert.rejects(buildSnapshotReportBundle(input, '<html>Viewer</html>'), { code: 'SNAPSHOT_ARCHIVE_CHECKSUM' });
});
