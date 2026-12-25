import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';

const ROLES = [
  { id: 'reader1', role: 'reader', token: 'ew05-job-reader', active: true },
  { id: 'editor1', role: 'editor', token: 'ew05-job-editor1', active: true },
  { id: 'editor2', role: 'editor', token: 'ew05-job-editor2', active: true },
  { id: 'approver1', role: 'approver', token: 'ew05-job-approver', active: true }
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function call(portal, token, path, { method = 'GET', body } = {}) {
  const res = await fetch(portal.url + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data, headers: res.headers };
}
async function waitJob(portal, token, id, predicate, timeout = 6000) {
  const until = Date.now() + timeout; let last;
  while (Date.now() < until) {
    const r = await call(portal, token, '/api/collab/jobs/' + id);
    if (r.status === 200) { last = r.data; if (predicate(last)) return last; }
    await sleep(20);
  }
  assert.fail('Timed out waiting for job ' + id + ': ' + JSON.stringify(last));
}
async function setup(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-col-jobs-'));
  const dbPath = join(dir, 'tags.sqlite');
  const rolePolicyFile = join(dir, 'role-policy.json');
  await writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: ROLES }));
  let portal = await startPortal({ port: 0, dbPath, rolePolicyFile, jobRuntimeOptions: options });
  t.after(async () => { try { await portal?.close(); } catch {} await rm(dir, { recursive: true, force: true }); });
  return { dir, dbPath, rolePolicyFile, get portal() { return portal; }, set portal(v) { portal = v; } };
}

test('EW-05 COL durable jobs: RBAC, idempotency, owner/approver visibility, revoked actor and real integrity job', async (t) => {
  const env = await setup(t, { pollMs: 15, leaseMs: 600 });
  const { portal } = env;
  const denied = await call(portal, 'ew05-job-reader', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity' } });
  assert.equal(denied.status, 403); assert.equal(denied.data.code, 'ROLE_FORBIDDEN');
  const create = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: {}, idempotencyKey: 'integrity-1' } });
  assert.equal(create.status, 201);
  assert.equal(create.data.state, 'queued'); assert.equal(create.data.requestedBy, 'editor1'); assert.equal(create.data.attempts, 0);
  const replay = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: {}, idempotencyKey: 'integrity-1' } });
  assert.equal(replay.status, 200); assert.equal(replay.data.id, create.data.id);
  const idemConflict = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: { delayMs: 1 }, idempotencyKey: 'integrity-1' } });
  assert.equal(idemConflict.status, 409); assert.equal(idemConflict.data.code, 'IDEMPOTENCY_CONFLICT');
  const other = await call(portal, 'ew05-job-editor2', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: { delayMs: 50 } } });
  assert.equal(other.status, 201); assert.notEqual(other.data.id, create.data.id);
  const done = await waitJob(portal, 'ew05-job-editor1', create.data.id, j => j.state === 'succeeded');
  assert.equal(done.attempts, 1); assert.deepEqual(done.result, { integrity: 'ok', tags: 130 });
  assert.equal(done.id, create.data.id); assert.ok(done.finishedAt);
  const list1 = await call(portal, 'ew05-job-editor1', '/api/collab/jobs');
  assert.equal(list1.status, 200); assert.deepEqual(list1.data.jobs.map(j => j.id), [create.data.id]);
  const listApprover = await call(portal, 'ew05-job-approver', '/api/collab/jobs');
  assert.equal(listApprover.status, 200); assert.ok(listApprover.data.jobs.some(j => j.id === other.data.id));
  assert.equal((await call(portal, 'ew05-job-editor2', '/api/collab/jobs/' + create.data.id)).status, 404);
  assert.equal((await call(portal, 'ew05-job-approver', '/api/collab/jobs/' + create.data.id)).status, 200);
  await writeFile(env.rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: ROLES.map(a => a.id === 'editor1' ? { ...a, active: false } : a) }));
  const revokedCreate = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity' } });
  assert.equal(revokedCreate.status, 403); assert.equal(revokedCreate.data.code, 'ACTOR_REVOKED');
  const revokedList = await call(portal, 'ew05-job-editor1', '/api/collab/jobs');
  assert.equal(revokedList.status, 403); assert.equal(revokedList.data.code, 'ACTOR_REVOKED');
  await waitJob(portal, 'ew05-job-editor2', other.data.id, j => j.state === 'succeeded');
});

