// Server-side snapshot access guard. It reads the local access policy on every
// request (so grants can be revoked or expired without restarting), resolves
// the Metabase session cookie to an exact local Metabase user through the
// local-only gateway, and authorizes the requested snapshot/project/revision.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localFilePath, localOrigin, parseAllowedLanHosts } from './local-policy.mjs';
import { createLocalFetch } from './local-fetch.mjs';
import { authorizeSnapshotAccess, parseSnapshotAccessPolicy } from '../core/snapshot/access.mjs';
import { sha256Hex } from '../core/sha256.mjs';

const MAX_CACHE_ENTRIES = 500;

function readCookieHeader(request, name) {
  const raw = request.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

function failure(status, code, error) {
  return { allowed: false, status, code, error };
}

export function createSnapshotAccessGuard({
  accessFile,
  metabaseUrl,
  sessionCookie = 'metabase.SESSION',
  cacheTtlMs = 0,
  localFetch,
  allowedHosts = parseAllowedLanHosts(),
  now = Date.now
} = {}) {
  if (!accessFile) throw new Error('Snapshot access guard requires an access policy file.');
  const policyPath = resolve(localFilePath(accessFile));
  let identityBase;
  if (metabaseUrl) identityBase = localOrigin(metabaseUrl, { allowedHosts });
  const request = localFetch ?? createLocalFetch({ allowedHosts });
  const ttlMs = Number.isFinite(cacheTtlMs) && cacheTtlMs > 0 ? cacheTtlMs : 0;
  const cache = new Map();
  const inFlight = new Map();

  async function readPolicy() {
    let raw;
    try { raw = await readFile(policyPath, 'utf8'); }
    catch { return null; }
    let parsed;
    try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch { return null; }
    try { return parseSnapshotAccessPolicy(parsed); }
    catch { return null; }
  }

  async function verifyMetabaseSession(session) {
    if (!identityBase) return { status: 401, code: 'SNAPSHOT_ACCESS_IDENTITY', error: 'Snapshot access requires a local Metabase session.' };
    const key = sha256Hex(session);
    const current = now();
    if (ttlMs > 0) {
      const cached = cache.get(key);
      if (cached && cached.expiresAt > current) return { user: cached.user };
      if (cached) cache.delete(key);
    }
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = (async () => {
      try {
        const response = await request(identityBase + '/api/user/current', {
          signal: AbortSignal.timeout(6000),
          redirect: 'error',
          headers: { 'X-Metabase-Session': session }
        });
        if (!response.ok) {
          if (response.status === 401) return { status: 401, code: 'SNAPSHOT_ACCESS_IDENTITY', error: 'The snapshot access session is invalid.' };
          if (response.status >= 500) return { status: 503, code: 'SNAPSHOT_ACCESS_UNAVAILABLE', error: 'The local identity provider is unavailable.' };
          return { status: 403, code: 'SNAPSHOT_ACCESS_IDENTITY', error: 'The snapshot access session is not authorized.' };
        }
        let user;
        try { user = await response.json(); }
        catch { return { status: 403, code: 'SNAPSHOT_ACCESS_IDENTITY', error: 'The local identity provider returned an invalid user.' }; }
        const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
        if (!email) return { status: 403, code: 'SNAPSHOT_ACCESS_IDENTITY', error: 'The local identity provider returned an invalid user.' };
        if (ttlMs > 0) {
          if (cache.size >= MAX_CACHE_ENTRIES) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey !== undefined) cache.delete(oldestKey);
          }
          cache.set(key, { expiresAt: now() + ttlMs, user: email });
        }
        return { user: email };
      } catch {
        return { status: 503, code: 'SNAPSHOT_ACCESS_UNAVAILABLE', error: 'The local identity provider is unavailable.' };
      }
    })().finally(() => { inFlight.delete(key); });
    inFlight.set(key, pending);
    return pending;
  }

  async function authorize({ request: httpRequest, snapshotId, revision, localOwnerEligible = false }) {
    const policy = await readPolicy();
    if (!policy) return failure(503, 'SNAPSHOT_ACCESS_UNAVAILABLE', 'Snapshot access policy is unavailable.');
    let user;
    const session = readCookieHeader(httpRequest, sessionCookie);
    if (session) {
      const identity = await verifyMetabaseSession(session);
      if (identity.status) return failure(identity.status, identity.code, identity.error);
      user = identity.user;
    } else if (localOwnerEligible && policy.localOwner === 'allow') {
      user = 'local-owner';
    } else {
      return failure(401, 'SNAPSHOT_ACCESS_AUTH_REQUIRED', 'Snapshot access requires an authorized local session.');
    }
    const decision = authorizeSnapshotAccess(policy, { user, snapshotId, revision, now: now() });
    if (!decision.allowed) return failure(403, 'SNAPSHOT_ACCESS_DENIED', 'Snapshot access is not granted for this user, project or revision.');
    return { allowed: true, user: decision.principal, project: decision.project };
  }

  return { policyPath, authorize };
}
