import { textT as t } from './text-i18n.js';
import { netFetch } from './network-runtime.js';

let localHandler = null;

export const projectPrefix = typeof window === 'undefined' ? '' :
  window.location.pathname.match(/^\/projects\/[a-z0-9-]{1,40}(?=\/|$)/)?.[0] || '';

export function isPortableMode() {
  if (typeof window === 'undefined') return false;
  if (window.__PORTABLE_MODE__ === true) return true;
  if (window.location.protocol === 'file:') return true;
  try {
    if (new URLSearchParams(window.location.search).get('local') === '1') return true;
  } catch {}
  return false;
}

export function registerLocalHandler(fn) {
  localHandler = fn;
}

export function hasLocalHandler() {
  return typeof localHandler === 'function';
}

function makeResponse(res) {
  const status = res?.status ?? 200;
  const ok = status >= 200 && status < 300;
  const headersMap = new Map();
  if (res?.modelRevision) headersMap.set('x-tectum-model-revision', res.modelRevision);
  if (res?.modelFilename) headersMap.set('x-tectum-model-filename', res.modelFilename);
  if (res?.contentType) headersMap.set('content-type', res.contentType);
  else if (res?.json !== undefined) headersMap.set('content-type', 'application/json; charset=utf-8');
  if (res?.filename) {
    headersMap.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(res.filename)}`);
  }

  return {
    ok,
    status,
    headers: {
      get: (name) => headersMap.get(String(name).toLowerCase()) ?? null
    },
    async json() {
      if (res?.json !== undefined) return res.json;
      if (res?.bytes) return JSON.parse(new TextDecoder().decode(res.bytes));
      return {};
    },
    async text() {
      if (res?.text !== undefined) return res.text;
      if (res?.json !== undefined) return JSON.stringify(res.json);
      if (res?.bytes) return new TextDecoder().decode(res.bytes);
      return '';
    },
    async arrayBuffer() {
      if (res?.bytes) {
        const u8 = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
        return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      }
      if (res?.blob) return res.blob.arrayBuffer();
      return new TextEncoder().encode(JSON.stringify(res?.json ?? {})).buffer;
    },
    async blob() {
      if (res?.blob) return res.blob;
      const type = res?.contentType || 'application/octet-stream';
      if (res?.bytes) return new Blob([res.bytes], { type });
      return new Blob([JSON.stringify(res?.json ?? {})], { type: 'application/json' });
    }
  };
}

export async function apiFetch(input, options = {}) {
  const urlStr = typeof input === 'string' ? input : input?.url || String(input);
  // Data URLs or blob URLs always go through native fetch
  if (/^(data:|blob:)/i.test(urlStr)) {
    return netFetch(input, options);
  }
  if (isPortableMode() && localHandler && (urlStr.startsWith('/api/') || urlStr === '/model.ifc' || urlStr.startsWith('local-model://'))) {
    const parsed = urlStr.startsWith('local-model://')
      ? { pathname: urlStr, searchParams: new URLSearchParams() }
      : new URL(urlStr, 'http://local.portal');
    const method = (options.method || 'GET').toUpperCase();
    let body = options.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch {}
    }
    const headers = {};
    if (options.headers) {
      if (options.headers instanceof Headers) {
        for (const [k, v] of options.headers.entries()) headers[k.toLowerCase()] = v;
      } else {
        for (const [k, v] of Object.entries(options.headers)) headers[k.toLowerCase()] = v;
      }
    }
    const result = await localHandler({
      method,
      pathname: parsed.pathname,
      searchParams: parsed.searchParams,
      body,
      headers,
      rawBody: options.body
    });
    return makeResponse(result);
  }
  const scoped = projectPrefix && typeof input === 'string' && input.startsWith('/api/') && input !== '/api/projects';
  const target = scoped ? projectPrefix + input : input;
  const url = new URL(typeof target === 'string' ? target : urlStr, location.href);
  if (location.protocol === 'file:' || url.origin !== location.origin) throw new Error(t('transport.networkForbidden'));
  return netFetch(target, { ...options, purpose: options.purpose ?? 'app-api', connectorId: options.connectorId ?? 'app', redirect: 'error', mode: 'same-origin' });
}

export async function apiRead(path, options) {
  const response = await apiFetch(path, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || t('transport.dataUnavailable'));
  }
  return response.json();
}

export function apiWrite(path, method, value) {
  return apiRead(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  });
}
