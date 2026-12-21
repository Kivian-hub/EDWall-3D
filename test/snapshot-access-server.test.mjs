import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { startPortal } from '../server/server.mjs';

const snapshotId = 'pump-a1b2c3';
const otherSnapshot = 'other-b2c3d4';

async function writeSnapshot(root, id, revision) {
  const dir = join(root, 'snapshots', id, String(revision));
  await mkdir(join(dir, 'models'), { recursive: true });
  await writeFile(join(dir, 'viewer.html'), '<!doctype html><html><head><title>Viewer</title></head><body>viewer r' + revision + '</body></html>');
  await writeFile(join(dir, 'snapshot.json'), JSON.stringify({ snapshotId: id, revision }));
  await writeFile(join(dir, 'viewer-data.json'), JSON.stringify({ revision }));
  await writeFile(join(dir, 'models', 'plant.ifc'), 'ISO-10303-21; r' + revision);
  await writeFile(join(dir, 'project.sqlite'), 'not routed');
  await writeFile(join(dir, 'models', 'notes.txt'), 'not routed');
}

function policy(ownerGrants, extra = {}) {
  return {
    version: 1,
    localOwner: 'deny',
    projects: { 'pump-station': [snapshotId], 'other-project': [otherSnapshot] },
    users: {
      'owner@example.invalid': { grants: ownerGrants },
      'guest@example.invalid': { grants: [] },
      'expired@example.invalid': {
        grants: [{ project: 'pump-station', snapshotId, revisions: [1], expiresAt: '2020-01-01T00:00:00.000Z' }]
      },
      'local-owner': {
        grants: [{ project: 'pump-station', snapshotId, revisions: [1], expiresAt: null }]
      }
    },
    ...extra
  };
}

async function startFakeMetabase() {
  const server = createServer((request, response) => {
    if (request.url !== '/api/user/current') { response.writeHead(404).end(); return; }
    const session = request.headers['x-metabase-session'];
    const users = {
      'owner-session': 'owner@example.invalid',
      'guest-session': 'guest@example.invalid',
      'expired-session': 'expired@example.invalid'
    };
    if (!users[session]) {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'unauthenticated' }));
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ email: users[session] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); }) };
}

const ownerGrant = { project: 'pump-station', snapshotId, revisions: [1], expiresAt: '2099-01-01T00:00:00.000Z' };

