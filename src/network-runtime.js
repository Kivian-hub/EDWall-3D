// Browser profile-scoped network runtime. The policy itself is UI-agnostic;
// this module only binds it to localStorage, the current page origin and the
// native fetch implementation. Live Demo is locked to Local only.
import { createNetworkRuntime, networkProfileKey } from '../core/network/net-fetch.mjs';

let storage = null;
if (typeof window !== 'undefined') {
  try { storage = window.localStorage; } catch { storage = null; }
}

const locationLike = typeof window !== 'undefined' ? window.location : undefined;
const applicationOrigins = locationLike && locationLike.origin && locationLike.origin !== 'null' ? [locationLike.origin] : [];
const demoLocked = typeof window !== 'undefined' && window.__TECTUM_DEMO__ === true;

export const networkRuntime = createNetworkRuntime({
  storage,
  profileKey: locationLike ? networkProfileKey(locationLike) : 'server',
  baseUrl: locationLike?.href,
  applicationOrigins,
  locked: demoLocked ? 'local' : null,
});

if (typeof window !== 'undefined') window.__TECTUM_NETWORK__ = networkRuntime;

export function netFetch(input, init) {
  return networkRuntime.netFetch(input, init);
}
