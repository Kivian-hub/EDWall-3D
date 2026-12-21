// Autosave shadow database for Portable HTML.
//
// The catalog keeps its synchronous sql.js connection on the main thread, so
// every mutation is mirrored here in the same order. Prepared-statement reads
// never leave the main thread. Only the expensive snapshot export
// (PRAGMA quick_check + sqlite3 backup) runs in this worker, and the reply is
// compared byte for byte with the main connection by the browser tests.
import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { installSqlClock } from '../core/db/sql-clock.mjs';
import { SQLITE_EXPORT_STATE_SQL } from '../core/db/sqlite-export-state.mjs';

let db = null;
let clock = null;
let failed = false;
let chain = Promise.resolve();
let checkStatement = null;
let stateStatement = null;
const runStatements = new Map();

function decodeDataUrlBase64(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function initSql(wasmUrl) {
  if (typeof wasmUrl === 'string' && wasmUrl.startsWith('data:')) {
    return initSqlJs({ wasmBinary: decodeDataUrlBase64(wasmUrl) });
  }
  if (typeof wasmUrl !== 'string' || !wasmUrl) {
    throw new Error('The autosave worker has no sql-wasm-browser.wasm URL.');
  }
  return initSqlJs({ locateFile: () => wasmUrl });
}

async function handle(data) {
  if (failed) return;
  if (data.type === 'init') {
    const SQL = await initSql(data.wasmUrl);
    db = openSqlJsDatabase(SQL, data.bytes || undefined);
    clock = installSqlClock(db);
    checkStatement = db.prepare('PRAGMA quick_check');
    stateStatement = db.prepare(SQLITE_EXPORT_STATE_SQL);
    self.postMessage({ type: 'ready' });
    return;
  }
  if (!db) throw new Error('The autosave shadow database is not initialized.');
  if (data.type === 'exec') {
    clock.set(data.now);
    db.exec(data.sql);
    return;
  }
  if (data.type === 'run') {
    clock.set(data.now);
    let statement = runStatements.get(data.sql);
    if (!statement) {
      statement = db.prepare(data.sql);
      runStatements.set(data.sql, statement);
    }
    statement.run(...data.args);
    return;
  }
  if (data.type === 'export') {
    const check = checkStatement.get();
    if (check?.quick_check !== 'ok') {
      throw new Error('Autosave shadow database failed PRAGMA quick_check: ' + (check?.quick_check || 'no result'));
    }
    const state = stateStatement.get();
    const bytes = db.export();
    self.postMessage({ type: 'export', id: data.id, bytes, state }, [bytes.buffer]);
  }
}

self.onmessage = (event) => {
  const data = event.data;
  chain = chain.then(() => handle(data)).catch((error) => {
    failed = true;
    self.postMessage({ type: 'fatal', id: data && data.type === 'export' ? data.id : 0,
      error: error && error.message ? error.message : String(error) });
  });
};
