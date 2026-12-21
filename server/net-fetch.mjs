// Node-side three-mode egress gateway. URL policy decisions come from the
// shared core/network/policy.mjs module; this file adds DNS validation, socket
// pinning and manual redirect handling. Direct fetch/HTTP calls belong here
// or in another named transport adapter, never in feature code.
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { NetworkPolicyError, evaluateNetworkRequest, normalizeNetworkPolicyState } from '../core/network/policy.mjs';
import { isLocalIPv4, normalizeIpAddress } from './local-policy.mjs';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const PRIVATE_V6_BLOCKS = new BlockList();
for (const [network, prefix] of [ ['::', 128],['::1', 128],['64:ff9b::', 96],['100::', 64],['2001:db8::', 32],['fc00::', 7],['fe80::', 10],['ff00::', 8] ]) PRIVATE_V6_BLOCKS.addSubnet(network, prefix, 'ipv6');

export function isPublicNetworkAddress(address) {
  const normalized = normalizeIpAddress(address);
  const family = isIP(normalized);
  if (family === 4) {
    const [a, b, c, d] = normalized.split('.').map(Number);
    const special = a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
      || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)
      || (a === 192 && b === 88 && c === 99);
    return !special && Number.isFinite(d);
  }
  if (family === 6) return normalized !== '::ffff:0.0.0.0' && !PRIVATE_V6_BLOCKS.check(normalized, 'ipv6');
  return false;
}

function policyError(code, message, details) { return new NetworkPolicyError(code, message || 'EDWall-3D network policy blocked the request.', details); }

export function createPinnedLookup(address, family) {
  return function pinnedLookup(_hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (options?.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

function serializeBody(body) {
  if (body == null) return undefined;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (Buffer.isBuffer(body)) return body;
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  throw new Error('EDWall-3D: network fetch supports string, URLSearchParams or binary request bodies only.');
}

function sendRequest(url, target, { method, headers, payload, signal }) {
  return new Promise((resolve, reject) => {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const options = {
      protocol: url.protocol, hostname, port: url.port || undefined, path: url.pathname + url.search,
      method, headers: Object.fromEntries(headers.entries() || []), lookup: createPinnedLookup(target.address, target.family),
      family: target.family, autoSelectFamily: false, agent: false, signal,
    };
    if (url.protocol === 'https:' && isIP(hostname) === 0) options.servername = hostname;
    const transport = url.protocol === 'https:' ? https : http;
    let request;
    try { request = transport.request(options, resolve); }
    catch (error) { reject(error); return; }
    request.on('error', reject);
    if (payload) request.write(payload);
    request.end();
  });
}

function responseFrom(response, method) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, String(item));
  }
  const status = response.statusCode ?? 502;
  const statusText = response.statusMessage || '';
  if (method === 'HEAD' || status === 204 || status === 205 || status === 304) {
    response.resume();
    return new Response(null, { status, statusText, headers });
  }
  return new Response(Readable.toWeb(response), { status, statusText, headers });
}

async function lookupAll(hostname, lookup) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  if (literal === 4) return [{ address: host, family: 4 }];
  if (literal === 6) return [{ address: host, family: 6 }];
  return await new Promise((resolve, reject) => {
    try {
      lookup(host, { all: true }, (error, addresses) => {
        if (error) reject(policyError('NETWORK_DNS_FAILED', 'EDWall-3D: could not resolve the approved network host.'));
        else resolve(Array.isArray(addresses) ? addresses : []);
      });
    } catch { reject(policyError('NETWORK_DNS_FAILED', 'EDWall-3D: could not resolve the approved network host.')); }
  });
}

function selectTarget(addresses, scope) {
  if (!addresses.length) throw policyError('NETWORK_DNS_EMPTY', 'EDWall-3D: the approved host returned no addresses.');
  const allowed = (entry) => {
    const address = normalizeIpAddress(entry?.address);
    const family = Number(entry?.family) || isIP(address);
    if (scope === 'lan') return family === 4 && isLocalIPv4(address);
    return family === 4 || family === 6 ? isPublicNetworkAddress(address) : false;
  };
  if (!addresses.every(allowed)) throw policyError(scope === 'lan' ? 'NETWORK_DNS_NOT_PRIVATE' : 'NETWORK_DNS_NOT_PUBLIC', 'EDWall-3D: every DNS answer must belong to the approved network scope.');
  const chosen = addresses[0];
  return { address: normalizeIpAddress(chosen.address), family: Number(chosen.family) || isIP(normalizeIpAddress(chosen.address)) };
}

