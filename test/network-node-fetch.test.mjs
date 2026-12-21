import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { normalizeNetworkPolicyState } from '../core/network/policy.mjs';
import { addAllowlistEntry } from '../core/network/allowlist.mjs';
import { createNodeNetFetch } from '../server/net-fetch.mjs';

const at = '2026-12-17T20:00:00.000Z';
const allow = (policy, scope, url, consumer = 'tester') => addAllowlistEntry(policy, { url, scope, label: scope, consumer, reason: 'test', addedAt: at });
const lookupOf = (addresses, calls = []) => (host, options, callback) => { calls.push(host); callback(null, addresses[host] || []); };

test('Node gateway default Local only denies before DNS and logs no secret query', async () => {
  const looked = [];
  const egress = [];
  const netFetch = createNodeNetFetch({ policy: normalizeNetworkPolicyState(), lookup: lookupOf({}, looked), onEgress: (entry) => egress.push(entry), now: () => new Date(at) });
  await assert.rejects(netFetch('https://api.example.test/x?token=secret-value', { purpose: 'sync', connectorId: 'tester' }), (error) => error.code === 'NETWORK_LOCAL_ONLY');
  assert.deepEqual(looked, []);
  assert.equal(egress.length, 1);
  assert.equal(egress[0].result, 'blocked');
  assert.equal(egress[0].origin, 'https://api.example.test');
  assert.ok(!JSON.stringify(egress).includes('secret-value'));
});

test('Node LAN gateway sends allowed private host and rejects public or mixed DNS before connect', async t => {
  const hits = [];
  const server = createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const origin = `http://lan.example.test:${port}`;
  let policy = normalizeNetworkPolicyState({ mode: 'lan' });
  policy = allow(policy, 'lan', origin);
  let addresses = [{ address: '127.0.0.1', family: 4 }];
  const looked = [];
  const egress = [];
  const netFetch = createNodeNetFetch({ policy, lookup: (host, options, callback) => { looked.push(host); callback(null, addresses); }, onEgress: (entry) => egress.push(entry), now: () => new Date(at) });
  const response = await netFetch(origin + '/ok?token=secret-value', { purpose: 'test', connectorId: 'tester' });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
  assert.deepEqual(hits, ['/ok?token=secret-value']);
  assert.ok(looked.includes('lan.example.test'));
  assert.ok(!JSON.stringify(egress).includes('secret-value'));

  addresses = [{ address: '198.51.100.20', family: 4 }];
  await assert.rejects(netFetch(origin + '/ok', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_DNS_NOT_PRIVATE');
  addresses = [{ address: '127.0.0.1', family: 4 }, { address: '198.51.100.20', family: 4 }];
  await assert.rejects(netFetch(origin + '/ok', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_DNS_NOT_PRIVATE');
  addresses = [{ address: '127.0.0.1', family: 4 }, { address: '2001:db8::1', family: 6 }];
  await assert.rejects(netFetch(origin + '/ok', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_DNS_NOT_PRIVATE');
  assert.equal(hits.length, 1);
});

test('Node LAN gateway rejects an unapproved private origin before DNS', async () => {
  let lookups = 0;
  const netFetch = createNodeNetFetch({ policy: normalizeNetworkPolicyState({ mode: 'lan' }), lookup: () => { lookups++; } });
  await assert.rejects(netFetch('http://192.168.1.20:8000/', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_ORIGIN_NOT_APPROVED');
  assert.equal(lookups, 0);
});

test('Node internet gateway requires approve HTTPS origin and read-only methods; pins a public address', async () => {
  let policy = normalizeNetworkPolicyState({ mode: 'internet' });
  policy = allow(policy, 'internet', 'https://public.example.test', 'tester');
  const addresses = { 'public.example.test': [{ address: '93.184.216.34', family: 4 }] };
  const looked = [];
  const netFetch = createNodeNetFetch({ policy, lookup: lookupOf(addresses, looked) });
  await assert.rejects(netFetch('http://public.example.test/x', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_HTTPS_REQUIRED');
  await assert.rejects(netFetch('https://public.example.test/x', { method: 'POST', purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_READ_ONLY_REQUIRED');
  assert.deepEqual(looked, []);
  const saved = https.request;
  let captured;
  try {
    https.request = (options) => {
      captured = options;
      const request = new EventEmitter();
      request.write = () => {};
      request.end = () => queueMicrotask(() => request.emit('error', new Error('stubbed transport')));
      return request;
    };
    await assert.rejects(netFetch('https://public.example.test/x', { purpose: 'test', connectorId: 'tester' }), /stubbed transport/);
  } finally { https.request = saved; }
  assert.equal(captured.hostname, 'public.example.test');
  assert.equal(captured.servername, 'public.example.test');
  assert.equal(captured.family, 4);
  await new Promise((resolve, reject) => captured.lookup('public.example.test', {}, (error, address, family) => {
    if (error) return reject(error);
    assert.equal(address, '93.184.216.34'); assert.equal(family, 4); resolve();
  }));
  addresses['public.example.test'] = [{ address: '10.0.0.5', family: 4 }];
  await assert.rejects(netFetch('https://public.example.test/x', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_DNS_NOT_PUBLIC');
  addresses['public.example.test'] = [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
  await assert.rejects(netFetch('https://public.example.test/x', { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_DNS_NOT_PUBLIC');
});

test('Node gateway follows allowed same-origin redirects but blocks an allowlist escape at the redirect hop', async t => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/redirect-ok') { res.writeHead(302, { location: '/ok' }); res.end(); return; }
    if (req.url === '/redirect-out') { res.writeHead(302, { location: 'http://outside.example.test/escape' }); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  let policy = normalizeNetworkPolicyState({ mode: 'lan' });
  policy = allow(policy, 'lan', `http://lan.example.test:${port}`);
  const looked = [];
  const netFetch = createNodeNetFetch({ policy, lookup: lookupOf({ 'lan.example.test': [{ address: '127.0.0.1', family: 4 }] }, looked), maxRedirects: 3 });
  const ok = await netFetch(`http://lan.example.test:${port}/redirect-ok`, { purpose: 'test', connectorId: 'tester' });
  assert.equal(await ok.text(), 'ok');
  assert.deepEqual(hits, ['/redirect-ok', '/ok']);
  await assert.rejects(netFetch(`http://lan.example.test:${port}/redirect-out`, { purpose: 'test', connectorId: 'tester' }), (error) => error.code === 'NETWORK_ORIGIN_NOT_APPROVED');
  assert.deepEqual(hits.slice(-1), ['/redirect-out']);
  assert.ok(!looked.includes('outside.example.test'));
});
