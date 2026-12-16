import { Worker } from 'node:worker_threads';
import { tryFastInterpret } from '../core/dataset/query-rules.mjs';

export const localModelName = 'Qwen3-0.6B';

export function localQueryModel() {
  let worker;
  let nextId = 0;
  let loaded = false;
  let warming = false;
  const pending = new Map();
  const cache = new Map();

  function disconnect(current, cause) {
    if (current !== worker) return;
    worker = undefined;
    loaded = false;
    warming = false;
    for (const entry of pending.values()) {
      clearTimeout(entry.timeout);
      entry.reject(cause);
    }
    pending.clear();
  }

  function connect() {
    const current = new Worker(new URL('./ai-search-worker.mjs', import.meta.url));
    worker = current;
    current.on('message', ({ id, text, error }) => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      clearTimeout(entry.timeout);
      if (error) entry.reject(new Error(error));
      else {
        loaded = true;
        entry.resolve(text);
      }
    });
    current.on('error', (error) => disconnect(current, error));
    current.on('exit', () => disconnect(current, new Error('Рабочий поток модели завершился.')));
    return current;
  }

  function invokeWorker(query) {
    if (pending.size >= 4) return Promise.reject(new Error('Очередь запросов к модели заполнена.'));
    const current = worker ?? connect();
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        disconnect(current, new Error('Модель не уложилась в отведённое время.'));
        void current.terminate();
      }, 45000);
      pending.set(id, { resolve, reject, timeout });
      current.postMessage({ id, query });
    });
  }

  return {
    async interpret(query) {
      const key = query.trim().toLocaleLowerCase('ru');
      if (cache.has(key)) return cache.get(key);
      const fast = tryFastInterpret(query);
      if (fast) {
        cache.set(key, fast);
        return fast;
      }
      const text = await invokeWorker(query);
      if (cache.size >= 120) cache.delete(cache.keys().next().value);
      cache.set(key, text);
      return text;
    },
    warmup() {
      if (loaded || warming) return Promise.resolve({ loaded, warming });
      warming = true;
      return invokeWorker('оборудование')
        .then(() => ({ loaded: true, warming: false }))
        .catch(() => ({ loaded: false, warming: false }))
        .finally(() => { warming = false; });
    },
    status() {
      return { model: localModelName, loaded, warming, cachedQueries: cache.size };
    },
    close() {
      if (!worker) return;
      const current = worker;
      disconnect(current, new Error('Kladis 3D завершает работу.'));
      void current.terminate();
    }
  };
}
