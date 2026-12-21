// The single browser-side network gateway. Native fetch is invoked only from
// this module; all callers provide purpose and connector identity for the
// egress log. The same decision contract lives in core/network/policy.mjs.
import { NetworkPolicyError, NETWORK_MODES, evaluateNetworkRequest, normalizeNetworkPolicyState } from './policy.mjs';
import { allowlistKey, createAllowlistEntry, normalizeAllowlist } from './allowlist.mjs';

export const NETWORK_PROFILE_PREFIX = 'tectum.network.v1:';
export const NETWORK_EGRESS_LIMIT = 200;
export function networkProfileKey(locationLike = globalThis.location) {
  if (!locationLike) return NETWORK_PROFILE_PREFIX + 'unknown';
  const scope = locationLike.protocol === 'file:' ? 'file:' + (locationLike.pathname || '') : (locationLike.origin || 'null');
  return NETWORK_PROFILE_PREFIX + scope;
}

function emptyState() { return { mode: 'local', allowlist: [], egress: [] }; }

function loadState(storage, key) {
  if (!storage || typeof storage.getItem !== 'function') return emptyState();
  let raw;
  try { raw = JSON.parse(storage.getItem(key) || 'null'); } catch { return emptyState(); }
  if (!raw || typeof raw !== 'object') return emptyState();
  const policy = normalizeNetworkPolicyState(raw);
  const egress = Array.isArray(raw.egress) ? raw.egress.filter((entry) => entry && typeof entry === 'object').slice(-NETWORK_EGRESS_LIMIT) : [];
  return { ...policy, egress };
}

function makeError(code, message, details) {
  return new NetworkPolicyError(code, message || 'EDWall-3D network policy blocked the request.', details);
}

