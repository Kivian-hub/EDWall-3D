import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { sqlWasmResource } from './sql-wasm-resource.js';
import { createPortableDatasetPublisher as createPublisher } from '../core/dataset/portable-publisher.mjs';

let defaultSqlPromise = null;

function decodeDataUrlBase64(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function defaultGetSqlJs() {
  if (!defaultSqlPromise) {
    defaultSqlPromise = (async () => {
      const sqlWasmUrl = sqlWasmResource();
      if (typeof sqlWasmUrl === 'string' && sqlWasmUrl.startsWith('data:')) {
        return initSqlJs({ wasmBinary: decodeDataUrlBase64(sqlWasmUrl) });
      }
      return initSqlJs({ locateFile: () => sqlWasmUrl });
    })();
  }
  return defaultSqlPromise;
}

// Browser entry point: same contract, with a lazy sql.js instance by default.
export function createPortableDatasetPublisher(store, options = {}) {
  return createPublisher(store, { getSqlJs: defaultGetSqlJs, ...options });
}
