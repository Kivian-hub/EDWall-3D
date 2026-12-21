import { TagSetError } from './tag-sets.mjs';

export function presentationQueries(db) {
  const list = db.prepare('SELECT id, name FROM presentations ORDER BY name_key, id');
  const find = db.prepare('SELECT id FROM presentations WHERE id = ?');
  const findName = db.prepare('SELECT id FROM presentations WHERE name_key = ?');
  const hasView = db.prepare('SELECT 1 FROM saved_views WHERE id = ?');
  const steps = db.prepare('SELECT view_id AS id FROM presentation_steps WHERE presentation_id = ? ORDER BY position');
  const insert = db.prepare('INSERT INTO presentations (name, name_key) VALUES (?, ?) RETURNING id');
  const update = db.prepare('UPDATE presentations SET name = ?, name_key = ? WHERE id = ?');
  const clear = db.prepare('DELETE FROM presentation_steps WHERE presentation_id = ?');
  const add = db.prepare('INSERT INTO presentation_steps (presentation_id, position, view_id) VALUES (?, ?, ?)');
  const remove = db.prepare('DELETE FROM presentations WHERE id = ?');

  return {
    list: () => list.all().map((row) => ({ ...row, viewIds: steps.all(row.id).map(({ id }) => id) })),
    save(value, id) {
      const name = typeof value?.name === 'string' ? value.name.trim().normalize('NFC') : '';
      if (!name || name.length > 80) throw new TagSetError(400, 'Введите название сценария длиной до 80 символов.');
      const { viewIds } = value;
      if (!Array.isArray(viewIds) || !viewIds.length || viewIds.length > 100 ||
          viewIds.some((key) => !Number.isSafeInteger(key) || key < 1)) {
        throw new TagSetError(400, 'Добавьте от 1 до 100 сохранённых видов.');
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (id !== undefined && !find.get(id)) throw new TagSetError(404, 'Сценарий не найден.');
        const nameKey = name.toLocaleLowerCase('ru');
        const conflict = findName.get(nameKey);
        if (conflict && conflict.id !== id) throw new TagSetError(409, 'Сценарий с таким названием уже есть.');
        if (viewIds.some((key) => !hasView.get(key))) throw new TagSetError(400, 'Один из видов был удалён.');
        if (id === undefined) id = insert.get(name, nameKey).id;
        else {
          update.run(name, nameKey, id);
          clear.run(id);
        }
        for (const [index, key] of viewIds.entries()) add.run(id, index, key);
        db.exec('COMMIT');
        return { id, name, viewIds };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    remove(id) {
      if (!remove.run(id).changes) throw new TagSetError(404, 'Сценарий не найден.');
    }
  };
}