export function createNodeNetFetch({ policy, getPolicy, lookup = dnsLookup, maxRedirects = 5, now = () => new Date(), onEgress } = {}) {
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0) throw new Error('maxRedirects must be a non-negative integer.');
  const readPolicy = typeof getPolicy === 'function' ? getPolicy : () => policy ?? { mode: 'local', allowlist: [] };
  const log = typeof onEgress === 'function' ? onEgress : () => {};
  const record = (entry) => { try { log(entry); } catch {} };

  return async function netFetch(input, init = {}) {
    const { purpose, connectorId, ...fetchInit } = init || {};
    let method = String(fetchInit.method || 'GET').toUpperCase();
    let url;
    try { url = new URL(String(input)); } catch { throw policyError('NETWORK_INVALID_URL', 'EDWall-3D: invalid network URL.'); }
    const purposeText = typeof purpose === 'string' ? purpose.trim() : '';
    const consumer = typeof connectorId === 'string' ? connectorId.trim() : '';
    let current = url;
    let redirects = 0;
    const headers = new Headers(fetchInit.headers ?? undefined);
    let payload = serializeBody(fetchInit.body);
    if (payload !== undefined && !headers.has('content-length')) headers.set('content-length', String(payload.length));
    const redirectMode = fetchInit.redirect ?? 'follow';
    if (!['follow', 'manual', 'error'].includes(redirectMode)) throw new TypeError('Invalid redirect mode.');

    for (;;) {
      const state = normalizeNetworkPolicyState(readPolicy());
      const decision = evaluateNetworkRequest(state, { url: current.href, method, purpose: purposeText, connectorId: consumer });
      if (!decision.allowed) {
        record({ at: now().toISOString(), origin: current.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'blocked', code: decision.code });
        throw policyError(decision.code, 'EDWall-3D: the network policy denied this request.', { origin: current.origin });
      }
      let addresses;
      try { addresses = await lookupAll(current.hostname, lookup); }
      catch (error) { record({ at: now().toISOString(), origin: current.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'error', code: error.code }); throw error; }
      let target;
      try { target = selectTarget(addresses, decision.scope); }
      catch (error) { record({ at: now().toISOString(), origin: current.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'blocked', code: error.code }); throw error; }
      const response = await sendRequest(current, target, { method, headers, payload, signal: fetchInit.signal });
      const status = response.statusCode ?? 0;
      if (!REDIRECT_STATUS.has(status) || redirectMode === 'manual') {
        record({ at: now().toISOString(), origin: current.origin, consumer, purpose: purposeText, method, responseBytes: Number(response.headers['content-length']) || null, result: 'ok', status });
        return responseFrom(response, method);
      }
      response.resume();
      if (redirectMode === 'error') { record({ at: now().toISOString(), origin: current.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'blocked', code: 'NETWORK_REDIRECT_BLOCKED' }); throw policyError('NETWORK_REDIRECT_BLOCKED', 'EDWall-3D: redirects are disabled for this request.'); }
      if (redirects >= maxRedirects) throw policyError('NETWORK_TOO_MANY_REDIRECTS', 'EDWall-3D: too many redirects.');
      const location = response.headers.location;
      if (!location) return responseFrom(response, method);
      let next;
      try { next = new URL(location, current); } catch { throw policyError('NETWORK_INVALID_REDIRECT', 'EDWall-3D: invalid redirect location.'); }
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        if (method !== 'HEAD') {
          // A redirect method change must not bypass the read-only internet rule.
          const probe = evaluateNetworkRequest(state, { url: next.href, method: 'GET', purpose: purposeText, connectorId: consumer });
          if (!probe.allowed) { record({ at: now().toISOString(), origin: next.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'blocked', code: probe.code }); throw policyError(probe.code, 'EDWall-3D: the redirect target is not allowed.'); }
        }
        method = method === 'HEAD' ? 'HEAD' : 'GET';
        payload = undefined;
        headers.delete('content-type'); headers.delete('content-length'); headers.delete('transfer-encoding');
      }
      if (next.username || next.password) throw policyError('NETWORK_CREDENTIALS_NOT_ALLOWED', 'EDWall-3D: credentials in redirect URLs are not allowed.');
      if (next.origin !== current.origin) {
        headers.delete('authorization'); headers.delete('cookie'); headers.delete('proxy-authorization');
      }
      current = next;
      redirects++;
    }
  };
}