export function createNetworkRuntime(options = {}) {
  const storage = options.storage ?? null;
  const profileKey = options.profileKey ?? networkProfileKey();
  const profileStorageKey = profileKey.startsWith(NETWORK_PROFILE_PREFIX) ? profileKey : NETWORK_PROFILE_PREFIX + profileKey;
  const fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  const clock = typeof options.now === 'function' ? options.now : () => new Date();
  const baseUrl = options.baseUrl ?? (typeof globalThis.location?.href === 'string' ? globalThis.location.href : undefined);
  const applicationOrigins = new Set(options.applicationOrigins ?? []);
  const locked = options.locked === 'local' ? 'local' : null;
  const activeRequests = new Set();
  const subscribers = new Set();
  const secrets = new Map();
  const loaded = loadState(storage, profileStorageKey);
  const state = { mode: locked || loaded.mode, allowlist: loaded.allowlist, egress: loaded.egress };
  if (locked) state.mode = 'local';

  function snapshotEgress() { return state.egress.map((entry) => ({ ...entry })); }
  function snapshotAllowlist() { return state.allowlist.map((entry) => ({ ...entry, key: allowlistKey(entry) })); }
  function persist() {
    if (!storage || typeof storage.setItem !== 'function') return true;
    try {
      storage.setItem(profileStorageKey, JSON.stringify({ version: 1, mode: state.mode, allowlist: state.allowlist, egress: state.egress }));
      return true;
    } catch { return false; }
  }
  function emit() {
    for (const listener of [...subscribers]) { try { listener(); } catch {} }
  }
  function addEgress(entry) {
    state.egress.push(entry);
    if (state.egress.length > NETWORK_EGRESS_LIMIT) state.egress.splice(0, state.egress.length - NETWORK_EGRESS_LIMIT);
    persist();
    emit();
  }
  function abortNoLongerAllowed(nextPolicy) {
    for (const active of [...activeRequests]) {
      const decision = evaluateNetworkRequest(nextPolicy, active.request);
      if (!decision.allowed) {
        active.abortedByPolicy = true;
        active.controller.abort(makeError('NETWORK_REQUEST_ABORTED', 'The request was aborted because the network policy changed.'));
      }
    }
  }
  function applyPolicy(nextPolicy) {
    abortNoLongerAllowed(nextPolicy);
    state.mode = nextPolicy.mode;
    state.allowlist = normalizeAllowlist(nextPolicy.allowlist);
    persist();
    emit();
  }

  function setMode(nextMode) {
    if (!NETWORK_MODES.includes(nextMode)) throw makeError('NETWORK_MODE_INVALID', 'Unknown network mode.');
    if (locked && nextMode !== 'local') throw makeError('NETWORK_MODE_LOCKED', 'Network mode is locked to Local only in this build.');
    if (nextMode === state.mode) return state.mode;
    applyPolicy({ mode: nextMode, allowlist: state.allowlist });
    return state.mode;
  }

  function addAllowlist(input) {
    if (locked) throw makeError('NETWORK_MODE_LOCKED', 'Network mode is locked to Local only in this build.');
    const entry = createAllowlistEntry(input);
    const key = allowlistKey(entry);
    const allowlist = state.allowlist.filter((item) => allowlistKey(item) !== key);
    allowlist.push(entry);
    state.allowlist = normalizeAllowlist(allowlist);
    persist(); emit();
    return { ...entry, key };
  }
  function removeAllowlist(key) {
    if (locked) throw makeError('NETWORK_MODE_LOCKED', 'Network mode is locked to Local only in this build.');
    const next = state.allowlist.filter((entry) => allowlistKey(entry) !== key);
    if (next.length === state.allowlist.length) return false;
    applyPolicy({ mode: state.mode, allowlist: next });
    return true;
  }

  function clearEgress() { state.egress = []; persist(); emit(); }
  function forgetSecrets() { secrets.clear(); emit(); }
  function setSessionSecret(name, value) { if (typeof name === 'string') secrets.set(name, String(value)); }
  function hasSessionSecret(name) { return secrets.has(name); }
  function subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); }
  function getPolicy() { return { mode: state.mode, allowlist: snapshotAllowlist() }; }
  function getAllowlist() { return snapshotAllowlist(); }
  function getEgress() { return snapshotEgress(); }
  function getActiveRequestCount() { return activeRequests.size; }

  function toUrl(input) {
    const raw = typeof input === 'string' || input instanceof URL ? input : input?.url;
    if (!raw) throw makeError('NETWORK_INVALID_URL', 'EDWall-3D: invalid network URL.');
    try { return new URL(raw, baseUrl); }
    catch { throw makeError('NETWORK_INVALID_URL', 'EDWall-3D: invalid network URL.'); }
  }

  function fetchDirect(input, init) {
    if (!fetchImpl) throw makeError('NETWORK_FETCH_UNAVAILABLE', 'Network fetch is unavailable in this environment.');
    return fetchImpl(input, init);
  }

  async function netFetch(input, init = {}) {
    const { purpose, connectorId, ...fetchInit } = init || {};
    const url = toUrl(input);
    if (url.protocol === 'data:' || url.protocol === 'blob:') return fetchDirect(input, fetchInit);
    if (applicationOrigins.has(url.origin)) return fetchDirect(input, fetchInit);
    const method = String(fetchInit.method || (typeof input?.method === 'string' ? input.method : 'GET')).toUpperCase();
    const purposeText = typeof purpose === 'string' ? purpose.trim() : '';
    const consumer = typeof connectorId === 'string' ? connectorId.trim() : '';
    if (!purposeText) {
      const error = makeError('NETWORK_PURPOSE_REQUIRED', 'EDWall-3D: network requests need a purpose.');
      addEgress({ at: clock().toISOString(), origin: url.origin, consumer, purpose: '', method, responseBytes: null, result: 'blocked', code: error.code });
      throw error;
    }
    const request = { url: url.href, method, purpose: purposeText, connectorId: consumer };
    const decision = evaluateNetworkRequest({ mode: state.mode, allowlist: state.allowlist }, request);
    if (!decision.allowed) {
      addEgress({ at: clock().toISOString(), origin: decision.origin || url.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'blocked', code: decision.code });
      throw makeError(decision.code, 'EDWall-3D: the network policy denied this request.', { origin: decision.origin });
    }

    const controller = new AbortController();
    const callerSignal = fetchInit.signal;
    const abortFromCaller = () => controller.abort(callerSignal.reason ?? new DOMException('Aborted', 'AbortError'));
    if (callerSignal) { if (callerSignal.aborted) abortFromCaller(); else callerSignal.addEventListener('abort', abortFromCaller, { once: true }); }
    const active = { controller, request, abortedByPolicy: false };
    activeRequests.add(active);
    const finalInit = { ...fetchInit, method, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal };
    try {
      const response = await fetchDirect(input, finalInit);
      const lengthHeader = response?.headers?.get?.('content-length');
      const size = lengthHeader != null && Number.isFinite(Number(lengthHeader)) ? Number(lengthHeader) : null;
      addEgress({ at: clock().toISOString(), origin: decision.origin, consumer, purpose: purposeText, method, responseBytes: size, result: 'ok', status: response?.status ?? 0 });
      return response;
    } catch (error) {
      if (active.abortedByPolicy) {
        addEgress({ at: clock().toISOString(), origin: decision.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'aborted', code: 'NETWORK_REQUEST_ABORTED' });
        throw makeError('NETWORK_REQUEST_ABORTED', 'The request was aborted because the network policy changed.');
      }
      addEgress({ at: clock().toISOString(), origin: decision.origin, consumer, purpose: purposeText, method, responseBytes: null, result: 'error', code: error?.name || 'NETWORK_ERROR' });
      throw error;
    } finally {
      activeRequests.delete(active);
      try { callerSignal?.removeEventListener('abort', abortFromCaller); } catch {}
    }
  }

  return {
    netFetch, getMode: () => state.mode, getPolicy, getAllowlist, getEgress,
    setMode, addAllowlist, removeAllowlist, clearEgress, subscribe,
    clearSessionSecrets: forgetSecrets, setSessionSecret, hasSessionSecret,
    getActiveRequestCount, profileKey: profileStorageKey,
  };
}