test('hosted snapshot guard enforces Metabase user, project, revision, expiry, revocation and restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'snapshot-access-'));
  const policyPath = join(dir, 'snapshot-access.json');
  const metabase = await startFakeMetabase();
  let portal;
  let restarted;
  t.after(async () => {
    if (restarted) await restarted.close();
    if (portal) await portal.close();
    await metabase.close();
    await rm(dir, { recursive: true, force: true });
  });
  await writeSnapshot(dir, snapshotId, 1);
  await writeSnapshot(dir, snapshotId, 2);
  await writeSnapshot(dir, otherSnapshot, 1);
  await writeSnapshot(dir, 'unlisted-c3d4e5', 1);
  await writeFile(policyPath, JSON.stringify(policy([ownerGrant])));
  portal = await startPortal({
    port: 0,
    dbPath: join(dir, 'tags.sqlite'),
    snapshotAccessFile: policyPath,
    snapshotMetabaseUrl: metabase.url,
    snapshotAuthCacheSec: 0,
    snapshotParentOrigins: 'http://127.0.0.1:3000'
  });
  const base = portal.url + '/r/' + snapshotId;
  const asOwner = { Cookie: 'metabase.SESSION=owner-session' };
  const asGuest = { Cookie: 'metabase.SESSION=guest-session' };
  const asExpired = { Cookie: 'metabase.SESSION=expired-session' };

  // No session: loopback is denied when localOwner is deny.
  for (const path of ['/1/viewer.html', '/1/snapshot.json', '/1/viewer-data.json', '/1/models/plant.ifc']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).code, 'SNAPSHOT_ACCESS_AUTH_REQUIRED');
  }

  // Owner session: exact granted project/snapshot/revision serves every resource.
  for (const [path, expected] of [
    ['/1/viewer.html', 'viewer r1'],
    ['/1/snapshot.json', '"revision":1'],
    ['/1/viewer-data.json', '"revision":1'],
    ['/1/models/plant.ifc', 'ISO-10303-21; r1']
  ]) {
    const response = await fetch(base + path, { headers: asOwner });
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path);
    const head = await fetch(base + path, { method: 'HEAD', headers: asOwner });
    assert.equal(head.status, 200, path);
    assert.equal(head.headers.get('cache-control'), 'private, no-store', path);
    assert.match(await response.text(), new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), path);
  }
  const framed = await fetch(base + '/1/viewer.html', { headers: asOwner });
  assert.match(framed.headers.get('content-security-policy'), /frame-ancestors 'self' http:\/\/127\.0\.0\.1:3000/);
  assert.match(await framed.text(), /__TECTUM_VIEWER_PARENT_ORIGINS__ = \["http:\/\/127\.0\.0\.1:3000"\]/);

  // A foreign revision, unregistered project snapshot, other project and non-routed file are denied/blocked.
  assert.equal((await fetch(base + '/2/viewer.html', { headers: asOwner })).status, 403);
  assert.equal((await fetch(base + '/2/snapshot.json', { headers: asOwner })).status, 403);
  assert.equal((await fetch(portal.url + '/r/unlisted-c3d4e5/1/viewer.html', { headers: asOwner })).status, 403);
  assert.equal((await fetch(portal.url + '/r/' + otherSnapshot + '/1/viewer.html', { headers: asOwner })).status, 403);
  assert.equal((await fetch(base + '/1/project.sqlite', { headers: asOwner })).status, 404);
  assert.equal((await fetch(base + '/1/viewer.html', { method: 'POST', headers: asOwner })).status, 405);

  // Second user, invalid session and expired grant are rejected on every snapshot resource.
  for (const headers of [asGuest, asExpired]) {
    for (const path of ['/1/viewer.html', '/1/snapshot.json', '/1/viewer-data.json', '/1/models/plant.ifc']) {
      const response = await fetch(base + path, { headers });
      assert.equal(response.status, 403, path);
      assert.equal((await response.json()).code, 'SNAPSHOT_ACCESS_DENIED');
    }
  }
  assert.equal((await fetch(base + '/1/viewer.html', { headers: { Cookie: 'metabase.SESSION=bogus' } })).status, 401);

  // Revocation takes effect on the next request without a restart; restoring works.
  await writeFile(policyPath, JSON.stringify(policy([])));
  assert.equal((await fetch(base + '/1/viewer.html', { headers: asOwner })).status, 403);
  await writeFile(policyPath, JSON.stringify(policy([ownerGrant])));
  assert.equal((await fetch(base + '/1/viewer.html', { headers: asOwner })).status, 200);

  // Malformed or missing policy fails closed.
  await writeFile(policyPath, '{not json');
  let unavailable = await fetch(base + '/1/viewer.html', { headers: asOwner });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, 'SNAPSHOT_ACCESS_UNAVAILABLE');
  await rm(policyPath);
  assert.equal((await fetch(base + '/1/viewer.html', { headers: asOwner })).status, 503);

  // Restart with a revoked policy keeps the revocation; restarting with a valid grant restores access.
  await writeFile(policyPath, JSON.stringify(policy([])));
  await portal.close();
  portal = undefined;
  restarted = await startPortal({
    port: 0,
    dbPath: join(dir, 'tags.sqlite'),
    snapshotAccessFile: policyPath,
    snapshotMetabaseUrl: metabase.url,
    snapshotAuthCacheSec: 0
  });
  assert.equal((await fetch(restarted.url + '/r/' + snapshotId + '/1/viewer.html', { headers: asOwner })).status, 403);
  assert.equal((await fetch(restarted.url + '/r/' + snapshotId + '/1/viewer.html', { headers: asGuest })).status, 403);
  await restarted.close();
  restarted = undefined;
  await writeFile(policyPath, JSON.stringify(policy([ownerGrant])));
  portal = await startPortal({
    port: 0,
    dbPath: join(dir, 'tags.sqlite'),
    snapshotAccessFile: policyPath,
    snapshotMetabaseUrl: metabase.url,
    snapshotAuthCacheSec: 0
  });
  assert.equal((await fetch(portal.url + '/r/' + snapshotId + '/1/viewer.html', { headers: asOwner })).status, 200);
});

