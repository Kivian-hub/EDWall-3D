import { normalizeAllowlist, isPrivateIPv4Literal } from './allowlist.mjs';
import { NetworkPolicyError } from './errors.mjs';

export const NETWORK_MODES = Object.freeze(['local', 'lan', 'internet']);
export const DEFAULT_NETWORK_MODE = 'local';
export { NetworkPolicyError, isPrivateIPv4Literal };

export function normalizeNetworkPolicyState(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const mode = NETWORK_MODES.includes(source.mode) ? source.mode : DEFAULT_NETWORK_MODE;
  return { mode, allowlist: normalizeAllowlist(source.allowlist) };
}

function parseHttpUrl(value) {
  let url;
  try { url = value instanceof URL ? value : new URL(String(value)); }
  catch { throw new NetworkPolicyError('NETWORK_INVALID_URL', 'EDWall-3D: invalid network URL.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NetworkPolicyError('NETWORK_UNSUPPORTED_SCHEME', 'EDWall-3D: only HTTP(S) network URLs are allowed.');
  }
  if (url.username || url.password) {
    throw new NetworkPolicyError('NETWORK_CREDENTIALS_NOT_ALLOWED', 'EDWall-3D: credentials in network URLs are not allowed.');
  }
  if (!url.hostname) throw new NetworkPolicyError('NETWORK_INVALID_HOST', 'EDWall-3D: invalid network host.');
  return url;
}

function deny(code, origin = null, mode = null) {
  return { allowed: false, code, origin, mode };
}

// Returns the single allow/deny decision for a request. Callers must ask this
// function before every network attempt; Node adapters additionally revalidate
// DNS answers and redirects. A wider mode includes explicitly approved origins
// from narrower scopes (internet includes approved LAN origins).
export function evaluateNetworkRequest(policy, request = {}) {
  const state = normalizeNetworkPolicyState(policy);
  let url;
  try { url = parseHttpUrl(request.url); }
  catch (error) { return deny(error.code || 'NETWORK_INVALID_URL'); }
  const origin = url.origin;
  if (state.mode === 'local') return deny('NETWORK_LOCAL_ONLY', origin, state.mode);
  const consumer = typeof request.connectorId === 'string' ? request.connectorId.trim() : '';
  const method = String(request.method || 'GET').toUpperCase();
  const scopes = state.mode === 'internet' ? new Set(['lan', 'internet']) : new Set(['lan']);
  let entry = (state.allowlist || []).find((candidate) => candidate.origin === origin
    && candidate.consumer === consumer && scopes.has(candidate.scope));
  if (state.mode === 'internet' && url.protocol !== 'https:') {
    // Internet mode is wider: explicitly approved LAN origins remain usable,
    // while any other HTTP URL still needs HTTPS approval.
    const lan = (state.allowlist || []).find((candidate) => candidate.origin === origin
      && candidate.consumer === consumer && candidate.scope === 'lan');
    if (!lan) return deny('NETWORK_HTTPS_REQUIRED', origin, state.mode);
    entry = lan;
  }
  if (!entry) return deny('NETWORK_ORIGIN_NOT_APPROVED', origin, state.mode);
  if (state.mode === 'internet' && method !== 'GET' && method !== 'HEAD') {
    return deny('NETWORK_READ_ONLY_REQUIRED', origin, state.mode);
  }
  return { allowed: true, code: 'NETWORK_ALLOWED', origin, mode: state.mode, scope: entry.scope, consumer: entry.consumer, entry };
}
