import { searchToken } from '../core/dataset/project-query.mjs';

const labels = { model: 'Только 3D', linked: 'С 3D', data: 'Без 3D', pending: 'Проверяем 3D…', unavailable: '3D не проверено' };

export function resultBadge(kind) {
  const node = document.createElement('span');
  node.className = 'project-search-badge';
  node.dataset.kind = kind;
  node.textContent = labels[kind];
  return node;
}

export function findModelMatches(viewer, query) {
  const needle = searchToken(query);
  const matches = new Map();
  if (!needle || !viewer) return matches;
  for (const { key } of viewer.getLoadedModels()) {
    if (viewer.hasNwdSession(key)) continue;
    for (const item of viewer.getAllElementsMeta(key)) {
      const { guid, name, tag, ifcClass, objectType, description, storey, system, psets } = item;
      const found = Object.entries({ 'Имя': name, 'Тег': tag, GUID: guid, 'Класс': ifcClass,
        'Тип': objectType, 'Описание': description, 'Этаж': storey, 'Система': system, ...psets })
        .find(([, value]) => searchToken(value).includes(needle));
      if (found && !matches.has(guid)) {
        matches.set(guid, { guid, key, name: name || tag || guid, field: found[0], value: String(found[1]) });
      }
    }
  }
  return matches;
}
