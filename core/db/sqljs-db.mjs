function extractNamedPlaceholders(sql) {
  // Strip single-quoted string literals so JSON paths like '$.label' are not misread as params
  const stripped = sql.replace(/'(?:''|[^'])*'/g, "''");
  const found = new Map();
  const re = /([$:@])([A-Za-z_][A-Za-z0-9_]*)/g;
  let match;
  while ((match = re.exec(stripped))) {
    found.set(match[0], match[2]);
  }
  return found;
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array);
}

function normalizeValue(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

export function wrapSqlJsDatabase(rawDb) {
  let inTx = false;
  let closed = false;
  const statements = new Set();

  function trackTransaction(sql) {
    const trimmed = sql.trim();
    if (/^BEGIN\b/i.test(trimmed)) inTx = true;
    else if (/^(COMMIT|END|ROLLBACK)\b/i.test(trimmed)) inTx = false;
  }

  function bindStatement(stmt, namedMap, args) {
    if (!args.length) return;
    if (args.length === 1 && isPlainObject(args[0])) {
      const src = args[0];
      const bound = {};
      if (namedMap.size) {
        for (const [placeholder, prop] of namedMap) {
          const val = Object.hasOwn(src, placeholder) ? src[placeholder] : src[prop];
          bound[placeholder] = normalizeValue(val);
        }
      } else {
        for (const [k, v] of Object.entries(src)) {
          const key = /^[$:@]/.test(k) ? k : '$' + k;
          bound[key] = normalizeValue(v);
        }
      }
      stmt.bind(bound);
      return;
    }
    stmt.bind(args.map(normalizeValue));
  }

  const adapter = {
    isNode: false,
    get isTransaction() {
      return inTx;
    },
    exec(sql) {
      if (closed) throw new Error('Database is closed.');
      const trimmed = String(sql).trim();
      if (/^PRAGMA\s+(journal_mode|wal_checkpoint)\b/i.test(trimmed)) return;
      rawDb.exec(sql);
      trackTransaction(sql);
    },
    function(name, optsOrFn, maybeFn) {
      const fn = typeof optsOrFn === 'function' ? optsOrFn : maybeFn;
      rawDb.create_function(name, fn);
    },
    prepare(sql) {
      if (closed) throw new Error('Database is closed.');
      const namedMap = extractNamedPlaceholders(sql);
      const stmt = rawDb.prepare(sql);
      statements.add(stmt);

      return {
        all(...args) {
          try {
            stmt.reset();
            bindStatement(stmt, namedMap, args);
            const rows = [];
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.reset();
          }
        },
        get(...args) {
          try {
            stmt.reset();
            bindStatement(stmt, namedMap, args);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.reset();
          }
        },
        run(...args) {
          try {
            stmt.reset();
            bindStatement(stmt, namedMap, args);
            while (stmt.step()) { /* drain RETURNING rows if any */ }
            return { changes: rawDb.getRowsModified() };
          } finally {
            stmt.reset();
          }
        }
      };
    },
    export() {
      if (closed) throw new Error('Database is closed.');
      return rawDb.export();
    },
    close() {
      if (closed) return;
      closed = true;
      for (const stmt of statements) {
        try { stmt.free(); } catch {}
      }
      statements.clear();
      rawDb.close();
    }
  };

  return adapter;
}

export function openSqlJsDatabase(SQL, bytes) {
  const rawDb = bytes ? new SQL.Database(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)) : new SQL.Database();
  return wrapSqlJsDatabase(rawDb);
}
