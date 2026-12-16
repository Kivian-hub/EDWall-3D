// Main-thread side of the autosave shadow database.
//
// The local API stays synchronous: reads and writes still go to the main
// sql.js connection. Every successful write is also recorded (SQL text, bound
// arguments and the deterministic clock value) and replayed in a worker that
// owns a second sql.js connection. A snapshot request is queued after those
// messages, so the worker's PRAGMA quick_check + export returns exactly the
// state the main connection had at that point, without running the backup on
// the UI thread. If the worker is missing or fails, exportBytes falls back to
// the main connection. Recording then stops, so a partial shadow is never used.
import { installSqlClock } from '../core/db/sql-clock.mjs';
import { SQLITE_EXPORT_STATE_SQL, sameSqliteExportState } from '../core/db/sqlite-export-state.mjs';

const EXPORT_TIMEOUT_MS = 60000;

let workerModulePromise = null;
function loadWorkerClass() {
  workerModulePromise ??= import('./sqlite-export-worker.js?worker&inline').then((module) => module.default);
  return workerModulePromise;
}

function errorMessage(error) {
  return error && error.message ? error.message : String(error);
}

// INSERT ... RETURNING is executed through get()/all(), not run(). Those
// statements mutate the database too, so detect them by their leading SQL verb.
function leadingKeyword(sql) {
  let rest = String(sql);
  for (;;) {
    rest = rest.replace(/^\s+/, '');
    if (rest.startsWith('--')) { const end = rest.indexOf('\n'); rest = end < 0 ? '' : rest.slice(end + 1); continue; }
    if (rest.startsWith('/*')) { const end = rest.indexOf('*/'); rest = end < 0 ? '' : rest.slice(end + 2); continue; }
    break;
  }
  const match = /^([A-Za-z]+)/.exec(rest);
  return match ? match[1].toUpperCase() : '';
}

const MUTATING_KEYWORDS = new Set(['INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'CREATE', 'ALTER',
  'DROP', 'BEGIN', 'COMMIT', 'END', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'VACUUM', 'REINDEX',
  'ANALYZE', 'ATTACH', 'DETACH', 'PRAGMA', 'WITH']);

function isMutatingSql(sql) {
  return MUTATING_KEYWORDS.has(leadingKeyword(sql));
}

