// Defence in depth for the portal's own Node processes, before TCP or DNS.
// http, https, fetch (undici), TLS and pg use net.Socket for outgoing TCP.
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, Socket, isIP } from 'node:net';
import { isAllowedLanHost, isLocalhostName, isLocalIPv4, normalizeIpAddress, parseAllowedLanHosts } from './local-policy.mjs';

const MAX_PROXY_HOPS = 16;

// Validate every DNS answer, then pin the connection to the chosen address.
// Loopback ::1 is accepted when a name also (or only) resolves to loopback,
// but an IPv4 answer is preferred so localhost consistently connects over IPv4.
export function selectLocalAddress(host, addresses) {
  const list = Array.isArray(addresses) ? addresses : [];
  if (!list.length) {
    throw new Error(`EDWall-3D: ${host} returned no addresses; only private IPv4 or loopback addresses are allowed.`);
  }
  const local = [];
  for (const entry of list) {
    const address = normalizeIpAddress(entry?.address);
    if (isLocalIPv4(address)) local.push({ address, family: 4 });
    else if (address === '::1') local.push({ address, family: 6 });
    else {
      throw new Error(`EDWall-3D: only private IPv4 or loopback addresses are allowed; ${host} returned a non-local address.`);
    }
  }
  return local.find(entry => entry.family === 4) ?? local[0];
}

export async function resolveLocalHost(host, { lookup = dnsLookup } = {}) {
  const literal = normalizeIpAddress(host);
  if (isLocalIPv4(literal)) return { address: literal, family: 4 };
  if (literal === '::1') return { address: '::1', family: 6 };
  if (isIP(literal)) {
    throw new Error('EDWall-3D: only private IPv4 or loopback addresses are allowed.');
  }
  const addresses = await new Promise((resolve, reject) => {
    lookup(host, { all: true }, (error, result) => {
      if (error) reject(new Error(`EDWall-3D: could not resolve local host ${host}: ${error.message}`));
      else resolve(result);
    });
  });
  return selectLocalAddress(host, addresses);
}

export async function lookupPrivateHost(host, { lookup = dnsLookup } = {}) {
  return (await resolveLocalHost(host, { lookup })).address;
}

function createPrivateLookup(baseLookup) {
  return function privateLookup(hostname, opts, cb) {
    let options = opts;
    let callback = cb;
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (isLocalIPv4(hostname)) {
      if (options?.all) return callback(null, [{ address: hostname, family: 4 }]);
      return callback(null, hostname, 4);
    }
    const wantAll = Boolean(options?.all);
    const lookupFn = baseLookup || dnsLookup;
    lookupFn(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      let selected;
      try { selected = selectLocalAddress(hostname, addresses); }
      catch (error) { return callback(error); }
      // Return only the validated address: Node must not fall through to an
      // unchecked answer (for example ::1) or resolve the name again.
      if (wantAll) return callback(null, [selected]);
      return callback(null, selected.address, selected.family);
    });
  };
}

export function installLocalSockets({ allowedHosts, lookup = dnsLookup } = {}) {
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    // net.connect and TLS also pass Node's already-normalized argument array.
    const isNormalized = Array.isArray(args[0]);
    const rawArgs = isNormalized ? args[0] : args;
    const [first, second, third] = rawArgs;
    const isOpts = typeof first === 'object' && first !== null;
    const host = isOpts ? first.host : second;
    if (first?.path || (typeof first === 'string' && !/^\d+$/.test(first))) {
      throw new Error('EDWall-3D: only local IPv4 connections are allowed.');
    }
    if (isLocalIPv4(host)) {
      return Reflect.apply(connect, this, args);
    }
    const allowed = allowedHosts ?? parseAllowedLanHosts();
    if (isLocalhostName(host) || isAllowedLanHost(host, allowed)) {
      const wrappedLookup = createPrivateLookup((isOpts ? first.lookup : undefined) || lookup);
      if (isOpts) {
        const nextOpts = { ...first, lookup: wrappedLookup };
        if (isNormalized) {
          // Preserve Node's non-enumerable normalized-args symbol and the
          // original call shape; rebuilding the array makes Socket.connect
          // treat it as a plain options array and ignore the port.
          rawArgs[0] = nextOpts;
          return Reflect.apply(connect, this, args);
        }
        const nextRaw = [nextOpts, ...rawArgs.slice(1)];
        return Reflect.apply(connect, this, nextRaw);
      }
      const nextOpts = { port: Number(first), host: second, lookup: wrappedLookup };
      const cb = typeof third === 'function' ? third : undefined;
      return Reflect.apply(connect, this, cb ? [nextOpts, cb] : [nextOpts]);
    }
    throw new Error('EDWall-3D: only local IPv4 connections are allowed.');
  };
}

