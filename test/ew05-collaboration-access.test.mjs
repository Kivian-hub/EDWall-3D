import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew05-reader-1', active: true },
  { id: 'editor1', role: 'editor', token: 'ew05-editor-1', active: true },
  { id: 'approver1', role: 'approver', token: 'ew05-approver-1', active: true },
  { id: 'approver2', role: 'approver', token: 'ew05-approver-2', active: true }
];
const POLICY_FILE_NAME = 'role-policy.json';

async function call(portal, token, path, { method = 'GET', body, headers = {} } = {}) {
  return fetch(portal.url + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function body(response) { return response.json(); }

test('EW-05 training roles: identity gate, live revoke, persisted proposals and self-approval ban', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-3d-roles-'));
  const dbPath = join(dir, 'tags.sqlite');
  const rolePolicyFile = join(dir, POLICY_FILE_NAME);
  const savePolicy = async (actors) => writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors }, null, 2));
  await savePolicy(ROLES);
  let portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  t.after(async () => { try { await portal.close(); } catch {} await rm(dir, { recursive: true, force: true }); });

  const anonymous = await fetch(portal.url + '/api/tags');
  assert.equal(anonymous.status, 401);
  assert.equal((await body(anonymous)).code, 'ACTOR_AUTH_REQUIRED');
  assert.equal((await call(portal, 'not-a-token', '/api/tags')).status, 401);

  const seen = await call(portal, 'ew05-reader-1', '/api/tags');
  assert.equal(seen.status, 200);
  assert.equal((await body(seen)).tags.length, 130);

  const readerPatch = await call(portal, 'ew05-reader-1', '/api/tags/V3_NE_HI', { method: 'PATCH', body: { displayName: 'reader must not write' } });
  assert.equal(readerPatch.status, 403);
  assert.equal((await body(readerPatch)).code, 'ROLE_FORBIDDEN');

  const tagBefore = await call(portal, 'ew05-editor-1', '/api/tags/V3_NE_HI');
  assert.equal(tagBefore.status, 200);
  const tagVersion = (await body(tagBefore)).version;
  assert.match(tagVersion, /^[0-9a-f]{64}$/);
  const editorPatch = await call(portal, 'ew05-editor-1', '/api/tags/V3_NE_HI', { method: 'PATCH', headers: { 'If-Match': tagVersion }, body: { displayName: 'editor write allowed' } });
  assert.equal(editorPatch.status, 200);
  const patched = await body(editorPatch);
  assert.equal(patched.displayName, 'editor write allowed');
  assert.notEqual(patched.version, tagVersion);

  const who = await call(portal, 'ew05-reader-1', '/api/collab/whoami');
  assert.equal(who.status, 200);
  assert.deepEqual(await body(who), { actor: { id: 'reader1', role: 'reader' } });

  const edit = (path, options) => call(portal, 'ew05-editor-1', path, options);
  const prefs = '/api/settings';
  const version = (await body(await edit(prefs))).version;
  const write = {method:'PUT', body:{units:'metric'}};
  assert.equal((await edit(prefs, write)).status, 428);
  const headers = {'If-Match':version};
  assert.equal((await edit(prefs, {...write, headers})).status, 200);
  assert.equal((await edit(prefs, {...write, headers, body:{units:'changed'}})).status, 409);
  assert.equal((await body(await edit(prefs))).settings.units, 'metric');
  const proposals = '/api/collab/proposals';
  const before = (await body(await edit(proposals))).version;
  const submit = { method:'POST', headers:{'If-Match':before, 'Idempotency-Key':'editor-change'},
    body:{title:'Editor change awaiting another approver', detail:'training fixture'} };
  const editorProposalRes = await edit(proposals, submit);
  assert.equal(editorProposalRes.status, 201);
  const editorProposal = await body(editorProposalRes);
  assert.deepEqual(await body(await edit(proposals, submit)), editorProposal);
  assert.equal(editorProposal.createdBy, 'editor1');
  assert.equal(editorProposal.status, 'pending');
  assert.equal((await edit(proposals, {method:'POST', headers:{'If-Match':before}, body:{title:'Outdated'}})).status, 409);
  assert.equal((await body(await edit(proposals))).proposals.length, 1);
  assert.deepEqual((await body(await edit(prefs))).settings, {units:'metric'});

  const editorDecision = await call(portal, 'ew05-editor-1', '/api/collab/proposals/' + editorProposal.id + '/decision', { method: 'POST', body: { decision: 'approve' } });
  assert.equal(editorDecision.status, 403);
  assert.equal((await body(editorDecision)).code, 'ROLE_FORBIDDEN');

  const selfProposalRes = await call(portal, 'ew05-approver-1', '/api/collab/proposals', { method: 'POST', body: { title: 'Approver own proposal' } });
  assert.equal(selfProposalRes.status, 201);
  const selfProposal = await body(selfProposalRes);
  const selfDecision = await call(portal, 'ew05-approver-1', '/api/collab/proposals/' + selfProposal.id + '/decision', { method: 'POST', body: { decision: 'approve' } });
  assert.equal(selfDecision.status, 403);
  assert.equal((await body(selfDecision)).code, 'SELF_APPROVAL_FORBIDDEN');

  const approved = await call(portal, 'ew05-approver-2', '/api/collab/proposals/' + editorProposal.id + '/decision', { method: 'POST', body: { decision: 'approve', reason: 'independent reviewer OK' } });
  assert.equal(approved.status, 200);
  const approvedBody = await body(approved);
  assert.equal(approvedBody.status, 'approved');
  assert.equal(approvedBody.decidedBy, 'approver2');
  assert.equal(approvedBody.createdBy, 'editor1');

  const again = await call(portal, 'ew05-approver-2', '/api/collab/proposals/' + editorProposal.id + '/decision', { method: 'POST', body: { decision: 'approve' } });
  assert.equal(again.status, 409);
  assert.equal((await body(again)).code, 'PROPOSAL_ALREADY_DECIDED');

  const readerList = await call(portal, 'ew05-reader-1', '/api/collab/proposals');
  assert.equal(readerList.status, 200);
  const listBeforeRestart = (await body(readerList)).proposals;
  assert.equal(listBeforeRestart.length, 2);
  assert.equal(listBeforeRestart.find(p => p.id === editorProposal.id).status, 'approved');

  const revokedActors = ROLES.map(a => a.id === 'editor1' ? { ...a, active: false } : a);
  await savePolicy(revokedActors);
  const afterRevoke = await call(portal, 'ew05-editor-1', '/api/tags', { method: 'PATCH', body: { displayName: 'revoked writer must fail' } });
  assert.equal(afterRevoke.status, 403);
  assert.equal((await body(afterRevoke)).code, 'ACTOR_REVOKED');

  await portal.close();
  portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  const afterRestart = await call(portal, 'ew05-editor-1', '/api/tags');
  assert.equal(afterRestart.status, 403);
  assert.equal((await body(afterRestart)).code, 'ACTOR_REVOKED');
  const listAfterRestart = await call(portal, 'ew05-reader-1', '/api/collab/proposals');
  assert.equal(listAfterRestart.status, 200);
  const list = (await body(listAfterRestart)).proposals;
  assert.equal(list.length, 2);
  assert.equal(list.find(p => p.id === editorProposal.id).status, 'approved');
  assert.equal(list.find(p => p.id === editorProposal.id).decidedBy, 'approver2');
  assert.equal(list.find(p => p.id === selfProposal.id).status, 'pending');
});
