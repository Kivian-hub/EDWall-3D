import ifcWasmUrl from 'web-ifc/web-ifc.wasm?url';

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
  const wasmUrl = typeof window !== 'undefined' && window.location
    ? new URL(ifcWasmUrl, window.location.href).href
    : ifcWasmUrl;

  function close(error = new DOMException('Операция отменена.', 'AbortError')) {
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
    next.onmessage = ({ data: { id, ok, result, error, progress } }) => {
      const entry = pending.get(id);
      if (!entry) return;
      if (progress) {
        entry.onProgress?.(progress);
        return;
      }
      pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'Ошибка фонового потока модели.'));
      if (entry.releaseWorker && pending.size === 0) close();
    };
    next.onerror = (err) => close(new Error(err.message || 'Сбой фонового потока модели.'));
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
      if (closed || signal?.aborted) return Promise.reject(new DOMException('Операция отменена.', 'AbortError'));
      const id = ++seq;
      const abort = () => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        entry.reject(new DOMException('Загрузка отменена.', 'AbortError'));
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

export function fingerprintBuffer(source, signal) {
  return callWorker('fingerprint', {source}, [], undefined, false, signal);
}
