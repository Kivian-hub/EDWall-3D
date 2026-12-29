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

// A fresh intent belongs to one submission. Retry only when the server
// advertised support, and only with a reusable body and the original key.
let supportsIntentReplay = false;

async function sendToServer(target, options, path) {
  const method = (options.method || 'GET').toUpperCase();
  const attachment = /^\/api\/models\/\d+\/att$/.test(path);
  const eligible = method === 'POST' && (attachment ||
    ['/api/projects','/api/models','/api/collab/proposals'].includes(path))
    || method === 'DELETE' && attachment;
  const reusable = options.body == null || typeof options.body === 'string' || options.body instanceof Blob;
  const protectedRequest = eligible && reusable && supportsIntentReplay && globalThis.crypto?.getRandomValues;
  if (protectedRequest) {
    const headers = new Headers(options.headers);
    if (!headers.has('Idempotency-Key')) {
      let provided;
      if (typeof options.body === 'string') {
        try { provided = JSON.parse(options.body)?.idempotencyKey; } catch { /* Validated by the server. */ }
      }
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      headers.set('Idempotency-Key', provided ?? Array.from(bytes, n => n.toString(16).padStart(2, '0')).join(''));
    }
    options = {...options, headers};
  }
  async function send() {
    const reply = await netFetch(target, options);
    if (reply.headers.get('X-EDWall-Request-Keys') === '1') supportsIntentReplay = true;
    // Read the small receipt completely, even if the connection dropped
    // after the HTTP status and before the last bytes of the response.
    if (protectedRequest && reply.ok) await reply.clone().json();
    return reply;
  }
  try { return await send(); }
  catch (error) {
    if (!protectedRequest || options.signal?.aborted || error.name === 'AbortError') throw error;
    try { return await send(); }
    catch (failure) {
      if (options.signal?.aborted || failure.name === 'AbortError') throw failure;
      throw Object.assign(new Error(t('transport.checkSaved'), {cause:failure}), {code:attachment ? 'ATT_UNCONFIRMED' : 'SAVE_UNCONFIRMED'});
    }
  }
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
  return sendToServer(target, { ...options, purpose: options.purpose ?? 'app-api', connectorId: options.connectorId ?? 'app', redirect: 'error', mode: 'same-origin' }, urlStr);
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

// Keep large source reads in browser-managed Blob storage. Every range is
// authorized separately and belongs to the same server file. Do not assemble
// a multi-gigabyte ArrayBuffer, including when the project is reopened.
const SOURCE_PART_BYTES = 32 * 1024 * 1024;

export async function readModelSource(url, size, { read = apiFetch, signal, progress } = {}) {
  const ranged = Number.isSafeInteger(size) && size > SOURCE_PART_BYTES && !isPortableMode()
    && /\/api\/models\/[1-9]\d*\/(?:file|att)$/.test(url);
  try {
    return await readSourceParts(url, size, read, signal, progress, ranged);
  } catch (error) {
    if (!ranged || signal?.aborted || error.name === 'AbortError' ||
        error.code === 'access' || error.code === 'MODEL_SOURCE_CHANGED') throw error;
    // The browser can fail while receiving data or while allocating temporary
    // storage, especially in a private window. Do not guess which one failed.
    throw Object.assign(new Error(t('support.modelTransfer'), {cause:error}), {code:'MODEL_DOWNLOAD_FAILED'});
  }
}

async function readSourceParts(url, size, read, signal, progress, ranged) {
  const parts = [];
  let offset = 0, tag, response;
  function changed() {
    return Object.assign(new Error(t('support.modelChanged')), { code:'MODEL_SOURCE_CHANGED' });
  }
  do {
    signal?.throwIfAborted();
    const end = Math.min(size - 1, offset + SOURCE_PART_BYTES - 1);
    const headers = ranged ? { Range:`bytes=${offset}-${end}`, ...(tag ? { 'If-Match':tag } : {}) } : undefined;
    const part = await read(url, {signal, headers});
    if (part.status === 401 || part.status === 403) {
      await part.body?.cancel();
      throw Object.assign(new Error(t('support.modelAccess')), { code:'access' });
    }
    if (!response && part.status !== 206 && part.status !== 412 && part.status !== 416) {
      // Portable hands back the File itself. Older servers may ignore Range.
      if (!part.ok) return { response:part };
      const source = await part.blob();
      if (ranged && source.size !== size) throw changed();
      return { response:part, source };
    }
    response ??= part;
    tag ??= part.headers.get('ETag');
    if (!ranged || part.status !== 206 || !tag || part.headers.get('ETag') !== tag ||
        part.headers.get('Content-Range') !== `bytes ${offset}-${end}/${size}`) {
      await part.body?.cancel();
      throw changed();
    }
    const blob = await part.blob();
    if (blob.size !== end - offset + 1) throw changed();
    parts.push(blob);
    offset = end + 1;
    progress?.(Math.floor(offset / size * 100));
  } while (offset < size);
  return { response, source:new Blob(parts, { type:'application/octet-stream' }) };
}
