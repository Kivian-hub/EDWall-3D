import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { auditScope } from '../src/audit-scope.js';
import { exportTagsWorkbookBytes } from '../core/excel/excel-export.mjs';

const tags = ['P-001', 'P-002', 'p-001', ' P-001', 'P-1'].map(code => ({ code }));
const folder = data => ({
  queryPermission: async () => 'granted',
  async getFileHandle(name) {
    assert.equal(name, 'audit-access.json');
    return { getFile: async () => new Blob([data]) };
  }
});
const policy = allow => JSON.stringify({ schema: 'edwall.3d.audit-access.v1', allow });

test('Only exact permitted rows reach the outbound workbook, including when the selection is empty', async () => {
  const result = await auditScope(tags, folder(policy(['P-001'])));
  assert.equal(result.policy, true);
  assert.deepEqual(result.rows, [tags[0]]);
  const workbook = await JSZip.loadAsync(await exportTagsWorkbookBytes(result.rows, 'en'));
  const sheet = await workbook.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(sheet, />P-001</);
  for (const denied of tags.slice(1)) assert.ok(!sheet.includes('>' + denied.code + '<'));
  assert.deepEqual((await auditScope(tags, folder(policy([])))).rows, []);
});

test('Missing policy is distinct from revoked access, damaged files and unknown schemas', async () => {
  const missing = { async getFileHandle() { throw new DOMException('Absent', 'NotFoundError'); } };
  for (const source of [null, missing]) assert.deepEqual(await auditScope(tags, source), { rows: tags, policy: false });
  for (const data of ['', 'bad', 'null', '{"allow":[]}', policy(['P-001', 'P-001']), policy([' ']),
    policy([false]), policy('all'), '{"schema":"edwall.3d.audit-access.v1","allow":[],"deny":[]}']) {
    await assert.rejects(auditScope(tags, folder(data)));
  }
  for (const permission of ['denied', 'prompt']) {
    await assert.rejects(auditScope(tags, { ...missing, queryPermission: async () => permission }));
  }
  await assert.rejects(auditScope(tags, { getFileHandle() { throw new DOMException('Denied', 'NotAllowedError'); } }));
  // If the file vanishes after acquiring its handle, the policy read must fail.
  await assert.rejects(auditScope(tags, { getFileHandle: () => ({ getFile: missing.getFileHandle }) }));
});
