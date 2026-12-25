import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { startPortal } from '../server/server.mjs';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew05-inflight-reader', active: true },
  { id: 'editor1', role: 'editor', token: 'ew05-inflight-editor', active: true },
  { id: 'editor2', role: 'editor', token: 'ew05-inflight-editor2', active: true }
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('EW-05 COL in-flight revoke: revoked editor upload cannot commit; 403 ACTOR_REVOKED and retry after restore works', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-col-inflight-'));
  const dbPath = join(dir, 'tags.sqlite');
  const rolePolicyFile = join(dir, 'role-policy.json');
  const writePolicy = actors => writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors }));
  await writePolicy(ROLES);
  const portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  t.after(async () => { try { await portal.close(); } catch {} await rm(dir, { recursive: true, force: true }); });

  const tagRes = await fetch(portal.url + '/api/tags/V3_NE_HI', { headers: { Authorization: 'Bearer ew05-inflight-editor' } });
  assert.equal(tagRes.status, 200);
  const version = (await tagRes.json()).version;
  const before = await (await fetch(portal.url + '/api/tags/V3_NE_HI', { headers: { Authorization: 'Bearer ew05-inflight-reader' } })).json();
  const payload = Buffer.from(JSON.stringify({ displayName: 'must NOT commit after mid-upload revoke' }));
  const split = Math.floor(payload.length / 2);
  const path = '/api/tags/V3_NE_HI';
  const u = new URL(portal.url);
  const responsePromise = new Promise((resolve, reject) => {
    const req = http.request({ hostname: u.hostname, port: Number(u.port), path, method: 'PATCH', headers: { Authorization: 'Bearer ew05-inflight-editor', 'Content-Type': 'application/json', 'Content-Length': String(payload.length), 'If-Match': version } }, res => {
      let raw = ''; res.setEncoding('utf8'); res.on('data', chunk => raw += chunk); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on('error', reject);
    req.write(payload.subarray(0, split));
    void (async () => {
      await sleep(250);
      await writePolicy(ROLES.map(a => a.id === 'editor1' ? { ...a, active: false } : a));
      await sleep(150);
      req.end(payload.subarray(split));
    })().catch(reject);
  });
  const revoked = await responsePromise;
  assert.equal(revoked.status, 403);
  assert.equal(revoked.body.code, 'ACTOR_REVOKED');
  const after = await (await fetch(portal.url + '/api/tags/V3_NE_HI', { headers: { Authorization: 'Bearer ew05-inflight-reader' } })).json();
  assert.equal(after.displayName, before.displayName);
  assert.equal(after.version, version, 'revoked in-flight write must not change the tag version');

  await writePolicy(ROLES);
  const retry = await fetch(portal.url + '/api/tags/V3_NE_HI', { method: 'PATCH', headers: { Authorization: 'Bearer ew05-inflight-editor', 'Content-Type': 'application/json', 'If-Match': version }, body: JSON.stringify({ displayName: 'committed only after restore' }) });
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).displayName, 'committed only after restore');
});
