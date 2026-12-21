import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetworkRuntime, networkProfileKey, NETWORK_PROFILE_PREFIX } from '../core/network/net-fetch.mjs';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (key) => map.has(key) ? map.get(key) : null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), dump: () => Object.fromEntries(map) };
}

const fixedNow = () => new Date('2026-12-17T19:00:00.000Z');
const credentials = { scope: 'internet', url: 'https://api.example.test/v1', label: 'Example API', consumer: 'metabase', reason: 'Read tag totals', addedAt: '2026-12-17T19:00:00.000Z' };

function allowedRuntime(extra = {}) {
  const storage = extra.storage ?? memoryStorage();
  const calls = [];
  const runtime = createNetworkRuntime({
    storage, profileKey: 'test-profile', now: fixedNow,
    fetchImpl: async (input, init) => { calls.push({ input, init }); return new Response('ok', { status: 200, headers: { 'content-length': '2' } }); },
    ...extra,
  });
  return { runtime, storage, calls };
}

test('Local only refuses before fetch and writes a bounded egress record without the query', async () => {
  const { runtime, calls } = allowedRuntime();
  assert.equal(runtime.getMode(), 'local');
  await assert.rejects(runtime.netFetch('https://api.example.test/v1/tags?token=secret-value#frag', { purpose: 'sync', connectorId: 'metabase' }), (error) => error.code === 'NETWORK_LOCAL_ONLY');
  assert.equal(calls.length, 0);
  const log = runtime.getEgress();
  assert.equal(log.length, 1);
  assert.equal(log[0].origin, 'https://api.example.test');
  assert.equal(log[0].consumer, 'metabase');
  assert.equal(log[0].purpose, 'sync');
  assert.equal(log[0].method, 'GET');
  assert.equal(log[0].result, 'blocked');
  assert.equal(log[0].at, '2026-12-17T19:00:00.000Z');
  assert.ok(!JSON.stringify(log).includes('secret-value'));
});

