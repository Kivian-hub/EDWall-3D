import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew06-d31-reader', active: true },
  { id: 'editor1', role: 'editor', token: 'ew06-d31-editor', active: true },
  { id: 'approver1', role: 'approver', token: 'ew06-d31-approver', active: true },
];
async function call(portal, token, path, { method = 'GET', body, ifMatch } = {}) {
  const response = await fetch(portal.url + path, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(ifMatch ? { 'If-Match': ifMatch } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await response.json(); } catch {}
  return { status: response.status, json };
}

test('EW-06 D3-1: two named accounts, scoped project, versioned change/history, approval and revocation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew06-d31-'));
  const dbPath = join(dir, 'tags.sqlite'); const rolePolicyFile = join(dir, 'role-policy.json');
  const writePolicy = async actors => writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors }));
  await writePolicy(ROLES);
  const portal = await startPortal({ port: 0, dbPath, rolePolicyFile, jobRuntimeOptions: { pollMs: 30 } });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });
  assert.equal((await call(portal, null, '/api/tags')).status, 401);
  const primary = await call(portal, 'ew06-d31-reader', '/api/tags');
  assert.equal(primary.status, 200); assert.equal(primary.json.tags.length, 130);
  assert.deepEqual((await call(portal, 'ew06-d31-reader', '/api/collab/whoami')).json, { actor: { id: 'reader1', role: 'reader' } });
  assert.equal((await call(portal, 'ew06-d31-reader', '/api/projects', { method: 'POST', body: { name: 'forbidden' } })).status, 403);
  const created = await call(portal, 'ew06-d31-editor', '/api/projects', { method: 'POST', body: { name: 'EW-06 project B' } });
  assert.equal(created.status, 201); assert.match(created.json.path, /^\/projects\/[a-z0-9-]+$/); const p = created.json.path;
  assert.deepEqual((await call(portal, 'ew06-d31-reader', p + '/api/tags')).json.tags, []);
  const imported = await call(portal, 'ew06-d31-editor', p + '/api/excel-import', { method: 'POST', body: { name: 'EW06 project B tags', source: 'ew06-b.xlsx', sheet: 'Tags', tagColumn: 0, headerRow: 1, headers: ['Tag', 'Status'], rows: [['EW06-B01', 'Ready']] } });
  assert.equal(imported.status, 201);
  assert.equal((await call(portal, 'ew06-d31-reader', p + '/api/tags')).json.tags[0].code, 'EW06-B01');
  assert.equal((await call(portal, 'ew06-d31-reader', '/api/tags/EW06-B01')).status, 404, 'project B tag is not in primary project');
  assert.equal((await call(portal, 'ew06-d31-reader', '/api/tags/V3_NE_HI')).json.displayName !== 'EW06 B only', true);
  const t0 = await call(portal, 'ew06-d31-editor', '/api/tags/V3_NE_HI'); const v0 = t0.json.version; assert.match(v0, /^[0-9a-f]{64}$/);
  assert.equal((await call(portal, 'ew06-d31-reader', '/api/tags/V3_NE_HI', { method: 'PATCH', body: { displayName: 'reader denied' } })).status, 403);
  const changed = await call(portal, 'ew06-d31-editor', '/api/tags/V3_NE_HI', { method: 'PATCH', ifMatch: v0, body: { displayName: 'EW06 D3-1 changed value', links: [{ label: 'EW06 training link', url: '/docs/ew06-training' }] } });
  assert.equal(changed.status, 200); assert.equal(changed.json.displayName, 'EW06 D3-1 changed value'); assert.match(changed.json.version, /^[0-9a-f]{64}$/); assert.notEqual(changed.json.version, v0);
  assert.ok(changed.json.history.some(h => h.field === 'displayName' && h.newValue === 'EW06 D3-1 changed value'));
  assert.ok(changed.json.links.some(l => l.label === 'EW06 training link' && l.url === '/docs/ew06-training'));
  const stale = await call(portal, 'ew06-d31-editor', '/api/tags/V3_NE_HI', { method: 'PATCH', ifMatch: v0, body: { displayName: 'stale overwrite' } });
  assert.equal(stale.status, 409); assert.equal(stale.json.code, 'EDIT_CONFLICT'); assert.equal(stale.json.version, changed.json.version);
  const prop = await call(portal, 'ew06-d31-editor', '/api/collab/proposals', { method: 'POST', body: { title: 'EW06 D3-1 approval' } }); assert.equal(prop.status, 201);
  assert.equal((await call(portal, 'ew06-d31-editor', '/api/collab/proposals/' + prop.json.id + '/decision', { method: 'POST', body: { decision: 'approve' } })).status, 403);
  const approved = await call(portal, 'ew06-d31-approver', '/api/collab/proposals/' + prop.json.id + '/decision', { method: 'POST', body: { decision: 'approve', reason: 'EW06 D3-1' } });
  assert.equal(approved.status, 200); assert.equal(approved.json.decidedBy, 'approver1');
  assert.equal((await call(portal, 'ew06-d31-approver', '/api/collab/proposals/' + prop.json.id + '/decision', { method: 'POST', body: { decision: 'approve' } })).status, 409);
  const jobs = await call(portal, 'ew06-d31-editor', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity' } }); assert.equal(jobs.status, 201);
  const job = jobs.json;
  const until = Date.now() + 3000; let done; while (Date.now() < until) { const r = await call(portal, 'ew06-d31-editor', '/api/collab/jobs/' + job.id); if (r.json.state === 'succeeded') { done = r.json; break; } await new Promise(r => setTimeout(r, 30)); }
  assert.ok(done, 'durable job finishes'); assert.equal(done.result.integrity, 'ok');
  await writePolicy(ROLES.map(a => a.id === 'editor1' ? { ...a, active: false } : a));
  const rv = await call(portal, 'ew06-d31-editor', '/api/tags'); assert.equal(rv.status, 403); assert.equal(rv.json.code, 'ACTOR_REVOKED');
  const readerStill = await call(portal, 'ew06-d31-reader', '/api/tags'); assert.equal(readerStill.status, 200);
  await writePolicy(ROLES);
});
