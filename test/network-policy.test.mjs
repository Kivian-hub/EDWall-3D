import { portalCsp } from '../server/local-policy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NETWORK_MODES, DEFAULT_NETWORK_MODE, normalizeNetworkPolicyState, evaluateNetworkRequest
} from '../core/network/policy.mjs';
import {
  createAllowlistEntry, allowlistKey, addAllowlistEntry, removeAllowlistEntry
} from '../core/network/allowlist.mjs';

test('only the PDF preview shell may frame local blobs', () => {
  for (const portable of [false, true]) {
    const general = portalCsp({ portable }).split('; ');
    const author = portalCsp({ portable, pdfPreview: true }).split('; ');
    const other = parts => parts.filter(part => !part.startsWith('frame-src'));
    assert.deepEqual(other(author), other(general));
    assert.deepEqual(author.filter(part => part.startsWith('frame-src')),
      [portable ? 'frame-src blob:' : "frame-src 'self' blob:"]);
    assert.ok(!general.some(part => /^frame-src .*blob:/.test(part)));
  }
});

const at = '2026-12-17T18:00:00.000Z';
const internetEntry = (over = {}) => createAllowlistEntry({
  url: 'https://api.example.test/v1/tags?limit=5#frag', scope: 'internet', label: 'Example API',
  consumer: 'metabase', reason: 'Read tag totals', addedAt: at, ...over
});
const lanEntry = (over = {}) => createAllowlistEntry({
  url: 'http://192.168.1.20:8000/library', scope: 'lan', label: 'Local service',
  consumer: 'metabase', reason: 'Read local tags', addedAt: at, ...over
});

