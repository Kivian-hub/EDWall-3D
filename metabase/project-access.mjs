import { localOrigin, parseAllowedLanHosts } from '../server/local-policy.mjs';
import { sha256Hex } from '../core/sha256.mjs';

const MAX_CACHE_ENTRIES = 500;

// One viewer process serves one explicitly chosen project. Recheck membership
// with a short-lived 200-only cache + in-flight dedup per hashed session cookie.
export function projectAccess({
  origin,
  metabase,
  cardId,
  request,
  allowedHosts = parseAllowedLanHosts(),
  cacheTtlMs = 15_000,
  now = Date.now
}) {
  const local = new URL(localOrigin(origin, { allowedHosts })).hostname === '127.0.0.1';
  const base = localOrigin(metabase, { allowedHosts });
  if (!cardId && local) return async headers => headers['x-forwarded-for'] ? 403 : 200;
  if (!/^[1-9]\d*$/.test(cardId || '') || !Number.isSafeInteger(Number(cardId))) {
    throw Error('Set TECTUM_MB_ACCESS_CARD_ID to a restricted project question in Metabase.');
  }
  if (!local && !origin.startsWith('https://')) throw Error('A LAN viewer requires a local HTTPS reverse proxy.');
  if (typeof request !== 'function') throw new Error('projectAccess requires an explicit request gateway.');

  const ttlMs = Number.isFinite(cacheTtlMs) && cacheTtlMs > 0 ? cacheTtlMs : 0;
  const cache = new Map();
  const inFlight = new Map();

  async function verifySession(session) {
    try {
      const response = await request(base + '/api/card/' + cardId, {
        signal: AbortSignal.timeout(6000),
        headers: { 'X-Metabase-Session': session }
      });
      if (!response.ok) return response.status === 401 ? 401 : 403;
      const card = await response.json();
      return card.id === Number(cardId) && card.archived === false ? 200 : 403;
    } catch {
      return 503;
    }
  }

  return async headers => {
    const session = /(?:^|;\s*)metabase\.SESSION=([^;\s]+)/.exec(headers.cookie || '')?.[1];
    if (!session) return 401;

    const key = sha256Hex(session);
    const current = now();
    if (ttlMs > 0) {
      const expiresAt = cache.get(key);
      if (expiresAt > current) return 200;
      if (expiresAt !== undefined) cache.delete(key);
    }

    if (inFlight.has(key)) return inFlight.get(key);

    const pending = verifySession(session).then((status) => {
      if (status === 200 && ttlMs > 0) {
        if (cache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
        cache.set(key, now() + ttlMs);
      }
      return status;
    }).finally(() => {
      inFlight.delete(key);
    });

    inFlight.set(key, pending);
    return pending;
  };
}
