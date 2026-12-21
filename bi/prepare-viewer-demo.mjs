import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isReportModelPath } from '../core/snapshot/report-policy.mjs';
import { snapshotManifestDigest, snapshotViewerLink, validateSnapshotManifest } from '../core/snapshot/manifest.mjs';

const [source, workspace, output, first = 'EL201', second = 'EL202'] = process.argv.slice(2);
assert(source && workspace && output,
  'Usage: node bi/prepare-viewer-demo.mjs <snapshot-series-dir> <workspace> <output> [tag1 tag2]');
for (const tag of [first, second]) assert(/^[\p{L}\p{N}][\p{L}\p{N}_. -]*$/u.test(tag), 'Invalid demo CSV tag');
async function readRegularFile(path) {
  assert((await lstat(path)).isFile(), 'Expected a regular file: ' + path);
  return readFile(path);
}
let seriesId;
const origin = 'http://127.0.0.1:18804';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const rows = [['Tag', 'Revision', 'Viewer URL']];
const revisions = [];
for (const [revision, tag] of [[1, first], [2, second]]) {
  const from = join(source, String(revision));
  assert((await lstat(from)).isDirectory(), 'Revision must be a local directory');
  const manifest = validateSnapshotManifest(JSON.parse(await readRegularFile(join(from, 'snapshot.json'))));
  assert.equal(manifest.revision, revision);
  seriesId ??= manifest.snapshotId;
  assert.equal(manifest.snapshotId, seriesId);
  const viewerFiles = ['viewer.html', 'viewer-data.json'];
  for (const name of viewerFiles) assert(manifest.files.some(f => f.path === name), 'Missing checksum for ' + name);
  if (manifest.files.some(f => isReportModelPath(f.path))) {
    assert((await lstat(join(from, 'models'))).isDirectory(), 'Expected local models directory');
  }
  const inbox = join(workspace, 'inboxes', 'r' + revision);
  if (revision === 1) {
    await mkdir(workspace, { recursive: true });
    await mkdir(join(workspace, 'inboxes'));
  }
  for (const file of manifest.files) {
    assert(viewerFiles.includes(file.path) || isReportModelPath(file.path), 'Unexpected report asset: ' + file.path);
    const bytes = await readRegularFile(join(from, file.path));
    assert.equal(bytes.length, file.bytes, file.path);
    assert.equal(digest(bytes), file.sha256, file.path);
    if (file.path === 'viewer-data.json') {
      const data = JSON.parse(bytes);
      assert.equal(data.manifest.snapshotId, seriesId);
      assert.equal(data.manifest.revision, revision);
      assert(data.tags.some(row => row.code === tag), 'Missing exact tag ' + tag);
    }
    const target = join(inbox, 'files', file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await writeFile(join(inbox, 'inputs.json'), JSON.stringify(manifest, null, 2) + '\n');
  const url = origin + snapshotViewerLink(manifest.snapshotId, revision, { tag, side: 20, mode: 'context' });
  rows.push([tag, revision, url]);
  revisions.push({ tag, revision, url, sha256: snapshotManifestDigest(manifest) });
}
const badInbox = join(workspace, 'inboxes', 'corrupt-r1');
const r1 = join(workspace, 'inboxes', 'r1');
for (const file of JSON.parse(await readFile(join(r1, 'inputs.json'), 'utf8')).files) {
  const bytes = await readFile(join(r1, 'files', file.path));
  if (file.path === 'viewer-data.json') {
    assert(bytes.length > 0);
    bytes[0] ^= 1;
  }
  const target = join(badInbox, 'files', file.path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
await writeFile(join(badInbox, 'inputs.json'), await readFile(join(r1, 'inputs.json')));
const csv = rows.map(row => row.join(',')).join('\n') + '\n';
const datasource = { type: 'grafana-testdata-datasource', uid: 'tectum-offline' };
const dashboard = {
  title: 'EDWall-3D snapshot links',
  uid: 'tectum-snapshot-viewer',
  schemaVersion: 39,
  panels: [{
    id: 1, title: 'Equipment by revision', type: 'table', datasource,
    gridPos: { x: 0, y: 0, w: 24, h: 8 },
    targets: [{ refId: 'A', scenarioId: 'csv_content', csvContent: csv, datasource }],
    fieldConfig: {
      defaults: {},
      overrides: [{
        matcher: { id: 'byName', options: 'Tag' },
        properties: [{ id: 'links', value: [{ title: 'Open scene', url: '${__data.fields["Viewer URL"]}', targetBlank: true }] }]
      }]
    }
  }]
};
await mkdir(output, { recursive: true });
await writeFile(join(output, 'viewer-rows.csv'), csv);
await writeFile(join(output, 'grafana-dashboard.json'), JSON.stringify(dashboard, null, 2) + '\n');
await writeFile(join(output, 'viewer-revisions.json'), JSON.stringify(revisions, null, 2) + '\n');