test('network modes default to Local only and block every external request', () => {
  assert.deepEqual(NETWORK_MODES, ['local', 'lan', 'internet']);
  assert.equal(DEFAULT_NETWORK_MODE, 'local');
  assert.deepEqual(normalizeNetworkPolicyState(), { mode: 'local', allowlist: [] });
  const decision = evaluateNetworkRequest(normalizeNetworkPolicyState(), {
    url: 'https://api.example.test/v1/tags?token=secret-value#frag', method: 'GET',
    purpose: 'tags', connectorId: 'metabase'
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, 'NETWORK_LOCAL_ONLY');
  assert.equal(decision.origin, 'https://api.example.test');
});

test('allowlist entries normalize to an exact origin and validate their scope', () => {
  const entry = internetEntry();
  assert.equal(entry.origin, 'https://api.example.test');
  assert.equal(entry.scheme, 'https');
  assert.equal(entry.host, 'api.example.test');
  assert.equal(entry.port, 443);
  assert.equal(entry.label, 'Example API');
  assert.equal(entry.consumer, 'metabase');
  assert.equal(entry.reason, 'Read tag totals');
  assert.equal(entry.addedAt, at);
  assert.equal(entry.scope, 'internet');
  assert.equal(allowlistKey(entry), 'internet|https://api.example.test|metabase');
  const credentialUrl = ['https://', 'user', ':', 'pass', '@api.example.test/x'].join('');
  assert.throws(() => createAllowlistEntry({ ...entry, url: credentialUrl }), (error) => error.code === 'NETWORK_CREDENTIALS_NOT_ALLOWED');
  assert.throws(() => createAllowlistEntry({ ...entry, url: 'ftp://api.example.test/x' }), (error) => error.code === 'NETWORK_UNSUPPORTED_SCHEME');
  assert.throws(() => createAllowlistEntry({ ...entry, url: 'https://*.example.test/x' }), (error) => error.code === 'NETWORK_INVALID_HOST');
  assert.throws(() => createAllowlistEntry({ ...entry, url: 'http://api.example.test/x', scope: 'internet' }), (error) => error.code === 'NETWORK_HTTPS_REQUIRED');
  assert.throws(() => createAllowlistEntry({ ...entry, url: 'http://203.0.113.8/x', scope: 'lan' }), (error) => error.code === 'NETWORK_PRIVATE_ORIGIN_REQUIRED');
  assert.throws(() => createAllowlistEntry({ ...entry, url: 'https://203.0.113.8/x', scope: 'lan' }), (error) => error.code === 'NETWORK_PRIVATE_ORIGIN_REQUIRED');
  assert.throws(() => createAllowlistEntry({ ...entry, consumer: '' }), (error) => error.code === 'NETWORK_CONSUMER_REQUIRED');
});

test('internet approvals match exact HTTPS origin and consumer and stay read-only', () => {
  const state = addAllowlistEntry(normalizeNetworkPolicyState({ mode: 'internet' }), internetEntry());
  const ok = evaluateNetworkRequest(state, { url: 'https://api.example.test:443/other?q=1', method: 'GET', purpose: 'tags', connectorId: 'metabase' });
  assert.equal(ok.allowed, true);
  assert.equal(ok.origin, 'https://api.example.test');
  assert.equal(ok.scope, 'internet');
  assert.equal(evaluateNetworkRequest(state, { url: 'https://api.example.test.evil.test/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_ORIGIN_NOT_APPROVED');
  assert.equal(evaluateNetworkRequest(state, { url: 'http://api.example.test/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_HTTPS_REQUIRED');
  assert.equal(evaluateNetworkRequest(state, { url: 'https://api.example.test/x', method: 'POST', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_READ_ONLY_REQUIRED');
  assert.equal(evaluateNetworkRequest(state, { url: 'https://api.example.test/x', method: 'GET', purpose: 'tags', connectorId: 'other' }).code, 'NETWORK_ORIGIN_NOT_APPROVED');
  const head = evaluateNetworkRequest(state, { url: 'https://api.example.test/x', method: 'HEAD', purpose: 'tags', connectorId: 'metabase' });
  assert.equal(head.allowed, true);
  const sameHttpsOriginAsLan = addAllowlistEntry(state, createAllowlistEntry({ ...internetEntry(), scope: 'lan' }));
  const postAfterLanOverlap = evaluateNetworkRequest(sameHttpsOriginAsLan, { url: 'https://api.example.test/x', method: 'POST', purpose: 'tags', connectorId: 'metabase' });
  assert.equal(postAfterLanOverlap.code, 'NETWORK_READ_ONLY_REQUIRED', 'a LAN-scope entry cannot bypass internet-mode read-only policy');
});

test('LAN approvals are explicit, limited to private origins, and internet mode is wider', () => {
  let state = normalizeNetworkPolicyState({ mode: 'lan' });
  assert.equal(evaluateNetworkRequest(state, { url: 'http://192.168.1.20:8000/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_ORIGIN_NOT_APPROVED');
  state = addAllowlistEntry(state, lanEntry());
  assert.equal(evaluateNetworkRequest(state, { url: 'http://192.168.1.20:8000/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).allowed, true);
  assert.equal(evaluateNetworkRequest(state, { url: 'http://192.168.1.21:8000/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_ORIGIN_NOT_APPROVED');
  const hostname = createAllowlistEntry({ url: 'http://metabase.corp.local:3000/', scope: 'lan', label: 'Corp Metabase', consumer: 'metabase', reason: 'Internal API', addedAt: at });
  const hostState = addAllowlistEntry(state, hostname);
  assert.equal(evaluateNetworkRequest(hostState, { url: 'http://metabase.corp.local:3000/api', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).allowed, true);
  assert.equal(evaluateNetworkRequest(state, { url: 'https://api.example.test/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).code, 'NETWORK_ORIGIN_NOT_APPROVED');
  const wider = addAllowlistEntry({ ...state, mode: 'internet' }, internetEntry());
  assert.equal(evaluateNetworkRequest(wider, { url: 'http://192.168.1.20:8000/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).allowed, true);
  assert.equal(evaluateNetworkRequest(wider, { url: 'https://api.example.test/x', method: 'GET', purpose: 'tags', connectorId: 'metabase' }).allowed, true);
  assert.equal(removeAllowlistEntry(wider, allowlistKey(internetEntry())).allowlist.length, 1);
});

test('stored policy is normalized defensively: bad mode resets to local and bad entries are dropped', () => {
  const state = normalizeNetworkPolicyState({ mode: 'everything', allowlist: [{ nope: true }, internetEntry()] });
  assert.equal(state.mode, 'local');
  assert.equal(state.allowlist.length, 1);
  assert.equal(state.allowlist[0].origin, 'https://api.example.test');
  const duplicate = normalizeNetworkPolicyState({ mode: 'internet', allowlist: [internetEntry(), internetEntry()] });
  assert.equal(duplicate.allowlist.length, 1);
});