// TECTUM_TRUSTED_PROXY_CIDRS is empty by default: forwarding headers are then
// rejected for every client, including loopback and private-network clients.
export function parseTrustedProxyCidrs(raw = typeof process !== 'undefined' ? process.env?.TECTUM_TRUSTED_PROXY_CIDRS : '') {
  const list = new BlockList();
  if (raw == null || raw === '') return list;
  if (typeof raw !== 'string') {
    throw new Error('TECTUM_TRUSTED_PROXY_CIDRS must be a comma- or space-separated list of IPv4/IPv6 addresses or CIDR prefixes.');
  }
  for (const token of raw.split(/[\s,]+/)) {
    if (!token) continue;
    const parts = token.split('/');
    if (parts.length > 2) throw new Error(`Invalid TECTUM_TRUSTED_PROXY_CIDRS entry: ${token}`);
    const bare = parts[0].trim().replace(/^\[|\]$/g, '');
    const originalFamily = isIP(bare);
    const address = normalizeIpAddress(bare);
    const family = isIP(address);
    if (!originalFamily || !family) throw new Error(`Invalid TECTUM_TRUSTED_PROXY_CIDRS entry: ${token}`);
    let prefix = parts.length === 2 ? Number(parts[1]) : (originalFamily === 4 ? 32 : 128);
    if (!Number.isInteger(prefix) || prefix < 0) throw new Error(`Invalid TECTUM_TRUSTED_PROXY_CIDRS prefix: ${token}`);
    if (originalFamily === 6 && family === 4) {
      if (prefix < 96) throw new Error(`Invalid TECTUM_TRUSTED_PROXY_CIDRS prefix: ${token}`);
      prefix -= 96;
    }
    const maximum = family === 4 ? 32 : 128;
    if (prefix > maximum) throw new Error(`Invalid TECTUM_TRUSTED_PROXY_CIDRS prefix: ${token}`);
    list.addSubnet(address, prefix, family === 4 ? 'ipv4' : 'ipv6');
  }
  return list;
}

export function isTrustedProxyAddress(address, trustedProxies) {
  if (!trustedProxies || typeof trustedProxies.check !== 'function') return false;
  const normalized = normalizeIpAddress(address);
  const family = isIP(normalized);
  if (family === 4) return trustedProxies.check(normalized, 'ipv4');
  if (family === 6) return trustedProxies.check(normalized, 'ipv6');
  return false;
}

function headerText(value) {
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : null;
}

function unquote(value) {
  if (!value.startsWith('"')) return value;
  if (value.length < 2 || !value.endsWith('"')) throw new Error('Invalid forwarding header quoting.');
  let result = '';
  for (let i = 1; i < value.length - 1; i++) {
    const ch = value[i];
    if (ch === '\\') {
      i++;
      if (i >= value.length - 1) throw new Error('Invalid forwarding header quoting.');
      result += value[i];
    } else if (ch === '"') {
      throw new Error('Invalid forwarding header quoting.');
    } else result += ch;
  }
  return result;
}

function splitHeaderList(text, delimiter) {
  const parts = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (quoted) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  if (quoted) throw new Error('Invalid forwarding header quoting.');
  parts.push(text.slice(start));
  return parts;
}