test('local owner grants are still bounded by project, revision and expiry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'snapshot-access-local-'));
  const policyPath = join(dir, 'snapshot-access.json');
  let portal;
  const fake = await startFakeMetabase();
  t.after(async () => {
    if (portal) await portal.close();
    await fake.close();
    await rm(dir, { recursive: true, force: true });
  });
  await writeSnapshot(dir, snapshotId, 1);
  await writeSnapshot(dir, snapshotId, 2);
  await writeFile(policyPath, JSON.stringify(policy([ownerGrant], { localOwner: 'allow' })));
  portal = await startPortal({
    port: 0,
    dbPath: join(dir, 'tags.sqlite'),
    snapshotAccessFile: policyPath,
    snapshotMetabaseUrl: fake.url,
    snapshotAuthCacheSec: 0
  });
  const base = portal.url + '/r/' + snapshotId;
  assert.equal((await fetch(base + '/1/viewer.html')).status, 200);
  assert.equal((await fetch(base + '/2/viewer.html')).status, 403);
  // A Metabase session cookie is verified instead of being ignored as local owner.
  assert.equal((await fetch(base + '/1/viewer.html', { headers: { Cookie: 'metabase.SESSION=guest-session' } })).status, 403);
  assert.equal((await fetch(base + '/1/viewer.html', { headers: { Cookie: 'metabase.SESSION=owner-session' } })).status, 200);
});

test('default snapshot policy is required from the first request and rechecked for every asset', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'snapshot-access-cold-'));
  const policyPath = join(dir, 'snapshot-access.json');
  await writeSnapshot(dir, snapshotId, 1);
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });
  const base = portal.url + '/r/' + snapshotId + '/1/';
  const resources = ['viewer.html', 'snapshot.json', 'viewer-data.json', 'models/plant.ifc'];
  for (const path of resources) {
    const response = await fetch(base + path);
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).code, 'SNAPSHOT_ACCESS_UNAVAILABLE');
  }
  await writeFile(policyPath, JSON.stringify(policy([], { localOwner: 'allow' })));
  for (const path of resources) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store', path);
  }
  assert.equal((await fetch(base + 'models/notes.txt')).status, 404);
  await rm(policyPath);
  for (const path of resources) assert.equal((await fetch(base + path, { method: 'HEAD' })).status, 503);
});

test('the service worker leaves pinned snapshot requests to the authorization server', async () => {
  const handlers = new Map();
  const origin = 'http://127.0.0.1:8775';
  const self = { location: { origin }, addEventListener: (name, handler) => handlers.set(name, handler) };
  const script = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  runInNewContext(script, { self, URL });
  for (const path of ['viewer.html', 'viewer-data.json', 'snapshot.json', 'models/plant.nwd']) {
    handlers.get('fetch')({
      request: { url: origin + '/r/' + snapshotId + '/1/' + path, method: 'GET' },
      respondWith() { assert.fail('Unexpected service worker interception: ' + path); }
    });
  }
});

test('service worker keeps other apps’ caches and never serves stale project data', async () => {
  const handlers = new Map();
  const origin = 'http://127.0.0.1:8775';
  const deleted = [];
  const self = { location: { origin }, clients: { claim() {} },
    addEventListener: (name, handler) => handlers.set(name, handler) };
  const caches = { keys: async () => ['another-app', '3d-portal-shell-tectum-v6'],
    delete: async key => deleted.push(key) };
  runInNewContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, URL, caches });
  let ready;
  handlers.get('activate')({ waitUntil(promise) { ready = promise; } });
  await ready;
  assert.deepEqual(deleted, ['3d-portal-shell-tectum-v6']);
  for (const path of ['/api/tags', '/api/tags?project=1', '/api/documents', '/report/private']) {
    handlers.get('fetch')({ request: { url: origin + path, method: 'GET' },
      respondWith() { assert.fail('Unexpected cached response for ' + path); } });
  }
});
