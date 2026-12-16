import { isAllowedLanHost, isLocalIPv4, parseAllowedLanHosts } from './local-policy.mjs';
import { lookupPrivateHost } from './local-sockets.mjs';
import pg from 'pg';
import { excelLimits } from '../core/excel/excel-registry.mjs';
import { TagSetError } from '../core/catalog/tag-sets.mjs';

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const quote = name => '"' + name + '"';

export function createPostgresSources(configuration, importTable, { allowedHosts = parseAllowedLanHosts(), lookup } = {}) {
  const sources = new Map();
  for (const entry of configuration) {
    const { id, name, schema, relation, connectionString } = entry;
    if (![id, schema, relation].every(value => typeof value === 'string' && identifier.test(value)) ||
        typeof name !== 'string' || !name.trim() || name.length > 80 || sources.has(id) ||
        typeof connectionString !== 'string' || !/^postgres(?:ql)?:\/\//.test(connectionString)) {
      throw new Error('Проверьте идентификатор, имя, схему, представление и адрес PostgreSQL.');
    }
    // Never pass a raw connection string to pg. Query keys can override host or load files.
    let db;
    try { db = new URL(connectionString); } catch { /* Never echo credentials. */ }
    if (!db || (!isLocalIPv4(db.hostname) && !isAllowedLanHost(db.hostname, allowedHosts)) ||
        db.hash || !/^\/[^/]+$/.test(db.pathname) ||
        [...db.searchParams].some(([k,v]) => k !== 'sslmode' || !['disable','verify-full'].includes(v))) {
      throw new Error('PostgreSQL требует локальный IPv4 (или хост из CADLINK_ALLOWED_LAN_HOSTS) и имя базы. Допустим только sslmode=disable или verify-full.');
    }
    sources.set(id, { id, name, schema, relation, connection: {
      host: db.hostname, port: Number(db.port || 5432), database: decodeURIComponent(db.pathname.slice(1)),
      user: decodeURIComponent(db.username), password: decodeURIComponent(db.password),
      ssl: db.searchParams.get('sslmode') === 'verify-full'
        ? { rejectUnauthorized: true, servername: db.hostname }
        : false
    } });
  }

  async function readRows(id, limit) {
    const source = sources.get(id);
    if (!source) throw new TagSetError(404, 'Источник PostgreSQL не настроен.');
    const resolvedHost = isLocalIPv4(source.connection.host)
      ? source.connection.host
      : await lookupPrivateHost(source.connection.host, { lookup });
    const client = new pg.Client({ ...source.connection, host: resolvedHost,
      connectionTimeoutMillis: 5000, statement_timeout: 15_000, query_timeout: 20_000 });
    try {
      await client.connect();
      await client.query('BEGIN READ ONLY');
      // Use PostgreSQL's text output to preserve leading zeroes and exact decimal values.
      await client.query("SET LOCAL DateStyle = 'ISO'; SET LOCAL TIME ZONE 'UTC'; SET LOCAL search_path TO pg_catalog");
      const result = await client.query({
        text: 'SELECT * FROM ' + quote(source.schema) + '.' + quote(source.relation) + ' LIMIT $1',
        values: [limit + 1], rowMode: 'array', types: { getTypeParser: () => value => value }
      });
      await client.query('COMMIT');
      return { source, headers: result.fields.map(field => field.name), rows: result.rows.slice(0, limit),
        overflow: result.rows.length > limit };
    } catch {
      throw new TagSetError(502, 'Не удалось прочитать источник PostgreSQL. Проверьте доступ и выбранное представление.');
    } finally { await client.end().catch(() => {}); }
  }

  return {
    list: () => [...sources.values()].map(({ id, name, schema, relation }) => ({ id, name, schema, relation })),
    async preview(id) {
      const { headers, rows, overflow } = await readRows(id, 25);
      return { headers, rows, overflow, previewedAt: new Date().toISOString() };
    },
    async import(id, { tagColumn, keyColumn, expectedHeaders } = {}) {
      const { source, headers, rows, overflow } = await readRows(id, excelLimits.rows);
      if (overflow) throw new TagSetError(400, 'Представление содержит больше 100 000 строк. Уточните выборку в PostgreSQL.');
      if (!rows.length) throw new TagSetError(400, 'Представление не вернуло ни одной строки.');
      if (JSON.stringify(headers) !== JSON.stringify(expectedHeaders)) throw new TagSetError(409, 'Столбцы изменились. Повторите предпросмотр.');
      if (headers.length > excelLimits.columns) throw new TagSetError(400, 'В источнике больше 200 столбцов.');
      if (keyColumn != null) {
        if (!Number.isInteger(keyColumn) || keyColumn < 0 || keyColumn >= headers.length) throw new TagSetError(400, 'Укажите допустимый ключ строки.');
        const keys = new Set();
        for (const values of rows) {
          const key = values[keyColumn]?.trim().normalize('NFC');
          if (!key || keys.has(key)) throw new TagSetError(409, 'Ключ строки пуст или повторяется.');
          keys.add(key);
        }
      }
      return importTable({ kind: 'table-source', tagIdentity: 'exact', name: source.name, source: 'PostgreSQL / ' + source.id,
        sheet: source.schema + '.' + source.relation, headers, rows, headerRow: 1, tagColumn });
    }
  };
}