function parseHostPort(value, label) {
  const token = unquote(value.trim()).trim();
  if (!token) throw new Error(`Invalid ${label} hop.`);
  let host = token;
  let port;
  if (token.startsWith('[')) {
    const end = token.indexOf(']');
    if (end < 0) throw new Error(`Invalid ${label} hop.`);
    host = token.slice(1, end);
    const rest = token.slice(end + 1);
    if (rest) {
      if (!/^:\d{1,5}$/.test(rest)) throw new Error(`Invalid ${label} hop.`);
      port = rest.slice(1);
    }
  } else {
    const first = token.indexOf(':');
    const last = token.lastIndexOf(':');
    if (first !== -1 && first === last) {
      host = token.slice(0, first);
      port = token.slice(first + 1);
      if (!/^\d{1,5}$/.test(port)) throw new Error(`Invalid ${label} hop.`);
    }
  }
  if (port !== undefined && Number(port) > 65535) throw new Error(`Invalid ${label} hop.`);
  const normalized = normalizeIpAddress(host);
  if (isIP(normalized) === 0) throw new Error(`Invalid ${label} hop.`);
  return normalized;
}

export function parseXForwardedFor(value) {
  const text = headerText(value);
  if (text === null || !text.trim()) throw new Error('Invalid X-Forwarded-For header.');
  const entries = text.split(',');
  if (entries.length > MAX_PROXY_HOPS) throw new Error('Too many hops in X-Forwarded-For header.');
  return entries.map(entry => parseHostPort(entry, 'X-Forwarded-For'));
}

export function parseForwardedChain(value) {
  const text = headerText(value);
  if (text === null || !text.trim()) throw new Error('Invalid Forwarded header.');
  const elements = splitHeaderList(text, ',');
  if (elements.length > MAX_PROXY_HOPS) throw new Error('Too many hops in Forwarded header.');
  const chain = [];
  for (const element of elements) {
    if (!element.trim()) throw new Error('Invalid Forwarded header.');
    let forValue = null;
    for (const part of splitHeaderList(element, ';')) {
      const trimmed = part.trim();
      const equals = trimmed.indexOf('=');
      if (equals <= 0) throw new Error('Invalid Forwarded parameter.');
      const name = trimmed.slice(0, equals).trim().toLowerCase();
      if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Invalid Forwarded parameter.');
      const valueText = unquote(trimmed.slice(equals + 1).trim());
      if (name === 'for') {
        if (forValue !== null) throw new Error('Ambiguous Forwarded header.');
        forValue = valueText;
      }
    }
    if (forValue === null || !forValue.trim()) throw new Error('Invalid Forwarded header.');
    chain.push(parseHostPort(forValue, 'Forwarded'));
  }
  return chain;
}

// Resolve the client address from the actual socket and, only for an explicitly
// trusted proxy, from validated forwarding headers. A local socket alone is
// not proxy trust: forged headers from loopback/private peers are refused.
export function resolveRequestClient({ remoteAddress, headers = {}, trustedProxies = [] } = {}) {
  const remote = normalizeIpAddress(remoteAddress);
  if (!isLocalIPv4(remote) && remote !== '::1') {
    return { ok: false, reason: 'The socket address is not a local IPv4 or loopback address.' };
  }
  const hasXff = headers['x-forwarded-for'] !== undefined;
  const hasForwarded = headers.forwarded !== undefined;
  if (!isTrustedProxyAddress(remote, trustedProxies)) {
    if (hasXff || hasForwarded) {
      return { ok: false, reason: 'Forwarding headers are only accepted from a trusted proxy.' };
    }
    return { ok: true, client: remote, chain: [] };
  }
  let xff = null;
  let forwarded = null;
  try {
    if (hasXff) xff = parseXForwardedFor(headers['x-forwarded-for']);
    if (hasForwarded) forwarded = parseForwardedChain(headers.forwarded);
  } catch (error) {
    return { ok: false, reason: error.message };
  }
  if (xff && forwarded && (xff.length !== forwarded.length || xff.some((value, index) => value !== forwarded[index]))) {
    return { ok: false, reason: 'Ambiguous forwarding chain.' };
  }
  const chain = xff ?? forwarded;
  if (chain) {
    for (const hop of chain) {
      if (!isLocalIPv4(hop) && hop !== '::1') {
        return { ok: false, reason: 'A forwarding hop is not a local IPv4 or loopback address.' };
      }
    }
    return { ok: true, client: chain[0], chain };
  }
  return { ok: true, client: remote, chain: [] };
}
