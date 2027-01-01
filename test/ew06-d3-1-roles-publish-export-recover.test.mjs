import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { startPortal } from '../server/server.mjs';
import { restoreDesktop } from '../scripts/restore-project.mjs';

const TOKENS = { reader1: 'ew06-re-reader', editor1: 'ew06-re-editor', approver1: 'ew06-re-approver' };
async function login(portal, actorId) {
  const r = await fetch(portal.url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actorId, token: TOKENS[actorId] }) });
  assert.equal(r.status, 200, 'login ' + actorId); const cookie = (r.headers.get('set-cookie') || '').split(';')[0]; assert.match(cookie, /^tectum_actor_session=/); return cookie;
}
async function call(portal, cookie, path, { method = 'GET', body } = {}) {
  const r = await fetch(portal.url + path, { method, headers: { Origin: portal.url, Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; let bytes = null; const type = r.headers.get('content-type') || ''; if (type.includes('json')) { try { json = await r.json(); } catch {} } else bytes = new Uint8Array(await r.arrayBuffer()); return { status: r.status, json, bytes, headers: r.headers };
}

test('EW-06 D3-1 role-specific publish/export/recover with named sessions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew06-d31-roles-')); const dbPath = join(dir, 'tags.sqlite'); const rolePolicyFile = join(dir, 'role-policy.json');
  const policy = { schema: 'ew06-3d-role-policy-2', trainingOnly: true, actors: Object.entries(TOKENS).map(([id, token]) => ({ id, token, role: id === 'reader1' ? 'reader' : id === 'editor1' ? 'editor' : 'approver', active: true, projects: ['primary'] })) };
  await writeFile(rolePolicyFile, JSON.stringify(policy));
  let portal = await startPortal({ port: 0, dbPath, rolePolicyFile, biDirectory: join(dir, 'bi'), publicUrl: 'http://127.0.0.1:8775' });
  let restored = null;
  t.after(async () => { try { await restored?.close(); } catch {} try { await portal?.close(); } catch {} await rm(dir, { recursive: true, force: true }); });
  const reader = await login(portal, 'reader1'); const editor = await login(portal, 'editor1'); const approver = await login(portal, 'approver1');
  const imported = await call(portal, editor, '/api/excel-import', { method: 'POST', body: { kind: 'table-source', name: 'EW06 role source', source: 'ew06-roles.xlsx', sheet: 'Tags', tagColumn: 0, headerRow: 1, headers: ['Tag', 'Zone'], rows: [['EW06-R1', 'North'], ['EW06-R2', 'South'], ['EW06-R3', 'North']] } });
  assert.equal(imported.status, 201, JSON.stringify(imported.json)); assert.ok(imported.json.tableId, 'import returns tableId');
  const recipe = { leftTableId: imported.json.tableId, grain: 'row', fields: [], filters: [], groupBy: 'L:B', metric: { op: 'count' } };
  const readerDataset = await call(portal, reader, '/api/datasets', { method: 'POST', body: { name: 'reader cannot create', mode: 'snapshot', recipe } }); assert.equal(readerDataset.status, 403); assert.equal(readerDataset.json.code, 'ROLE_FORBIDDEN');
  const created = await call(portal, editor, '/api/datasets', { method: 'POST', body: { name: 'EW06 role dataset', mode: 'snapshot', recipe } }); assert.equal(created.status, 201, JSON.stringify(created.json)); const dataset = created.json; assert.ok(dataset.id); assert.ok(dataset.revision);
  const pubPath = '/api/datasets/' + dataset.id + '/publication?revision=' + dataset.revision;
  const readerPublish = await call(portal, reader, pubPath, { method: 'POST' }); assert.equal(readerPublish.status, 403); assert.equal(readerPublish.json.code, 'ROLE_FORBIDDEN');
  const editorPublish = await call(portal, editor, pubPath, { method: 'POST' }); assert.equal(editorPublish.status, 403); assert.equal(editorPublish.json.code, 'ROLE_FORBIDDEN');
  const published = await call(portal, approver, pubPath, { method: 'POST' }); assert.equal(published.status, 200, JSON.stringify(published.json)); assert.equal(published.json.revision, dataset.revision);
  const status = await call(portal, reader, '/api/datasets/' + dataset.id + '/publication'); assert.equal(status.status, 200); assert.equal(status.json.revision, dataset.revision);
  const readerExport = await call(portal, reader, '/api/export/tags.xlsx', { method: 'POST', body: { codes: ['V3_NE_HI'] } }); assert.equal(readerExport.status, 403); assert.equal(readerExport.json.code, 'ROLE_FORBIDDEN');
  const editorExport = await call(portal, editor, '/api/export/tags.xlsx', { method: 'POST', body: { codes: ['V3_NE_HI', 'EL201'] } }); assert.equal(editorExport.status, 200); assert.equal(Buffer.from(editorExport.bytes.subarray(0, 2)).toString(), 'PK');
  const approverExport = await call(portal, approver, '/api/export/audit.xlsx', { method: 'POST', body: { differences: [{ code: 'V3_NW_LO', status: 'EW06 role', before: ['A'], after: ['B'] }] } }); assert.equal(approverExport.status, 200); assert.equal(Buffer.from(approverExport.bytes.subarray(0, 2)).toString(), 'PK');
  const mart = await call(portal, reader, '/api/datasets/' + dataset.id + '/mart.sqlite?revision=' + dataset.revision); assert.equal(mart.status, 200); assert.ok(mart.bytes.length > 4096); assert.equal(Buffer.from(mart.bytes.subarray(0, 6)).toString(), 'SQLite');
  for (const session of [reader,editor]) {
    const denied=await call(portal,session,'/api/backup.zip');
    assert.equal(denied.status,403);
    assert.equal(denied.json.code,'ROLE_FORBIDDEN');
  }
  const backup = await call(portal, approver, '/api/backup.zip');
  assert.equal(backup.status, 200);
  const archive = backup.bytes;
  const zip = await JSZip.loadAsync(archive);
  assert.equal(zip.file('role-policy.json'),null);
  assert.ok(policy.actors.every(actor => !Buffer.from(archive).includes(Buffer.from(actor.token))));
  const target = join(dir, 'restored'); await restoreDesktop(archive, target);
  assert.ok(!(await readdir(target)).includes('role-policy.json')); await portal.close(); portal = null;
  restored = await startPortal({ port: 0, dbPath: join(target, 'tags.sqlite'), rolePolicyFile, biDirectory: join(dir, 'bi-restored'), publicUrl: 'http://127.0.0.1:8775' });
  assert.equal((await call(restored, reader, '/api/tags')).status, 401, 'pre-restore ephemeral session invalid');
  const rr = await login(restored, 'reader1'); const re = await login(restored, 'editor1'); const ra = await login(restored, 'approver1');
  assert.equal((await call(restored, rr, '/api/tags')).status, 200);
  const restoredReaderExport = await call(restored, rr, '/api/export/tags.xlsx', { method: 'POST', body: { codes: ['V3_NE_HI'] } }); assert.equal(restoredReaderExport.status, 403); assert.equal(restoredReaderExport.json.code, 'ROLE_FORBIDDEN');
  const restoredEditorExport = await call(restored, re, '/api/export/tags.xlsx', { method: 'POST', body: { codes: ['V3_NE_HI'] } }); assert.equal(restoredEditorExport.status, 200); assert.equal(Buffer.from(restoredEditorExport.bytes.subarray(0, 2)).toString(), 'PK');
  const restoredEditorPublish = await call(restored, re, pubPath, { method: 'POST' }); assert.equal(restoredEditorPublish.status, 403); assert.equal(restoredEditorPublish.json.code, 'ROLE_FORBIDDEN');
  const restoredApproverPublish = await call(restored, ra, pubPath, { method: 'POST' }); assert.equal(restoredApproverPublish.status, 200, JSON.stringify(restoredApproverPublish.json)); assert.equal(restoredApproverPublish.json.revision, dataset.revision);
});
