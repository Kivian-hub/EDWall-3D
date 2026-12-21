// Local-only HTTP client for the Metabase contour. Each request and each
// redirect is checked again: allowlisted hostname, every DNS answer private,
// and a TCP connection pinned to the already-validated address with the
// original hostname kept for the Host header and TLS SNI.
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { isAllowedLanHost, isLocalhostName, isLocalIPv4, parseAllowedLanHosts } from './local-policy.mjs';
import { resolveLocalHost } from './local-sockets.mjs';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

function allowedUrl(value, allowedHosts) {
  let url;
  try { url = new URL(String(value)); } catch { throw new Error('EDWall-3D: invalid local URL.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('EDWall-3D: only HTTP(S) URLs are allowed.');
  }
  if (url.username || url.password) throw new Error('EDWall-3D: credentials in URLs are not allowed.');
  const host = url.hostname.toLowerCase();
  if (!isLocalIPv4(host) && !isLocalhostName(host) && !isAllowedLanHost(host, allowedHosts)) {
    throw new Error('EDWall-3D: only local IPv4, localhost or explicitly allowlisted LAN hosts are allowed.');
  }
  return url;
}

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
  throw new Error('EDWall-3D: local fetch supports string, URLSearchParams or binary request bodies only.');
}

function sendRequest(url, target, { method, headers, payload, signal }) {
  return new Promise((resolve, reject) => {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const options = {
      protocol: url.protocol,
      hostname,
      port: url.port || undefined,
      path: url.pathname + url.search,
      method,
      headers: Object.fromEntries(headers.entries()),
      lookup: createPinnedLookup(target.address, target.family),
      family: target.family,
      autoSelectFamily: false,
      agent: false,
      signal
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

export function createLocalFetch({
  allowedHosts = parseAllowedLanHosts(),
  lookup = dnsLookup,
  maxRedirects = 5
} = {}) {
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0) throw new Error('maxRedirects must be a non-negative integer.');
  return async function localFetch(input, init = {}) {
    let url = allowedUrl(input, allowedHosts);
    let method = String(init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers ?? undefined);
    let payload = serializeBody(init.body);
    const redirectMode = init.redirect ?? 'follow';
    if (!['follow', 'manual', 'error'].includes(redirectMode)) throw new TypeError('Invalid redirect mode.');
    if (payload !== undefined && !headers.has('content-length')) headers.set('content-length', String(payload.length));
    let redirects = 0;
    for (;;) {
      const target = await resolveLocalHost(url.hostname, { lookup });
      const response = await sendRequest(url, target, { method, headers, payload, signal: init.signal });
      const status = response.statusCode ?? 0;
      if (!REDIRECT_STATUS.has(status) || redirectMode === 'manual') return responseFrom(response, method);
      const location = response.headers.location;
      if (!location) return responseFrom(response, method);
      response.resume();
      if (redirectMode === 'error') throw new Error('EDWall-3D: redirects are disabled for this request.');
      if (redirects >= maxRedirects) throw new Error('EDWall-3D: too many redirects.');
      let next;
      try { next = new URL(location, url); } catch { throw new Error('EDWall-3D: invalid redirect location.'); }
      try { next = allowedUrl(next, allowedHosts); }
      catch { throw new Error('EDWall-3D: blocked redirect to a non-local or non-allowlisted URL.'); }
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        method = method === 'HEAD' ? 'HEAD' : 'GET';
        payload = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
        headers.delete('transfer-encoding');
      }
      if (next.origin !== url.origin) {
        headers.delete('authorization');
        headers.delete('cookie');
        headers.delete('proxy-authorization');
      }
      url = next;
      redirects++;
    }
  };
}