test('EW-05 COL durable jobs: cancel running job aborts the handler promptly; finished job returns 409', async (t) => {
  const env = await setup(t, { pollMs: 15, leaseMs: 1000 });
  const create = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: { delayMs: 1500 } } });
  assert.equal(create.status, 201); const id = create.data.id;
  await waitJob(env.portal, 'ew05-job-editor1', id, j => j.state === 'running');
  const cancelStart = Date.now();
  const cancel = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs/' + id + '/cancel', { method: 'POST' });
  assert.equal(cancel.status, 200); assert.ok(cancel.data.cancelRequestedAt);
  const cancelled = await waitJob(env.portal, 'ew05-job-editor1', id, j => j.state === 'cancelled', 2000);
  assert.ok(Date.now() - cancelStart < 1000, 'cancel must abort the active handler, not wait for delayMs');
  assert.equal(cancelled.result, null); assert.ok(cancelled.finishedAt);
  const again = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs/' + id + '/cancel', { method: 'POST' });
  assert.equal(again.status, 409); assert.equal(again.data.code, 'JOB_ALREADY_FINISHED');
});

test('EW-05 COL durable jobs: bounded retries, automatic retry and manual retry from failed', async (t) => {
  let failingCalls = 0; let flakyCalls = 0;
  const handlers = {
    'test.fail': async () => { failingCalls++; throw new Error('intentional failure'); },
    'test.flaky': async () => { flakyCalls++; if (flakyCalls === 1) throw new Error('first attempt only'); return { ok: true, try: flakyCalls }; }
  };
  const env = await setup(t, { pollMs: 15, leaseMs: 500, defaultMaxAttempts: 2, handlers });
  const failCreate = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'test.fail' } });
  assert.equal(failCreate.status, 201);
  const failed = await waitJob(env.portal, 'ew05-job-editor1', failCreate.data.id, j => j.state === 'failed');
  assert.equal(failed.attempts, 2); assert.match(failed.error, /intentional failure/); assert.equal(failingCalls, 2);
  await sleep(150); assert.equal(failingCalls, 2, 'bounded retries stop after maxAttempts');
  const retry = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs/' + failed.id + '/retry', { method: 'POST' });
  assert.equal(retry.status, 200);
  const failedAgain = await waitJob(env.portal, 'ew05-job-editor1', failed.id, j => j.state === 'failed' && failingCalls >= 4);
  assert.equal(failedAgain.attempts, 2); assert.equal(failingCalls, 4);
  const flaky = await call(env.portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'test.flaky' } });
  assert.equal(flaky.status, 201);
  const fixed = await waitJob(env.portal, 'ew05-job-editor1', flaky.data.id, j => j.state === 'succeeded');
  assert.equal(fixed.attempts, 2); assert.deepEqual(fixed.result, { ok: true, try: 2 });
});

test('EW-05 COL durable jobs: queued job survives restart; running lease expires and another worker claims once after heartbeat', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew05-col-jobs-restart-'));
  const dbPath = join(dir, 'tags.sqlite'); const rolePolicyFile = join(dir, 'role-policy.json');
  await writeFile(rolePolicyFile, JSON.stringify({ schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: ROLES }));
  let portal = null;
  t.after(async () => { try { await portal?.close(); } catch {} await rm(dir, { recursive: true, force: true }); });
  const opts = { autoStart: false, pollMs: 15, leaseMs: 300, defaultMaxAttempts: 3 };
  const open = async autoStart => { portal = await startPortal({ port: 0, dbPath, rolePolicyFile, jobRuntimeOptions: { ...opts, autoStart } }); };
  await open(false);
  const queued = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: { delayMs: 20 } } });
  assert.equal(queued.status, 201); assert.equal(queued.data.state, 'queued');
  await portal.close(); portal = null;
  await open(true);
  const resumed = await waitJob(portal, 'ew05-job-editor1', queued.data.id, j => j.state === 'succeeded');
  assert.equal(resumed.attempts, 1); assert.equal(resumed.result.integrity, 'ok');
  await portal.close(); portal = null;
  await open(false);
  const second = await call(portal, 'ew05-job-editor1', '/api/collab/jobs', { method: 'POST', body: { kind: 'project.integrity', payload: { delayMs: 10 } } });
  assert.equal(second.status, 201);
  const claimed = portal.jobs.claimNext({ workerId: 'crashed-worker' });
  assert.ok(claimed); assert.equal(claimed.id, second.data.id); assert.equal(claimed.state, 'running'); assert.equal(claimed.attempts, 1); assert.equal(claimed.leaseOwner, 'crashed-worker');
  assert.equal(portal.jobs.claimNext({ workerId: 'second-worker' }), null, 'two workers cannot claim the same lease');
  assert.equal(portal.jobs.heartbeat(claimed.id, 'wrong-worker'), false);
  assert.equal(portal.jobs.heartbeat(claimed.id, 'crashed-worker'), true);
  const heartbeated = portal.jobs.getJob(claimed.id); assert.ok(heartbeated.leaseUntil >= claimed.leaseUntil);
  await portal.close(); portal = null;
  await sleep(430);
  await open(true);
  const recovered = await waitJob(portal, 'ew05-job-editor1', second.data.id, j => j.state === 'succeeded');
  assert.equal(recovered.attempts, 2, 'expired lease is recovered by a new worker');
  assert.equal(recovered.result.integrity, 'ok');
});