export function createSqliteExportMirror(mainDb, { wasmUrl = '', snapshotBytes = null } = {}) {
  const clock = installSqlClock(mainDb);
  const stateStatement = mainDb.prepare(SQLITE_EXPORT_STATE_SQL);
  const stats = { workerExports: 0, mainExports: 0, recordedOps: 0 };
  let state = 'idle'; // idle | loading | ready | failed | closed
  let failure = null;
  let worker = null;
  let disposed = false;
  let nextId = 0;
  const queue = [];
  const pendingExports = new Map();

  function rejectPendingExports(error) {
    for (const entry of pendingExports.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    pendingExports.clear();
  }

  function fail(error) {
    if (disposed || failure) return;
    failure = errorMessage(error);
    state = 'failed';
    rejectPendingExports(new Error('Autosave worker failed: ' + failure));
    try { worker?.terminate(); } catch {}
    worker = null;
    queue.length = 0;
  }

  function onWorkerMessage(data) {
    if (disposed) return;
    if (data?.type === 'ready') {
      if (state === 'loading') state = 'ready';
      return;
    }
    if (data?.type === 'export') {
      const entry = pendingExports.get(data.id);
      if (!entry) return;
      pendingExports.delete(data.id);
      clearTimeout(entry.timer);
      if (data.error) entry.reject(new Error(data.error));
      else if (!sameSqliteExportState(entry.state, data.state)) {
        entry.reject(new Error('The autosave worker shadow database is out of sync with the main connection.'));
      } else {
        stats.workerExports++;
        entry.resolve(data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes));
      }
      return;
    }
    if (data?.type === 'fatal') fail(new Error(data.error || 'The autosave worker stopped unexpectedly.'));
  }

  function ensureWorker() {
    if (disposed || failure || worker || state === 'loading') return;
    if (state === 'ready') return;
    if (typeof Worker === 'undefined') {
      fail(new Error('Web Worker is not available in this browser.'));
      return;
    }
    state = 'loading';
    loadWorkerClass().then((WorkerClass) => {
      if (disposed || failure) return;
      const next = new WorkerClass();
      worker = next;
      next.onmessage = (event) => onWorkerMessage(event.data);
      next.onerror = (event) => {
        event?.preventDefault?.();
        fail(new Error(event?.message || 'The autosave worker crashed.'));
      };
      next.onmessageerror = () => fail(new Error('The autosave worker sent an unreadable message.'));
      next.postMessage({ type: 'init', wasmUrl, bytes: snapshotBytes || null });
      for (const message of queue.splice(0)) next.postMessage(message);
    }).catch((error) => fail(error));
  }

  function send(message) {
    if (disposed || failure) return;
    if (worker) {
      try { worker.postMessage(message); } catch (error) { fail(error); }
    } else {
      queue.push(message);
      ensureWorker();
    }
  }

  function record(message) {
    if (disposed || failure) return;
    stats.recordedOps++;
    send(message);
  }

  function requestExport() {
    ensureWorker();
    if (failure) return Promise.reject(new Error(failure));
    const id = ++nextId;
    const state = stateStatement.get();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = pendingExports.get(id);
        if (!entry) return;
        pendingExports.delete(id);
        reject(new Error('The autosave worker did not return the snapshot in time.'));
      }, EXPORT_TIMEOUT_MS);
      pendingExports.set(id, { resolve, reject, timer, state });
      const message = { type: 'export', id };
      if (worker) {
        try { worker.postMessage(message); } catch (error) {
          pendingExports.delete(id);
          clearTimeout(timer);
          reject(error);
        }
      } else {
        queue.push(message);
      }
    });
  }

  async function exportBytes() {
    if (!disposed && !failure) {
      try { return await requestExport(); }
      catch (error) { fail(error); }
    }
    if (disposed) throw new Error('The project snapshot is closed.');
    stats.mainExports++;
    return mainDb.export();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    state = 'closed';
    rejectPendingExports(new Error('The project was closed while a snapshot was pending.'));
    try { worker?.terminate(); } catch {}
    worker = null;
    queue.length = 0;
  }

  const db = {
    isNode: mainDb.isNode === true,
    get isTransaction() { return mainDb.isTransaction; },
    exec(sql) {
      const now = clock.tick();
      try { mainDb.exec(sql); }
      catch (error) { fail(error); throw error; }
      record({ type: 'exec', sql, now });
    },
    function(...args) { return mainDb.function(...args); },
    prepare(sql) {
      const statement = mainDb.prepare(sql);
      const mutating = isMutatingSql(sql);
      return {
        all(...args) {
          const now = clock.tick();
          try {
            const rows = statement.all(...args);
            if (mutating) record({ type: 'run', sql, args, now });
            return rows;
          } catch (error) { if (mutating) fail(error); throw error; }
        },
        get(...args) {
          const now = clock.tick();
          try {
            const row = statement.get(...args);
            if (mutating) record({ type: 'run', sql, args, now });
            return row;
          } catch (error) { if (mutating) fail(error); throw error; }
        },
        run(...args) {
          const now = clock.tick();
          let result;
          try { result = statement.run(...args); }
          catch (error) { fail(error); throw error; }
          record({ type: 'run', sql, args, now });
          return result;
        }
      };
    },
    export() { return mainDb.export(); },
    close() {
      try { mainDb.close(); } finally { dispose(); }
    }
  };

  return {
    db,
    exportBytes,
    dispose,
    diagnostics() {
      return {
        state: disposed ? 'closed' : failure ? 'failed' : state,
        workerExports: stats.workerExports,
        mainExports: stats.mainExports,
        recordedOps: stats.recordedOps,
        failure
      };
    }
  };
}
