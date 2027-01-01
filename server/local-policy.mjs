import './env-compat.mjs';
// Shared by Node, the web client and the standalone HTML.
// Numeric private IPv4 is the default; hostnames require explicit opt-in via TECTUM_ALLOWED_LAN_HOSTS.
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function parseAllowedLanHosts(raw = typeof process !== 'undefined' ? process.env?.TECTUM_ALLOWED_LAN_HOSTS : '') {
  const allowed = new Set();
  if (raw == null || raw === '') return allowed;
  if (typeof raw !== 'string') throw new Error('TECTUM_ALLOWED_LAN_HOSTS must be a comma- or space-separated hostname list.');
  for (const token of raw.split(/[\s,]+/)) {
    const entry = token.trim().toLowerCase();
    if (!entry) continue;
    if (/^\d+(?:\.\d+)*$/.test(entry) || !HOSTNAME_RE.test(entry) || entry.length > 253) {
      throw new Error(`Invalid host name in TECTUM_ALLOWED_LAN_HOSTS: ${token}`);
    }
    allowed.add(entry);
  }
  return allowed;
}

export function isAllowedLanHost(host, allowed) {
  return typeof host === 'string' && Boolean(allowed) && allowed.size > 0 && allowed.has(host.toLowerCase());
}

export function isIPv4Address(host) {
  if (typeof host !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(host)) return false;
  const parts = host.split('.').map(Number);
  return !parts.some(n => n > 255);
}

export function isLocalIPv4(host) {
  if (!isIPv4Address(host)) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

// Normalize the forms Node and proxies use for the same client address:
// brackets, IPv6 zones and the IPv4-mapped IPv6 prefix (::ffff:127.0.0.1).
// Classification always happens on the normalized value.
export function normalizeIpAddress(address) {
  if (typeof address !== 'string') return '';
  let host = address.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const zone = host.indexOf('%');
  if (zone !== -1) host = host.slice(0, zone);
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host);
  if (dotted && isIPv4Address(dotted[1])) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (hex) {
    const high = parseInt(hex[1], 16);
    const low = parseInt(hex[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  return host;
}

export function isLocalSocketAddress(address) {
  const host = normalizeIpAddress(address);
  return isLocalIPv4(host) || host === '::1';
}

export function isLocalhostName(host) {
  return typeof host === 'string' && host.toLowerCase() === 'localhost';
}

// Explicit listener host. The default stays loopback; wildcard binding is a
// conscious opt-in for a container or another trusted local deployment.
export function parseLocalListenHost(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '127.0.0.1';
  if (isLocalhostName(value)) return '127.0.0.1';
  const host = normalizeIpAddress(value);
  if (host === '0.0.0.0' || isLocalIPv4(host) || host === '::1') return host;
  throw new Error('TECTUM_VIEWER_HOST must be 127.0.0.1, 0.0.0.0, ::1 or a private IPv4 address.');
}

export function isLocalHttpUrl(value, { allowedHosts = parseAllowedLanHosts() } = {}) {
  if (typeof value !== 'string' || /[\\\x00-\x20]/.test(value)) return false;
  const ipv4Match = /^https?:\/\/([\d.]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (ipv4Match) {
    if (!isLocalIPv4(ipv4Match[1])) return false;
    try { return new URL(value).hostname === ipv4Match[1]; } catch { return false; }
  }
  const hostMatch = /^https?:\/\/([a-z0-9.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (!hostMatch) return false;
  const candidate = hostMatch[1].toLowerCase();
  if (!isLocalhostName(candidate) && !isAllowedLanHost(candidate, allowedHosts)) return false;
  try { return new URL(value).hostname === candidate; } catch { return false; }
}

export function localOrigin(value, { allowedHosts = parseAllowedLanHosts() } = {}) {
  if (isLocalHttpUrl(value, { allowedHosts }) && /^https?:\/\/[^/?#]+\/?$/i.test(value)) return new URL(value).origin;
  throw new Error('Use a local IPv4 HTTP(S) address (or an allowed TECTUM_ALLOWED_LAN_HOSTS name) without a path, password or query.');
}

export function isPortalPath(path) {
  return typeof path === 'string' && /^\/(?!\/)/.test(path) && !/[\\\x00-\x1f]/.test(path);
}

export function localFilePath(path) {
  if (typeof path !== 'string' || /^[\\/]{2}/.test(path.trim()) || /^[a-z][\w+.-]+:\/\//i.test(path.trim())) {
    throw new Error('Use a local path without a URL or network name.');
  }
  return path;
}

export function portalCsp({ portable = false, embedded = false, pdfPreview = false, networkPolicy } = {}) {
  const destinations = new Set();
  for (const entry of networkPolicy?.allowlist ?? []) {
    if (networkPolicy.mode !== 'internet' && !(networkPolicy.mode === 'lan' && entry.scope === 'lan')) continue;
    // Use only normalized, literal server origins, never raw configuration text.
    if (/^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(entry.origin)) destinations.add(entry.origin);
  }
  const connections = portable ? ' https: http:' : [...destinations].map(origin => ' ' + origin).join('');
  const server = portable ? '' : " 'self'";
  return [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
    "script-src" + server + (portable || embedded ? " 'unsafe-inline'" : '') + " 'wasm-unsafe-eval' blob: data:",
    "style-src" + server + " 'unsafe-inline'", "worker-src" + server + " blob: data:",
    // D13 variant B: CSP is fixed in the single Portable file and therefore
    // cannot express the JS policy. The JS gateway is the boundary; image,
    // script, style and worker destinations remain restricted here.
    "connect-src" + server + connections + " blob: data:", "img-src" + server + " blob: data:",
    "font-src" + server + " data:", "media-src" + server + " blob: data:",
    ...(portable ? [] : ["manifest-src 'self'"]),
    ...(pdfPreview ? ["frame-src" + server + " blob:"] : portable ? [] : ["frame-src 'self'"])
  ].join('; ');
}
