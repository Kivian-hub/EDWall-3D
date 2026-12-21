import { setI18nText, t } from './i18n.js';
import { searchToken } from '../core/dataset/project-query.mjs';

const badgeKeys = {
  model: 'projectSearch.badgeModel',
  linked: 'projectSearch.badgeLinked',
  data: 'projectSearch.badgeData',
  pending: 'projectSearch.badgePending',
  unavailable: 'projectSearch.badgeUnavailable',
};

export function resultBadge(kind) {
  const node = document.createElement('span');
  node.className = 'project-search-badge';
  node.dataset.kind = kind;
  setI18nText(node, badgeKeys[kind]);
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
      const found = Object.entries({ [t('projectSearch.fieldName')]: name, [t('projectSearch.fieldTag')]: tag, GUID: guid, [t('projectSearch.fieldClass')]: ifcClass,
        [t('projectSearch.fieldType')]: objectType, [t('projectSearch.fieldDescription')]: description, [t('projectSearch.fieldStorey')]: storey, [t('projectSearch.fieldSystem')]: system, ...psets })
        .find(([, value]) => searchToken(value).includes(needle));
      if (found && !matches.has(guid)) {
        matches.set(guid, { guid, key, name: name || tag || guid, field: found[0], value: String(found[1]) });
      }
    }
  }
  return matches;
}
