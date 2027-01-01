import { t } from './i18n.js';
import { wasmResource } from './wasm-resource.js';
import ifcSource from 'web-ifc/web-ifc.wasm?url';

const ifcWasmResource = wasmResource(ifcSource);
let ifcChannel = null;
let ifcWorkerPromise = null;

function loadIfcWorker() {
  ifcWorkerPromise ??= import('./ifc-worker.js?worker&inline').then(module => module.default);
  return ifcWorkerPromise;
}

function createWorkerChannel(onClose) {
  const pending = new Map();
  let seq = 0;
  let closed = false;
  let worker = null;
  let workerReady = null;
  // Blob workers cannot resolve a Vite asset URL against their own location.
  // The page passes the absolute URL so the shared wasm file is fetched and cached.
  const ifcWasmUrl = ifcWasmResource();
  const wasmUrl = typeof window !== 'undefined' && window.location
    ? new URL(ifcWasmUrl, window.location.href).href
    : ifcWasmUrl;

  function close(error = new DOMException(t('workerClient.cancelled'), 'AbortError')) {
    if (closed) return;
    closed = true;
    for (const entry of pending.values()) entry.reject(error);
    pending.clear();
    worker?.terminate();
    worker = null;
    onClose?.();
  }

  function activate(WorkerClass) {
    if (closed) return null;
    const next = new WorkerClass();
    next.onmessage = ({ data: { id, ok, result, error, progress, code, details } }) => {
      const entry = pending.get(id);
      if (!entry) return;
      if (progress) {
        entry.onProgress?.(progress);
        return;
      }
      pending.delete(id);
      if (ok) entry.resolve(result);
      else {
        const failure = new Error(code === 'NAVISWORKS_CONVERSION_REQUIRED'
          ? t('navisworks.conversionHint') : error || t('workerClient.backgroundError'));
        if (code) failure.code = code;
        if (details) failure.details = details;
        entry.reject(failure);
      }
      if (entry.releaseWorker && pending.size === 0) close();
    };
    next.onerror = (err) => close(new Error(err.message || t('workerClient.backgroundFailed')));
    worker = next;
    return next;
  }

  function getWorker() {
    workerReady ??= loadIfcWorker().then(activate, error => {
      close(error);
      throw error;
    });
    return workerReady;
  }

  return {
    call(type, payload, transfer = [], onProgress, releaseWorker = false, signal) {
      if (closed || signal?.aborted) return Promise.reject(new DOMException(t('workerClient.cancelled'), 'AbortError'));
      const id = ++seq;
      const abort = () => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        entry.reject(new DOMException(t('workerClient.loadCancelled'), 'AbortError'));
        if (!pending.size) close();
      };
      signal?.addEventListener('abort', abort, {once:true});
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, onProgress, releaseWorker });
        getWorker().then(next => {
          if (!next || closed || !pending.has(id)) return;
          try {
            next.postMessage({ id, type, wasmUrl, payload }, transfer);
          } catch (error) {
            pending.delete(id);
            reject(error);
          }
        }, error => { if (pending.delete(id)) reject(error); });
      }).finally(() => signal?.removeEventListener('abort', abort));
    },
    close
  };
}

function callWorker(...args) {
  ifcChannel ??= createWorkerChannel(() => { ifcChannel = null; });
  return ifcChannel.call(...args);
}

export async function parseIfcInWorker(source, options = {}, onProgress, signal) {
  const fileSize = source instanceof Blob ? source.size : source.byteLength;
  const transfer = [];
  if (source instanceof ArrayBuffer) transfer.push(source);
  if (options?.attSource instanceof ArrayBuffer) transfer.push(options.attSource);
  return callWorker('mesh', { source, ...options }, transfer, onProgress, fileSize >= 64 * 1024 * 1024, signal);
}

export function auditIfcInWorker({ before, after, tags }) {
  return callWorker('audit', { before, after, tags });
}

export function createNwdSessionWorker() {
  return createWorkerChannel();
}

export function resetIfcWorker() {
  ifcChannel?.close();
}

export function needsNwdSession(source, signal) {
  return callWorker('needsNwdSession', {source}, [], undefined, false, signal);
}

export function fingerprintBuffer(source, signal) {
  return callWorker('fingerprint', {source}, [], undefined, false, signal);
}
