import { TagSetError } from './tag-sets.mjs';
import { fold, readRules } from './tag-search.mjs';
import { geometryFacetLabels, searchFacetFields } from '../dataset/rule-fields.mjs';

function readCriteria(criteria) {
  const { query = '', facets = {}, rules = [], match = 'all' } = criteria ?? {};
  if (typeof query !== 'string' || query.length > 300 || !Array.isArray(rules) ||
      !['all', 'any'].includes(match) || !facets || typeof facets !== 'object' || Array.isArray(facets)) {
    throw new TagSetError(400, 'Некорректные параметры поиска.');
  }
  const activeFacets = Object.entries(facets);
  if (activeFacets.some(([field, value]) => !searchFacetFields.includes(field) ||
      typeof value !== 'string' || !value.trim() || value.length > 300 ||
      (field === 'geometry' && !Object.hasOwn(geometryFacetLabels, value)))) {
    throw new TagSetError(400, 'Некорректные фильтры поиска.');
  }
  if (!query.trim() && !activeFacets.length && !rules.length) {
    throw new TagSetError(400, 'Введите запрос или добавьте фильтр либо условие.');
  }
  return { query: query.trim(), facets, rules: rules.length ? readRules(rules) : [], match };
}

export function savedSearchQueries(db) {
  const list = db.prepare('SELECT id, name, criteria_json FROM saved_searches ORDER BY id DESC');
  const insert = db.prepare(`
    INSERT INTO saved_searches (name, name_key, criteria_json) VALUES (?, ?, ?)
    ON CONFLICT(name_key) DO NOTHING RETURNING id
  `);
  const remove = db.prepare('DELETE FROM saved_searches WHERE id = ?');

  return {
    list: () => list.all().map(({ criteria_json, ...row }) => ({ ...row, criteria: JSON.parse(criteria_json) })),
    save(value) {
      const name = typeof value?.name === 'string' ? value.name.trim().normalize('NFC') : '';
      if (!name || name.length > 80) throw new TagSetError(400, 'Введите название поиска длиной до 80 символов.');
      const criteria = readCriteria(value?.criteria);
      const row = insert.get(name, fold(name), JSON.stringify(criteria));
      if (!row) throw new TagSetError(409, 'Поиск с таким названием уже существует.');
      return { id: row.id, name, criteria };
    },
    remove(id) {
      if (!remove.run(id).changes) throw new TagSetError(404, 'Сохранённый поиск не найден.');
    }
  };
}
