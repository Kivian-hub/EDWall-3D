import { NetworkPolicyError } from './errors.mjs';

const SCOPES = new Set(['lan', 'internet']);

export function isPrivateIPv4Literal(host) {
  if (typeof host !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(host)) return false;
  const parts = host.split('.').map(Number);
  if (parts.some((part) => part > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isIPv4Literal(host) {
  if (typeof host !== 'string') return false;
  if (!/^\d+(?:\.\d+){3}$/.test(host)) return false;
  return host.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
}

export function normalizeOrigin(value) {
  let url;
  try { url = new URL(String(value).trim()); }
  catch { throw new NetworkPolicyError('NETWORK_INVALID_URL', 'Tectum 3D: invalid network URL.', { value: String(value) }); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NetworkPolicyError('NETWORK_UNSUPPORTED_SCHEME', 'Tectum 3D: only HTTP(S) network URLs are allowed.');
  }
  if (url.username || url.password) {
    throw new NetworkPolicyError('NETWORK_CREDENTIALS_NOT_ALLOWED', 'Tectum 3D: credentials in network URLs are not allowed.');
  }
  const host = url.hostname.toLowerCase();
  if (!host || host.includes('*') || host.includes('..') || /[\s\\]/.test(host)) {
    throw new NetworkPolicyError('NETWORK_INVALID_HOST', 'Tectum 3D: invalid network host.');
  }
  const scheme = url.protocol.slice(0, -1);
  const port = url.port ? Number(url.port) : (scheme === 'https' ? 443 : 80);
  return { origin: url.origin, scheme, host, port };
}

function requiredText(value, code, message) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new NetworkPolicyError(code, message);
  return text;
}

export function createAllowlistEntry(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const { origin, scheme, host, port } = normalizeOrigin(raw.url ?? raw.origin);
  const scope = raw.scope;
  if (!SCOPES.has(scope)) {
    throw new NetworkPolicyError('NETWORK_SCOPE_INVALID', 'Tectum 3D: allowlist scope must be lan or internet.');
  }
  const consumer = requiredText(raw.consumer, 'NETWORK_CONSUMER_REQUIRED', 'Tectum 3D: an allowlist entry needs a consumer.');
  if (scope === 'internet' && scheme !== 'https') {
    throw new NetworkPolicyError('NETWORK_HTTPS_REQUIRED', 'Tectum 3D: approved internet origins must use HTTPS.');
  }
  if (scope === 'lan' && isIPv4Literal(host) && !isPrivateIPv4Literal(host)) {
    throw new NetworkPolicyError('NETWORK_PRIVATE_ORIGIN_REQUIRED', 'Tectum 3D: Local network origins must be private IPv4 or explicitly approved hostnames.');
  }
  if (scope === 'internet' && (host === 'localhost' || isPrivateIPv4Literal(host))) {
    throw new NetworkPolicyError('NETWORK_PRIVATE_ORIGIN_REQUIRED', 'Tectum 3D: private origins use the Local network scope, not the internet scope.');
  }
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : origin;
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  const addedAt = raw.addedAt == null ? new Date().toISOString() : String(raw.addedAt);
  return Object.freeze({ origin, scheme, host, port, scope, label, consumer, addedAt, reason });
}

export function allowlistKey(entry) {
  return [entry.scope, entry.origin, entry.consumer].join('|');
}

export function normalizeAllowlistEntry(raw) {
  try { return createAllowlistEntry(raw); } catch { return null; }
}

export function normalizeAllowlist(raw) {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map();
  for (const entry of raw) {
    const normalized = normalizeAllowlistEntry(entry);
    if (normalized) byKey.set(allowlistKey(normalized), normalized);
  }
  return [...byKey.values()];
}

export function addAllowlistEntry(policy, rawEntry) {
  const entry = rawEntry && rawEntry.origin ? normalizeAllowlistEntry(rawEntry) : createAllowlistEntry(rawEntry);
  if (!entry) throw new NetworkPolicyError('NETWORK_ALLOWLIST_ENTRY_INVALID', 'Tectum 3D: invalid allowlist entry.');
  const allowlist = Array.isArray(policy?.allowlist) ? policy.allowlist.filter((item) => allowlistKey(item) !== allowlistKey(entry)) : [];
  allowlist.push(entry);
  return { ...policy, mode: policy?.mode ?? 'local', allowlist };
}

export function removeAllowlistEntry(policy, key) {
  return { ...policy, allowlist: (policy?.allowlist ?? []).filter((entry) => allowlistKey(entry) !== key) };
}
