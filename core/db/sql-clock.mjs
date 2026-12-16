// Deterministic UTC clock for the autosave shadow database.
//
// sql.js keeps SQLite in WebAssembly; its built-in date/time functions read
// the wall clock inside that module. Replaying the same SQL in the worker
// a moment later could therefore produce different datetime('now') values.
// The worker must reproduce the main connection byte for byte, so both
// connections register these wrappers over the built-in functions instead.
// Call tick() immediately before a statement on the main connection and set()
// before replaying its recorded value. Only the forms used by the catalog
// schema are implemented (datetime('now') and the schema's strftime format);
// an unexpected form throws instead of silently recording a guess.

function pad(value, width = 2) {
  return String(value).padStart(width, '0');
}

function sqlDateTime(nowMs) {
  const date = new Date(nowMs);
  return pad(date.getUTCFullYear(), 4) + '-' + pad(date.getUTCMonth() + 1) + '-' +
    pad(date.getUTCDate()) + ' ' + pad(date.getUTCHours()) + ':' +
    pad(date.getUTCMinutes()) + ':' + pad(date.getUTCSeconds());
}

function sqlStrftime(format, nowMs) {
  const date = new Date(nowMs);
  const tokens = {
    Y: pad(date.getUTCFullYear(), 4),
    m: pad(date.getUTCMonth() + 1),
    d: pad(date.getUTCDate()),
    H: pad(date.getUTCHours()),
    M: pad(date.getUTCMinutes()),
    S: pad(date.getUTCSeconds()),
    s: String(Math.floor(nowMs / 1000)),
    '%': '%'
  };
  return String(format).replace(/%([A-Za-z%])/g, (match, token) => {
    if (!Object.hasOwn(tokens, token)) {
      throw new Error('Unsupported strftime specifier in autosave clock: ' + match);
    }
    return tokens[token];
  });
}

function isNow(value) {
  return typeof value === 'string' && value.toLowerCase() === 'now';
}

export function installSqlClock(db) {
  let nowMs = Date.now();
  // Function.length is the SQLite argument count in the sql.js adapter.
  function datetimeNow(value) {
    if (!isNow(value)) {
      throw new Error('Autosave clock only implements datetime(\'now\').');
    }
    return sqlDateTime(nowMs);
  }
  function strftimeNow(format, value) {
    if (!isNow(value)) {
      throw new Error('Autosave clock only implements strftime(format, \'now\').');
    }
    return sqlStrftime(format, nowMs);
  }
  db.function('datetime', datetimeNow);
  db.function('strftime', strftimeNow);
  return {
    tick() { nowMs = Date.now(); return nowMs; },
    set(value) { nowMs = Number(value); },
    now() { return nowMs; }
  };
}
