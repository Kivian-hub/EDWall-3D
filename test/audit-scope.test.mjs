import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { auditScope, modelRows } from '../src/audit-scope.js';
import { exportTagsWorkbookBytes, exportModelCsv } from '../core/excel/excel-export.mjs';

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

test('Use only model fields, including when a spreadsheet changed the same tag', async () => {
  const rows = [{code:'P-001',displayName:'Table',status:'Private',geometryIds:['a','b']},
    {code:'P-002',geometryIds:['c']},{code:'P-003',geometryIds:[]},{code:'P-004'}];
  const layers = [{elements:[{guid:'a',name:'Pump',tag:'P-001',storey:'Ground',ifcClass:'Pump'},
    {guid:'b',name:'Other'},{guid:'c',tag:'Not the tag'}]}];
  const result = await modelRows(rows,layers,new Map([['P-004',{view:{},nodeId:7}]]),
    async () => [{id:7,name:'P-004',cls:'Valve'}]);
  assert.deepEqual(result,[{code:'P-001',ifcName:'Pump',category:'Pump',ifcClass:'Pump',storey:'Ground',geometryIds:['a']},
    {code:'P-004',ifcName:'P-004',category:'Valve',nwdLinked:true}]);
  assert.deepEqual(await modelRows(rows,[],new Map()),[]);
  assert.deepEqual(await modelRows(rows,[...layers,...layers],new Map()),[]);
});

test('Project transfers bind every model row to its exact project in CSV and Excel', async () => {
  for (const [lang, heading] of [['en', 'Model project'], ['ru', 'Проект модели']]) {
    const rows = tags.slice(0, 2);
    const csv = exportModelCsv(rows, lang, 'Plant 02').trim().split('\r\n');
    assert.ok(csv[0].endsWith('"' + heading + '"'));
    assert.ok(csv.slice(1).every(line => line.endsWith('"Plant 02"')));
    const book = await JSZip.loadAsync(await exportTagsWorkbookBytes(rows, lang, 'Plant 02'));
    const xml = await book.file('xl/worksheets/sheet1.xml').async('string');
    assert.ok(xml.includes('>' + heading + '<'));
    assert.equal(xml.split('>Plant 02<').length, 3);
    assert.throws(() => exportModelCsv(rows, lang, ' '));
    assert.notEqual(exportModelCsv(rows, lang, '=A'), exportModelCsv(rows, lang, "'=A"));
    assert.ok(!exportModelCsv(rows, lang).includes(heading));
  }
});
