import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TagSetError } from '../catalog/tag-sets.mjs';

const identifier = name => '"' + name.replaceAll('"', '""') + '"';

function updateActiveDatabase(path, from) {
  // Keep the file handle valid for the existing Metabase connection pool.
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=4000');
    db.prepare('ATTACH DATABASE ? AS incoming').run(from);
    db.exec('BEGIN IMMEDIATE');
    const objects = schema => db.prepare("SELECT name,type,sql FROM " + schema +
      ".sqlite_master WHERE sql IS NOT NULL AND type IN ('table','view','index')").all();
    try {
      const old = objects('main');
      for (const object of old.filter(item => item.type === 'view')) db.exec('DROP VIEW ' + identifier(object.name));
      for (const object of old.filter(item => item.type === 'table')) db.exec('DROP TABLE ' + identifier(object.name));
      const next = objects('incoming');
      for (const object of next.filter(item => item.type === 'table')) {
        db.exec(object.sql);
        const name = identifier(object.name);
        db.exec('INSERT INTO main.' + name + ' SELECT * FROM incoming.' + name);
      }
      for (const object of next.filter(item => item.type !== 'table')) db.exec(object.sql);
      db.exec("CREATE TABLE dataset_publication(published_at TEXT NOT NULL);");
      db.prepare('INSERT INTO dataset_publication VALUES (?)').run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.close(); }
}

export function createDatasetPublisher(directory) {
  const running = new Map();
  const activePath = id => join(directory, 'dataset-' + id + '.sqlite');

  async function status(id) {
    const path = activePath(id);
    let info;
    try { info = await stat(path); }
    catch (error) {
      if (error.code === 'ENOENT') return { path, revision: null };
      throw error;
    }
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db.prepare('SELECT snapshot_revision AS revision FROM dataset_metadata').get();
      if (!row) throw new Error('В публикации нет номера снимка.');
      const stamp = db.prepare("SELECT 1 FROM sqlite_master WHERE name='dataset_publication'").get();
      return { path, revision: row.revision, publishedAt: stamp ?
        db.prepare('SELECT published_at AS at FROM dataset_publication').get().at : info.mtime.toISOString() };
    } finally { db.close(); }
  }

  async function publish({ id, revision, bytes, expectedFacts }) {
    const previous = running.get(id) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      await mkdir(directory, { recursive: true });
      const active = await status(id);
      if (active.revision > revision) throw new TagSetError(409, 'Уже опубликована более новая версия.');
      const archive = join(directory, 'dataset-' + id + '-r' + revision + '.sqlite');
      const temporary = join(directory, '.dataset-' + id + '-' + randomUUID() + '.tmp');
      try {
        await writeFile(temporary, bytes, { flag: 'wx' });
        const db = new DatabaseSync(temporary, { readOnly: true });
        try {
          if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
              db.prepare('SELECT snapshot_revision FROM dataset_metadata').get()?.snapshot_revision !== revision) {
            throw new TagSetError(409, 'Проверка витрины перед публикацией не пройдена.');
          }
          const next = db.prepare('SELECT * FROM dataset_metadata').get();
          if (expectedFacts) {
            if (next.dataset_id !== id || !next.portal_url) throw new TagSetError(409,'Не совпадает набор данных проекта.');
            const remaining = new Map(expectedFacts.map(([key,...record]) => [key,record]));
            const rows = db.prepare('SELECT fact_key,metric_value,source_table_id,source_row_number FROM dataset_facts');
            for (const row of rows.iterate()) {
              const source = remaining.get(row.fact_key);
              if (!source || source[0] !== row.metric_value || source[1] !== row.source_table_id || source[2] !== row.source_row_number)
                throw new TagSetError(409,'Сверка файла с исходными записями не пройдена.');
              remaining.delete(row.fact_key);
            }
            if (remaining.size) throw new TagSetError(409,'Сверка файла выявила пропущенные записи.');
          }
          if (active.revision != null && next.portal_url) {
            const current = new DatabaseSync(active.path,{readOnly:true});
            try {
              const old = current.prepare('SELECT * FROM dataset_metadata').get();
              const project = url => new URL(url).pathname.replace(/\/+$/, '');
              if (!old.portal_url || old.dataset_id !== id || project(old.portal_url) !== project(next.portal_url))
                throw new TagSetError(409,'Назначение занято другим проектом или набором данных.');
            } finally { current.close(); }
          }
        } finally { db.close(); }
        // Save this exact export before replacing the file read by Metabase.
        await writeFile(archive, bytes, { flag: 'wx' }).catch(async error => {
          if (error.code !== 'EEXIST') throw error;
          if (!(await readFile(archive)).equals(bytes)) throw new TagSetError(409,'Содержимое версии отличается от сохранённого архива.');
        });
        if (active.revision == null) await rename(temporary, active.path);
        else updateActiveDatabase(active.path, temporary);
      } catch (error) {
        if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code) || [5, 6].includes(error.errcode)) {
          throw new TagSetError(409, 'Файл публикации занят или недоступен. Предыдущая версия сохранена.');
        }
        throw error;
      } finally {
        await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') console.error(error); });
      }
      return status(id);
    });
    running.set(id, pending);
    try { return await pending; }
    finally { if (running.get(id) === pending) running.delete(id); }
  }
  return { status, publish };
}
