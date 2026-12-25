import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { startPortal } from '../server/server.mjs';
import { restoreDesktop } from '../scripts/restore-project.mjs';
import { archiveGeneration } from '../server/project-backup.mjs';
import { contentSha256 } from '../src/nwd-content-hash.js';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew05-bak-reader', active: true },
  { id: 'editor1', role: 'editor', token: 'ew05-bak-editor', active: true },
  { id: 'approver1', role: 'approver', token: 'ew05-bak-approver1', active: true },
  { id: 'revoked1', role: 'editor', token: 'ew05-bak-revoked', active: false }
];
const auth = token => ({ Authorization: 'Bearer ' + token });
const getJson = async (portal, token, path) => { const r = await fetch(portal.url + path, { headers: auth(token) }); assert.equal(r.status, 200, path + ' status'); return r.json(); };
const readManifest = async (zip) => JSON.parse(await zip.file('backup-info.json').async('string'));

test('EW-05 RES-03: backup carries role-policy and generation id; restore keeps rights/data/decisions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-3d-backup-policy-'));
  const dbPath = join(dir, 'tags.sqlite');
  const rolePolicyFile = join(dir, 'role-policy.json');
  const policyText = JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: ROLES }, null, 2) + '\n';
  await writeFile(rolePolicyFile, policyText);
  let portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  let restored = null;
  t.after(async () => { try { await portal?.close(); } catch {} try { await restored?.close(); } catch {} await rm(dir, { recursive: true, force: true }); });

  const tagBeforeRes = await fetch(portal.url + '/api/tags/V3_NE_HI', { headers: auth('ew05-bak-editor') });
  assert.equal(tagBeforeRes.status, 200);
  const tagVersion = (await tagBeforeRes.json()).version;
  const editorPatch = await fetch(portal.url + '/api/tags/V3_NE_HI', { method: 'PATCH', headers: { ...auth('ew05-bak-editor'), 'If-Match': tagVersion, 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'RES-03 backup value' }) });
  assert.equal(editorPatch.status, 200);
  const proposalRes = await fetch(portal.url + '/api/collab/proposals', { method: 'POST', headers: { ...auth('ew05-bak-editor'), 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'RES-03 persisted proposal' }) });
  assert.equal(proposalRes.status, 201);
  const proposal = await proposalRes.json();
  const decisionRes = await fetch(portal.url + '/api/collab/proposals/' + proposal.id + '/decision', { method: 'POST', headers: { ...auth('ew05-bak-approver1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve', reason: 'restore proof' }) });
  assert.equal(decisionRes.status, 200);
  const beforeProposals = await getJson(portal, 'ew05-bak-reader', '/api/collab/proposals');
  assert.equal(beforeProposals.proposals.find(p => p.id === proposal.id).status, 'approved');

  const backupRes = await fetch(portal.url + '/api/backup.zip', { headers: auth('ew05-bak-reader') });
  assert.equal(backupRes.status, 200);
  const archive = new Uint8Array(await backupRes.arrayBuffer());
  const zip = await JSZip.loadAsync(archive);
  const manifest = await readManifest(zip);
  assert.equal(manifest.generation.algorithm, 'ew05-3d-sha256-files-v1');
  assert.match(manifest.generation.id, /^g1-[0-9a-f]{64}$/);
  assert.deepEqual(manifest.generation, await archiveGeneration(manifest.files));
  assert.equal(await zip.file('role-policy.json').async('string'), policyText);
  assert.equal(manifest.files.find(f => f.path === 'role-policy.json').sha256, await contentSha256(Buffer.from(policyText)));

  const target = join(dir, 'restored');
  await restoreDesktop(archive, target);
  assert.equal(await readFile(join(target, 'role-policy.json'), 'utf8'), policyText);
  await portal.close(); portal = null;
  restored = await startPortal({ port: 0, dbPath: join(target, 'tags.sqlite'), rolePolicyFile: join(target, 'role-policy.json') });

  const anon = await fetch(restored.url + '/api/tags');
  assert.equal(anon.status, 401);
  const tags = await getJson(restored, 'ew05-bak-reader', '/api/tags');
  assert.equal(tags.tags.length, 130);
  assert.equal(tags.tags.find(x => x.code === 'V3_NE_HI').displayName, 'RES-03 backup value');
  const readerPatch = await fetch(restored.url + '/api/tags/V3_NE_HI', { method: 'PATCH', headers: { ...auth('ew05-bak-reader'), 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'reader must fail after restore' }) });
  assert.equal(readerPatch.status, 403);
  assert.equal((await readerPatch.json()).code, 'ROLE_FORBIDDEN');
  const revoked = await fetch(restored.url + '/api/tags', { headers: auth('ew05-bak-revoked') });
  assert.equal(revoked.status, 403);
  assert.equal((await revoked.json()).code, 'ACTOR_REVOKED');
  const afterProposals = await getJson(restored, 'ew05-bak-reader', '/api/collab/proposals');
  assert.deepEqual(afterProposals, beforeProposals);
  const again = await fetch(restored.url + '/api/collab/proposals/' + proposal.id + '/decision', { method: 'POST', headers: { ...auth('ew05-bak-approver1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }) });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, 'PROPOSAL_ALREADY_DECIDED');

  const backup2 = await (await fetch(restored.url + '/api/backup.zip', { headers: auth('ew05-bak-reader') })).arrayBuffer();
  const manifest2 = await readManifest(await JSZip.loadAsync(backup2));
  assert.equal(manifest2.generation.id, manifest.generation.id, 'generation id survives backup → restore');
  assert.deepEqual(manifest2.files, manifest.files);
  console.log('RES03_EVIDENCE ' + JSON.stringify({ generationId: manifest.generation.id, algorithm: manifest.generation.algorithm, rolePolicyBytes: manifest.files.find(f => f.path === 'role-policy.json').size, rolePolicySha256: manifest.files.find(f => f.path === 'role-policy.json').sha256, tags: tags.tags.length, restoredProposalStatus: afterProposals.proposals.find(p => p.id === proposal.id).status, readerWriteStatus: readerPatch.status, revokedStatus: revoked.status, generationEqualAfterRestore: manifest2.generation.id === manifest.generation.id }));

  const badZip = await JSZip.loadAsync(archive);
  const badPolicy = Buffer.from(JSON.stringify({ schema: 'bad-schema', actors: [] }));
  badZip.file('role-policy.json', badPolicy);
  const badManifest = await readManifest(badZip);
  const badEntry = badManifest.files.find(f => f.path === 'role-policy.json');
  badEntry.size = badPolicy.length; badEntry.sha256 = await contentSha256(badPolicy);
  badManifest.generation = await archiveGeneration(badManifest.files);
  badZip.file('backup-info.json', JSON.stringify(badManifest));
  await assert.rejects(restoreDesktop(new Uint8Array(await badZip.generateAsync({ type: 'uint8array' })), join(dir, 'bad-restore')), /Invalid role-policy\.json/);

  const tamperedZip = await JSZip.loadAsync(archive);
  const tampered = await readManifest(tamperedZip);
  tampered.generation.id = 'g1-' + '0'.repeat(64);
  tamperedZip.file('backup-info.json', JSON.stringify(tampered));
  await assert.rejects(restoreDesktop(new Uint8Array(await tamperedZip.generateAsync({ type: 'uint8array' })), join(dir, 'tampered-restore')), /Incomplete project archive: generation id/);
});
