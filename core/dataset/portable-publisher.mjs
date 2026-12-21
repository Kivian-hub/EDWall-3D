import { TagSetError } from '../catalog/tag-sets.mjs';

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function projectPath(url) {
  return new URL(url).pathname.replace(/\/+$/, '');
}

// Browser counterpart of core/dataset/dataset-publisher.mjs.
// Folder projects keep marts/dataset-<id>.sqlite plus a version archive;
// memory and OPFS projects validate the same bytes and offer a download.
export function createPortableDatasetPublisher(store, { getSqlJs, download } = {}) {
  if (typeof getSqlJs !== 'function') throw new Error('createPortableDatasetPublisher requires getSqlJs.');
  const running = new Map();
  const memoryStatus = new Map();
  let sqlPromise = null;
  const sql = () => {
    sqlPromise ??= Promise.resolve().then(getSqlJs);
    return sqlPromise;
  };
  const folder = () => store.getState().mode === 'folder';
  const activeName = id => 'dataset-' + id + '.sqlite';
  const archiveName = (id, revision) => 'dataset-' + id + '-r' + revision + '.sqlite';

  async function readMetadata(bytes) {
    const SQL = await sql();
    const db = new SQL.Database(bytes);
    try {
      const row = db.exec('SELECT dataset_id, snapshot_revision, portal_url FROM dataset_metadata')[0]?.values?.[0];
      if (!row) return null;
      return { datasetId: row[0], revision: row[1], portalUrl: row[2] || '' };
    } finally { db.close(); }
  }

  async function status(id) {
    const numeric = Number(id);
    if (folder()) {
      const file = await store.readMartFile(activeName(numeric));
      if (!file) return { path: '', revision: null, local: true, storage: 'folder' };
      const meta = await readMetadata(file.bytes);
      if (!meta) throw new TagSetError(409, 'Файл публикации витрины повреждён.');
      return {
        path: 'marts/' + activeName(numeric), revision: meta.revision,
        publishedAt: new Date(file.lastModified).toISOString(), local: true, storage: 'folder'
      };
    }
    const info = memoryStatus.get(numeric);
    return info
      ? { ...info, local: true, storage: 'download', downloaded: true }
      : { path: '', revision: null, local: true, storage: 'download' };
  }

  async function publishNow({ id, revision, bytes, expectedFacts }) {
    const SQL = await sql();
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let next;
    let db;
    try {
      db = new SQL.Database(data);
      if (db.exec('PRAGMA quick_check')[0]?.values?.[0]?.[0] !== 'ok') {
        throw new TagSetError(409, 'Проверка витрины перед публикацией не пройдена.');
      }
      const row = db.exec('SELECT dataset_id, snapshot_revision, portal_url FROM dataset_metadata')[0]?.values?.[0];
      if (!row || Number(row[1]) !== Number(revision)) {
        throw new TagSetError(409, 'Проверка витрины перед публикацией не пройдена.');
      }
      next = { datasetId: row[0], revision: row[1], portalUrl: row[2] || '' };
      if (expectedFacts) {
        if (Number(next.datasetId) !== Number(id) || !next.portalUrl) {
          throw new TagSetError(409, 'Не совпадает набор данных проекта.');
        }
        const remaining = new Map(expectedFacts.map(([key, ...record]) => [key, record]));
        const rows = db.exec('SELECT fact_key, metric_value, source_table_id, source_row_number FROM dataset_facts')[0]?.values ?? [];
        for (const [factKey, value, tableId, rowNumber] of rows) {
          const source = remaining.get(factKey);
          if (!source || source[0] !== value || source[1] !== tableId || source[2] !== rowNumber) {
            throw new TagSetError(409, 'Сверка файла с исходными записями не пройдена.');
          }
          remaining.delete(factKey);
        }
        if (remaining.size) throw new TagSetError(409, 'Сверка файла выявила пропущенные записи.');
      }
    } catch (error) {
      if (error instanceof TagSetError) throw error;
      throw new TagSetError(409, 'Проверка витрины перед публикацией не пройдена.');
    } finally {
      if (db) { try { db.close(); } catch {} }
    }

    if (folder()) {
      const active = await store.readMartFile(activeName(id));
      if (active) {
        const current = await readMetadata(active.bytes);
        if (!current) throw new TagSetError(409, 'Файл публикации витрины повреждён.');
        if (Number(current.revision) > Number(revision)) {
          throw new TagSetError(409, 'Уже опубликована более новая версия.');
        }
        if (current.portalUrl && next.portalUrl &&
            (Number(current.datasetId) !== Number(id) || projectPath(current.portalUrl) !== projectPath(next.portalUrl))) {
          throw new TagSetError(409, 'Назначение занято другим проектом или набором данных.');
        }
      }
      const archive = archiveName(id, revision);
      const saved = await store.readMartFile(archive);
      if (saved) {
        if (!sameBytes(saved.bytes, data)) {
          throw new TagSetError(409, 'Содержимое версии отличается от сохранённого архива.');
        }
      } else {
        await store.writeMartFile(archive, data);
      }
      await store.writeMartFile(activeName(id), data);
      return { path: 'marts/' + activeName(id), revision, publishedAt: new Date().toISOString(), local: true, storage: 'folder' };
    }

    const previous = memoryStatus.get(id);
    if (previous && Number(previous.revision) > Number(revision)) {
      throw new TagSetError(409, 'Уже опубликована более новая версия.');
    }
    const filename = archiveName(id, revision);
    const publishedAt = new Date().toISOString();
    const offer = download || ((value, name) => store.downloadBytes(value, name, 'application/vnd.sqlite3'));
    await offer(data, filename);
    memoryStatus.set(id, { path: filename, revision, publishedAt });
    return { path: filename, revision, publishedAt, local: true, storage: 'download', downloaded: true };
  }

  async function publish(request) {
    const key = Number(request.id);
    const previous = running.get(key) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(() => publishNow({ ...request, id: key }));
    running.set(key, pending);
    try { return await pending; }
    finally { if (running.get(key) === pending) running.delete(key); }
  }

  return { status, publish };
}