test('internet allowlist is exact, persists with the profile, and marks fetch as redirect-error and credential-free', async () => {
  const { runtime, storage, calls } = allowedRuntime();
  runtime.setMode('internet');
  runtime.addAllowlist(credentials);
  const response = await runtime.netFetch('https://api.example.test/v1/tags?token=secret-value', { purpose: 'sync', connectorId: 'metabase', credentials: 'include', headers: { authorization: 'Bearer secret-value' } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.credentials, 'omit');
  const log = runtime.getEgress();
  assert.equal(log.at(-1).result, 'ok');
  assert.equal(log.at(-1).status, 200);
  assert.equal(log.at(-1).responseBytes, 2);
  assert.ok(!JSON.stringify(log).includes('secret-value'));
  assert.ok(!JSON.stringify(storage.dump()).includes('secret-value'));
  const reopened = createNetworkRuntime({ storage, profileKey: 'test-profile', now: fixedNow, fetchImpl: async () => new Response('ok') });
  assert.equal(reopened.getMode(), 'internet');
  assert.equal(reopened.getAllowlist().length, 1);
  assert.equal(reopened.getAllowlist()[0].origin, 'https://api.example.test');
  await assert.rejects(reopened.netFetch('https://api.example.test/v1/tags', { method: 'POST', purpose: 'sync', connectorId: 'metabase' }), (error) => error.code === 'NETWORK_READ_ONLY_REQUIRED');
  await assert.rejects(reopened.netFetch('https://api.example.test/v1/tags', { purpose: 'sync', connectorId: 'other' }), (error) => error.code === 'NETWORK_ORIGIN_NOT_APPROVED');
});

test('switching to Local only aborts an active request immediately and blocks the next one', async () => {
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const storage = memoryStorage();
  const runtime = createNetworkRuntime({
    storage, profileKey: 'abort-profile', now: fixedNow,
    fetchImpl: (_input, init) => new Promise((_resolve, reject) => {
      started();
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }),
  });
  runtime.setMode('lan');
  runtime.addAllowlist({ scope: 'lan', url: 'http://192.168.1.20:8000/', label: 'Local API', consumer: 'metabase', reason: 'read' });
  const pending = runtime.netFetch('http://192.168.1.20:8000/slow', { purpose: 'sync', connectorId: 'metabase' });
  await startedPromise;
  assert.equal(runtime.getActiveRequestCount(), 1);
  runtime.setMode('local');
  await assert.rejects(pending, (error) => error.code === 'NETWORK_REQUEST_ABORTED');
  assert.equal(runtime.getActiveRequestCount(), 0);
  assert.equal(runtime.getEgress().at(-1).result, 'aborted');
  await assert.rejects(runtime.netFetch('http://192.168.1.20:8000/slow', { purpose: 'sync', connectorId: 'metabase' }), (error) => error.code === 'NETWORK_LOCAL_ONLY');
});

test('revoking an allowlist entry aborts its active request and a new profile path starts in Local only', async () => {
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const runtime = createNetworkRuntime({
    storage: memoryStorage(), profileKey: 'revoke-profile', now: fixedNow,
    fetchImpl: (_input, init) => new Promise((_resolve, reject) => { started(); init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }); }),
  });
  runtime.setMode('internet');
  const entry = runtime.addAllowlist(credentials);
  const pending = runtime.netFetch('https://api.example.test/v1/tags', { purpose: 'sync', connectorId: 'metabase' });
  await startedPromise;
  runtime.removeAllowlist(entry.key);
  await assert.rejects(pending, (error) => error.code === 'NETWORK_REQUEST_ABORTED');
  await assert.rejects(runtime.netFetch('https://api.example.test/v1/tags', { purpose: 'sync', connectorId: 'metabase' }), (error) => error.code === 'NETWORK_ORIGIN_NOT_APPROVED');
  assert.equal(networkProfileKey({ protocol: 'file:', pathname: '/one/EDWall-3D.html' }), networkProfileKey({ protocol: 'file:', pathname: '/one/EDWall-3D.html' }));
  assert.notEqual(networkProfileKey({ protocol: 'file:', pathname: '/one/EDWall-3D.html' }), networkProfileKey({ protocol: 'file:', pathname: '/two/EDWall-3D.html' }));
  assert.ok(networkProfileKey({ protocol: 'file:', pathname: '/one/EDWall-3D.html' }).startsWith(NETWORK_PROFILE_PREFIX));
});

test('Live Demo lock forces Local only even when another profile stored a wider mode', async () => {
  const storage = memoryStorage();
  const seed = createNetworkRuntime({ storage, profileKey: 'demo-profile', now: fixedNow, fetchImpl: async () => new Response('x') });
  seed.setMode('internet');
  const runtime = createNetworkRuntime({ storage, profileKey: 'demo-profile', now: fixedNow, locked: 'local', fetchImpl: async () => { throw new Error('must not fetch'); } });
  assert.equal(runtime.getMode(), 'local');
  await assert.rejects(runtime.netFetch('https://api.example.test/x', { purpose: 'sync', connectorId: 'metabase' }), (error) => error.code === 'NETWORK_LOCAL_ONLY');
  assert.throws(() => runtime.setMode('internet'), (error) => error.code === 'NETWORK_MODE_LOCKED');
});

test('session tokens stay in memory and are absent from the persisted profile and egress log', () => {
  const { runtime, storage } = allowedRuntime();
  runtime.setSessionSecret('metabase.session', 'very-private-session-token');
  assert.equal(runtime.hasSessionSecret('metabase.session'), true);
  runtime.setMode('internet');
  runtime.addAllowlist(credentials);
  runtime.clearSessionSecrets();
  assert.equal(runtime.hasSessionSecret('metabase.session'), false);
  assert.ok(!JSON.stringify(storage.dump()).includes('very-private-session-token'));
  assert.ok(!JSON.stringify(runtime.getEgress()).includes('very-private-session-token'));
});
