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
