import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { snapshotManifestDigest, snapshotViewerLink, validateSnapshotManifest } from '../core/snapshot/manifest.mjs';

const [source, provenance, workspace, output] = process.argv.slice(2);
assert(source && provenance && workspace && output,
  'Usage: node bi/prepare-viewer-demo.mjs <snapshot-series-dir> <td03-metadata> <workspace> <output>');
const metadata = JSON.parse(await readFile(provenance, 'utf8'));
const origin = 'http://127.0.0.1:18804';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const rows = [['Tag', 'Revision', 'Viewer URL']];
const revisions = [];
for (const [revision, tag] of [[1, 'EL201'], [2, 'EL202']]) {
  const from = join(source, String(revision));
  const receipt = metadata.snapshots['r' + revision];
  const manifestBytes = await readFile(join(from, 'snapshot.json'));
  assert.equal(digest(manifestBytes), receipt.extracted.find(file => file.path === 'snapshot.json').sha256);
  const manifest = validateSnapshotManifest(JSON.parse(manifestBytes));
  assert.equal(manifest.revision, revision);
  assert.equal(manifest.snapshotId, receipt.snapshotId);
  const viewerFiles = ['viewer.html', 'viewer-data.json'].map(path => {
    const entry = receipt.extracted.find(file => file.path === path);
    assert(entry, 'Missing TD-03 provenance for ' + path);
    return entry;
  });
  manifest.files.push(...viewerFiles);
  const inbox = join(workspace, 'inboxes', 'r' + revision);
  for (const file of manifest.files) {
    const bytes = await readFile(join(from, file.path));
    assert.equal(bytes.length, file.bytes, file.path);
    assert.equal(digest(bytes), file.sha256, file.path);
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
  title: 'Tectum 3D snapshot links',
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
