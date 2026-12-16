import { TagSetError } from './tag-sets.mjs';
import { ruleFields as labels, ruleOperators } from '../dataset/rule-fields.mjs';
import { searchToken } from '../dataset/project-query.mjs';

export function fold(value) {
  return String(value ?? '').normalize('NFC').toLocaleLowerCase('ru')
    .replaceAll('ё', 'е').trim().replace(/\s+/g, ' ');
}

const words = (value) => fold(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const kinds = {
  pump: ['Насосы', ['IfcPump'], /(?:^| )(насос\p{L}*|pumps?)(?= |$)/u],
  valve: ['Клапаны', ['IfcValve'], /(?:^| )(клапан\p{L}*|задвиж\p{L}*|затвор\p{L}*|запорн\p{L}* арматур\p{L}*|valves?)(?= |$)/u],
  panel: ['Электрощиты', ['IfcElectricDistributionBoard'], /(?:^| )(электрощит\p{L}*|электрошкаф\p{L}*|щит(?:ы|ов|а|ом)? питания|электрическ\p{L}* (?:распределительн\p{L}* )?щит\p{L}*|распределительн\p{L}* (?:щит\p{L}*|шкаф\p{L}*)|шкаф\p{L}* питания|switchboards?|distribution boards?|(?:power|electric(?:al)?|distribution) panels?)(?= |$)/u],
  pipe: ['Участки труб', ['IfcPipeSegment'], /(?:^| )(труб[ауые]|трубы|участ\p{L}* труб|трубопровод\p{L}*|pipes?)(?= |$)/u],
  fitting: ['Фитинги', ['IfcPipeFitting'], /(?:^| )(фитинг\p{L}*|тройник\p{L}*|отвод\p{L}*|pipe fittings?)(?= |$)/u],
  fan: ['Вентиляторы', ['IfcFan'], /(?:^| )(вентилятор\p{L}*|fans?)(?= |$)/u],
  sensor: ['Датчики', ['IfcSensor'], /(?:^| )(датчик\p{L}*|контрольно измерительн\p{L}* прибор\p{L}*|sensors?)(?= |$)/u],
  tank: ['Ёмкости', ['IfcTank'], /(?:^| )(емкост\p{L}*|резервуар\p{L}*|бак(?:и|ов|а)?|tanks?)(?= |$)/u],
  motor: ['Электродвигатели', ['IfcElectricMotor'], /(?:^| )(электродвигател\p{L}*|electric motors?)(?= |$)/u],
  lamp: ['Светильники', ['IfcLightFixture', 'IfcLamp'], /(?:^| )(светильник\p{L}*|ламп\p{L}*|light fixtures?|lamps?)(?= |$)/u],
  support: ['Опоры и каркасы', ['IfcMember'], /(?:^| )(опор\p{L}*|каркас\p{L}*|стойк\p{L}*|support frames?)(?= |$)/u]
};
const ifcKinds = new Map(Object.entries(kinds).flatMap(([key, [, classes]]) =>
  classes.map((name) => [name, key])
));
const statusLabels = new Set(['статус', 'состояние', 'готовность', 'статус готовности', 'status', 'state']);
const statusDisplay = { ready: 'Готов', 'not ready': 'Не готов', 'in progress': 'В работе' };
const stopWords = new Set(['найди', 'покажи', 'отобрази', 'выбери', 'все', 'теги', 'оборудование',
  'объекты', 'по', 'на', 'в', 'где', 'мне', 'для', 'которые', 'пожалуйста']);

function knownKind(text) {
  const normalized = words(text);
  if (Object.hasOwn(kinds, normalized)) return normalized;
  return Object.keys(kinds).find((key) => kinds[key][2].test(normalized));
}

function describedKind(text) {
  const normalized = words(text);
  if (/(?:^| )(?:перекачк\p{L}*|перекачива\p{L}*|нагнетани\p{L}*|напор) (?:вод\p{L}*|жидкост\p{L}*)(?= |$)/u.test(normalized)) {
    return 'pump';
  }
  if (/(?:^| )перекрыти\p{L}* (?:поток\p{L}*|подач\p{L}*)(?= |$)/u.test(normalized)) return 'valve';
  return undefined;
}

function kindOfTag(tag) {
  const text = [tag.category, tag.displayName, tag.ifcName].join(' ');
  return ifcKinds.get(tag.ifcClass) || knownKind(text) || describedKind(text);
}

function moduleNumber(raw) {
  const normalized = words(raw);
  const numeric = normalized.match(/^(?:(?:модуль|модул[еяю]|module|м|m) ?)?0*(\d+)([a-zа-я]?)$/u);
  return numeric ? numeric[1] + numeric[2] : normalized.replace(/^(?:модуль|модуле|module) /, '');
}

function statusKey(raw) {
  const normalized = words(raw);
  if (/^(?:not ready|не готов\p{L}*)(?: |$)/u.test(normalized)) return 'not ready';
  if (/^(?:ready|готов\p{L}*|завершен\p{L}*)(?: |$)/u.test(normalized)) return 'ready';
  if (/^(?:in progress|в работе)(?: |$)/.test(normalized)) return 'in progress';
  return normalized;
}

export function statusFromAttributes(attributes) {
  const found = attributes.find(({ label, value }) => statusLabels.has(words(label)) && String(value ?? '').trim());
  if (!found) return '';
  return statusDisplay[statusKey(found.value)] ?? String(found.value).trim();
}

function statusFromQuery(query) {
  const normalized = words(query);
  const literal = normalized.match(/(?:^| )(не готов\p{L}*|готов\p{L}*|в работе|not ready|ready|in progress)(?= |$)/u);
  if (literal) return statusKey(literal[1]);
  const named = normalized.match(/(?:^| )статус\p{L}* (.+?)(?= (?:в модул|по pbs)|$)/u);
  return named ? statusKey(named[1]) : '';
}

function moduleFromQuery(query) {
  const numbered = words(query).match(/(?:^| )(?:модул\p{L}*|module) (?:м |m )?(\d+[a-zа-я]?)(?= |$)/u);
  if (numbered) return numbered[1];
  const labeled = query.match(/(?:модул\p{L}*|module)\s+[«"]([^»"]+)[»"]/iu);
  return labeled?.[1] ?? '';
}

function phraseIn(text, part) {
  const key = words(part);
  return Boolean(key) && (' ' + words(text) + ' ').includes(' ' + key + ' ');
}

function decodeModel(text) {
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) return {};
  try {
    const result = JSON.parse(text.slice(first, last + 1));
    if (typeof result === 'object' && result !== null && !Array.isArray(result)) return result;
  } catch { /* The deterministic parts of the request remain available. */ }
  return {};
}

function modelValue(data, ...keys) {
  for (const key of keys) {
    const candidate = data[key];
    if ((typeof candidate === 'string' || Number.isSafeInteger(candidate)) &&
      String(candidate).trim().length <= 100 && String(candidate).trim()) return String(candidate).trim();
  }
  return '';
}

const sameLabel = (left, right) => words(left) === words(right);

const classification = new Map(Object.entries(kinds).map(([key, [label]]) => [fold(label), key]));

export function readRules(value) {
  if (!Array.isArray(value) || !value.length || value.length > 12 ||
      value.some((rule) => !Object.hasOwn(labels, rule?.field) ||
        (rule.op !== undefined && !Object.hasOwn(ruleOperators, rule.op)) ||
        typeof rule.value !== 'string' || !rule.value.trim() || rule.value.trim().length > 150)) {
    throw new TagSetError(400, 'Укажите от 1 до 12 условий. Значения должны содержать до 150 символов.');
  }
  return value.map(({ field, value, op }) => {
    const clean = { field, value: value.trim().normalize('NFC') };
    if (op && op !== 'eq') clean.op = op;
    return clean;
  });
}

function searchableText(tag) {
  return words([tag.code, tag.displayName, tag.ifcName, tag.category, tag.module,
    tag.pbs, tag.discipline, ...tag.excelAttributes.map(({ value }) => value)].join(' '));
}

export function geometryRulePredicate({ value, op }) {
  const normalized = words(value);
  const linked = /^(?:с 3d|есть|да|yes|linked|true|1)$/.test(normalized);
  const missing = /^(?:без 3d|нет|no|missing|false|0)$/.test(normalized);
  return (hasGeometry) => (hasGeometry ? linked : missing) !== (op === 'neq');
}

function basePredicate({ field, value, op = 'eq' }) {
  const containsMode = op === 'contains';
  switch (field) {
    case 'category': {
      const normalized = fold(value);
      const kind = classification.get(normalized);
      if (containsMode) {
        return (tag) => fold(tag.category).includes(normalized) || Boolean(kind && kindOfTag(tag) === kind);
      }
      return (tag) => fold(tag.category) === normalized || Boolean(kind && kindOfTag(tag) === kind);
    }
    case 'module': {
      const normalized = moduleNumber(value);
      if (containsMode) {
        const raw = fold(value);
        return (tag) => fold(tag.module).includes(raw) || moduleNumber(tag.module).includes(normalized);
      }
      return (tag) => moduleNumber(tag.module) === normalized;
    }
    case 'status': {
      const normalized = statusKey(value);
      if (containsMode) {
        const raw = fold(value);
        return (tag) => tag.excelAttributes.some((entry) =>
          statusLabels.has(words(entry.label)) && (fold(entry.value).includes(raw) || statusKey(entry.value).includes(normalized)));
      }
      return (tag) => tag.excelAttributes.some((entry) =>
        statusLabels.has(words(entry.label)) && statusKey(entry.value) === normalized);
    }
    case 'text': {
      const normalized = words(value);
      return (tag) => Boolean(normalized && searchableText(tag).includes(normalized));
    }
    default:
      if (containsMode) {
        const raw = fold(value);
        return (tag) => fold(tag[field]).includes(raw);
      }
      if (['code', 'displayName', 'ifcName', 'ifcClass', 'storey'].includes(field)) {
        const raw = fold(value);
        return (tag) => fold(tag[field]) === raw;
      }
      return (tag) => phraseIn(tag[field], value);
  }
}

function rulePredicate(rule) {
  if (rule.field === 'geometry') {
    const predicate = geometryRulePredicate(rule);
    return (tag) => predicate(Boolean(tag.withGeometry));
  }
  const predicate = basePredicate(rule);
  return rule.op === 'neq' ? (tag) => !predicate(tag) : predicate;
}

function ruleMatches(records, rules, fallback = [], match = 'all') {
  const predicates = rules.map(rulePredicate);
  const anyMode = match === 'any';
  const hits = records.filter((tag) => {
    const ok = anyMode
      ? predicates.some((predicate) => predicate(tag))
      : predicates.every((predicate) => predicate(tag));
    if (!ok) return false;
    if (!fallback.length) return true;
    const text = searchableText(tag);
    return fallback.every((term) => text.includes(term));
  });
  return {
    codes: hits.map((tag) => tag.code),
    withGeometry: hits.filter((tag) => tag.withGeometry).length,
    rules
  };
}

export function applyAiSearch(query, raw, records) {
  const generated = decodeModel(raw);
  const modelKind = knownKind(modelValue(generated, 'kind', 'type', 'k'));
  const kind = knownKind(query) || describedKind(query) || modelKind;
  const requestedModule = modelValue(generated, 'module', 'm');
  const module = moduleFromQuery(query) || (
    /(?:^| )(?:модул\p{L}*|module)(?= |$)/u.test(words(query)) ? requestedModule : ''
  );
  const requestedStatus = modelValue(generated, 'status', 's');
  const status = statusFromQuery(query) || (
    /(?:^| )(?:статус\p{L}*|состояни\p{L}*)(?= |$)/u.test(words(query)) ? statusKey(requestedStatus) : ''
  );
  const requestedPbs = modelValue(generated, 'pbs', 'p');
  const pbs = /(?:^| )pbs(?= |$)/.test(words(query)) && phraseIn(query, requestedPbs) ? requestedPbs : '';
  const disciplineValue = modelValue(generated, 'discipline', 'd');
  const discipline = phraseIn(query, disciplineValue) ? disciplineValue : '';
  const suggestedText = modelValue(generated, 'text', 'q');
  const text = phraseIn(query, suggestedText) && !knownKind(suggestedText) &&
    (!module || moduleNumber(suggestedText) !== moduleNumber(module)) &&
    (!status || statusKey(suggestedText) !== status) &&
    ![pbs, discipline].some((value) => value && sameLabel(value, suggestedText))
    ? suggestedText : '';
  const rules = Object.entries({ category: kind ? kinds[kind][0] : '', module,
    status: statusDisplay[status] ?? status, pbs, discipline, text })
    .filter(([, value]) => value).map(([field, value]) => ({ field, value }));
  const explicitAll = /(?:^| )(?:все теги|все оборудование|all tags)(?= |$)/u.test(words(query));
  const fallback = !rules.length && !explicitAll
    ? words(query).split(' ').filter((token) => token && !stopWords.has(token))
    : [];
  const result = rules.length || fallback.length || explicitAll
    ? ruleMatches(records, rules, fallback) : { codes: [], withGeometry: 0, rules };
  return {
    ...result,
    filters: rules.map(({ field, value }) => ({ label: labels[field], value }))
  };
}

export function tagSearchQueries(db) {
  db.function('portal_fold', { deterministic: true, directOnly: true }, fold);
  db.function('portal_search_token', { deterministic: true, directOnly: true }, searchToken);
  const exact = db.prepare('SELECT code FROM tags WHERE portal_fold(code) = ? ORDER BY code');
  const literal = db.prepare(`
    SELECT code FROM tags
    WHERE instr(portal_fold(code), $query) > 0
      OR instr(portal_fold(ifc_name), $query) > 0
      OR instr(portal_fold(display_name), $query) > 0
      OR instr(portal_fold(ifc_class), $query) > 0
      OR instr(portal_fold(category), $query) > 0
      OR instr(portal_fold(module), $query) > 0
      OR instr(portal_fold(pbs), $query) > 0
      OR instr(portal_fold(discipline), $query) > 0
      OR instr(portal_fold(storey), $query) > 0
      OR EXISTS (SELECT 1 FROM json_each(excel_attributes_json) AS e
                  WHERE instr(portal_fold(e.value ->> '$.label'), $query) > 0
                     OR instr(portal_fold(e.value ->> '$.value'), $query) > 0)
      OR EXISTS (SELECT 1 FROM json_each(attributes_json) AS a
                  WHERE instr(portal_fold(a.value), $query) > 0)
    ORDER BY code
  `);
  const records = db.prepare(`
    SELECT code, ifc_name AS ifcName, ifc_class AS ifcClass, display_name AS displayName,
           category, module, pbs, discipline, storey, excel_attributes_json,
           EXISTS (SELECT 1 FROM tag_geometry WHERE tag_code = tags.code) AS withGeometry
    FROM tags ORDER BY code
  `);
  const searchable = () => records.all().map(({ excel_attributes_json, ...row }) =>
    ({ ...row, excelAttributes: JSON.parse(excel_attributes_json) }));
  const projectRows = db.prepare(`SELECT code, display_name AS displayName, ifc_name AS ifcName,
    ifc_class AS ifcClass, category, module, pbs, discipline, storey, attributes_json, excel_attributes_json
    FROM tags ORDER BY code`);
  return {
    project(query) {
      const needle = searchToken(query);
      const matches = [];
      if (needle) for (const row of projectRows.all()) {
        const { attributes_json, excel_attributes_json, ...fields } = row;
        const fieldValues = [...Object.entries(fields), ...Object.entries(JSON.parse(attributes_json || '{}')),
          ...JSON.parse(excel_attributes_json || '[]').flatMap(a => [[a.label, a.value], [a.label, a.label]])];
        const found = fieldValues.find(([, value]) => searchToken(value).includes(needle));
        if (!found) continue;
        const [field, value] = found;
        const kind = field === 'code' && searchToken(row.code) === needle ? 'exactCode' : 'literal';
        matches.push({ code: row.code, field, value, kind });
      }
      matches.sort((a, b) => Number(b.kind === 'exactCode') - Number(a.kind === 'exactCode'));
      return { codes: matches.map(m => m.code), reasons: Object.fromEntries(matches.map(m => [m.code, m])) };
    },
    exact(query) {
      const value = fold(query);
      if (!value) return [];
      const ids = exact.all(value);
      return (ids.length ? ids : literal.all({ query: value })).map(({ code }) => code);
    },
    resolve: (query, raw) => applyAiSearch(query, raw, searchable()),
    rules: (rules, match = 'all') => ruleMatches(searchable(), readRules(rules), [], match === 'any' ? 'any' : 'all')
  };
}
