import { TagSetError } from '../catalog/tag-sets.mjs';
import { searchToken } from './project-query.mjs';
import { exactTagKey } from '../catalog/tag-identity.mjs';

const types = new Set(['text', 'number', 'date', 'boolean']);
const comparisonOps = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);
const present = value => value != null && (typeof value !== 'string' || value.trim() !== '');
const invalid = message => { throw new TagSetError(400, message); };

function civilDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (year < 1 || year > 9999 || date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function datasetDate(value, { date1904 = false } = {}) {
  if (!present(value)) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
  if (typeof value === 'string') {
    const text = value.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.exec(text);
    if (iso) return civilDate(+iso[1], +iso[2], +iso[3]);
    const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
    if (local) return civilDate(+local[3], +local[2], +local[1]);
    if (!/^\d+(?:[.,]\d+)?$/.test(text)) return null;
    value = Number(text.replace(',', '.'));
  }
  if (!Number.isFinite(value) || value < 0) return null;
  const serial = Math.floor(value);
  // Excel's 1900 calendar contains the fictitious 29 February (serial 60).
  if ((!date1904 && serial === 60) || serial > (date1904 ? 2957003 : 2958465)) return null;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
  const days = serial - (!date1904 && serial > 60 ? 1 : 0);
  return new Date(epoch + days * 86400000).toISOString().slice(0, 10);
}

function numberValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(text)) return null;
  const number = Number(text.replace(/[ \u00a0\u202f]/g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (['да', 'true', 'истина', '1'].includes(text)) return true;
  if (['нет', 'false', 'ложь', '0'].includes(text)) return false;
  return null;
}

function convert(value, type, sheet, exact = false) {
  if (!present(value)) return null;
  if (type === 'number') return numberValue(value);
  if (type === 'date') return datasetDate(value, sheet);
  if (type === 'boolean') return booleanValue(value);
  return exact ? String(value) : String(value).trim();
}

function inferType(sheet, index) {
  const col = sheet.columns[index];
  if (types.has(col.type)) return col.type;
  if (col.isTag) return 'text';
  let previous;
  for (const row of sheet.rows) {
    const raw = row.values[index];
    if (!present(raw)) continue;
    let type = 'text';
    if (typeof raw === 'boolean' || /^(?:да|нет|true|false)$/i.test(String(raw))) type = 'boolean';
    else if (raw instanceof Date || (typeof raw === 'string' && /^(?:\d{4}-|\d{1,2}\.\d{1,2}\.)/.test(raw.trim()) && datasetDate(raw))) type = 'date';
    else if (numberValue(raw) != null && !(typeof raw === 'string' && /^[+-]?0\d/.test(raw.trim()))) type = 'number';
    if (type === 'text' || (previous && type !== previous)) return 'text';
    previous = type;
  }
  return previous || 'text';
}

function compareValues(left, op, right) {
  if (left === null || right === null) return null;
  if (typeof left === 'string') left = searchToken(left);
  if (typeof right === 'string') right = searchToken(right);
  switch (op) {
    case 'eq': return left === right;
    case 'ne': return left !== right;
    case 'gt': return left > right;
    case 'gte': return left >= right;
    case 'lt': return left < right;
    case 'lte': return left <= right;
    default: return false;
  }
}

function origin(sheet, row, role) {
  return { role, tableId: sheet.tableId, source: sheet.source, sheet: sheet.sheet,
    rowNumber: row.rowNumber, importedAt: sheet.importedAt ?? null };
}

const warningLabels = {
  ambiguousRight: 'Строки основной таблицы имеют несколько совпадений справа; поля второй таблицы оставлены пустыми.',
  duplicateLeft: 'Повторяющиеся ключи в основной таблице.',
  duplicateRight: 'Повторяющиеся ключи во второй таблице.',
  unmatched: 'Для строк основной таблицы не найден ключ во второй таблице.',
  missingKey: 'В строках основной таблицы отсутствует ключ соединения.',
  missingRightKey: 'Строки второй таблицы с пустым или нераспознанным ключом исключены из соединения.',
  invalidValue: 'Значения источника не удалось преобразовать к выбранному типу.',
  missingDue: 'В исходных строках срок отсутствует, не распознан или недоступен через соединение; просрочка для них не определена.',
  deduplicatedMeasure: 'Число второй таблицы учтено один раз для повторяющихся ссылок на ту же строку.',
  conflictingMeasureGroups: 'Строки второй таблицы относятся к нескольким группам. Их значения включены в общий итог один раз.',
  unassignedWork: 'Записи без назначения включены в итог один раз.',
  missingMeasure: 'В строках результата отсутствует числовое значение показателя.'
};

function warningsCollector() {
  const notices = new Map();
  return {
    add(code, example) {
      if (!notices.has(code)) notices.set(code, { code, count: 0, message: warningLabels[code], examples: [] });
      const notice = notices.get(code);
      notice.count++;
      if (example && notice.examples.length < 5) notice.examples.push(example);
    },
    list: () => [...notices.values()]
  };
}

function sourceFields(sheets, recipe) {
  const overrides = new Map();
  if (recipe.fields != null && !Array.isArray(recipe.fields)) invalid('Некорректный список полей набора.');
  for (const field of recipe.fields || []) {
    if (!field || !types.has(field.type) || overrides.has(field.ref)) invalid('Некорректное поле или тип данных.');
    overrides.set(field.ref, field.type);
  }
  const fields = new Map();
  for (const [role, sheet] of sheets) {
    sheet.columns.forEach((column, index) => {
      const ref = role + ':' + column.letter;
      const due = recipe.calculation?.kind === 'overdue' &&
        [recipe.calculation.field, recipe.calculation.completedField].includes(ref);
      const type = overrides.get(ref) || (due ? 'date' : inferType(sheet, index));
      fields.set(ref, { ref, label: column.label, type, role, index, letter: column.letter,
        tableId: sheet.tableId, source: sheet.source, sheet: sheet.sheet, isTag: Boolean(column.isTag) });
    });
  }
  for (const ref of overrides.keys()) if (!fields.has(ref)) invalid('Неизвестное поле: ' + ref);
  return fields;
}

function fieldIn(fields, ref, role) {
  const field = fields.get(ref);
  if (!field || (role && field.role !== role)) invalid('Поле набора не найдено: ' + String(ref ?? ''));
  return field;
}

function makeCalculation(spec, fields) {
  if (!spec) return null;
  const ref = 'calc:' + spec.kind;
  let evaluate, label;
  if (spec.kind === 'overdue') {
    const late = spec.rule === 'late-completion';
    label = late ? 'Завершено с опозданием' : spec.completedField ? 'Открытая просрочка на дату' : 'Плановый срок прошёл';
    const due = fieldIn(fields, spec.field);
    const completed = spec.completedField ? fieldIn(fields, spec.completedField) : null;
    if (late && !completed) invalid('Укажите фактическую дату завершения.');
    const asOf = datasetDate(spec.asOf);
    if (!asOf || due.type !== 'date' || (completed && completed.type !== 'date')) invalid('Для просрочки укажите дату среза и поля типа «дата».');
    evaluate = (values, raw, right) => {
      const deadline = values[due.ref];
      if (deadline === null) return null;
      if (deadline >= asOf) return false;
      if (!completed) return true;
      if (completed.role === 'R' && !right) return null;
      const actual = values[completed.ref];
      if (actual === null) return present(raw(completed)) ? null : !late;
      if (late) return actual <= asOf && actual > deadline;
      return actual > asOf;
    };
  } else if (spec.kind === 'compare') {
    label = 'Сравнение полей';
    const a = fieldIn(fields, spec.left), b = fieldIn(fields, spec.right);
    if (!comparisonOps.has(spec.op) || a.type !== b.type) invalid('Для сравнения выберите поля одного типа и операцию.');
    evaluate = values => compareValues(values[a.ref], spec.op, values[b.ref]);
  } else invalid('Неизвестный вид вычисления.');
  fields.set(ref, { ref, label, type: 'boolean', role: 'calculated' });
  return { ref, evaluate };
}

function makeFilters(specs, fields) {
  if (specs == null) return [];
  if (!Array.isArray(specs)) invalid('Некорректный список фильтров.');
  return specs.map(spec => {
    const field = fieldIn(fields, spec?.field);
    const { op } = spec;
    if (op === 'empty') return values => values[field.ref] === null;
    if (op === 'notEmpty') return values => values[field.ref] !== null;
    if (op === 'contains' && field.type === 'text' && present(spec.value)) {
      const needle = searchToken(spec.value);
      return values => values[field.ref] !== null && searchToken(values[field.ref]).includes(needle);
    }
    if (!comparisonOps.has(op)) invalid('Операция фильтра не подходит для выбранного поля.');
    const value = convert(spec.value, field.type, undefined, field.isTag);
    if (value === null) invalid('Введите значение фильтра выбранного типа.');
    return values => compareValues(values[field.ref], op, value) === true;
  });
}

function makeJoin(recipe, left, right, fields, notices) {
  if (!right) return null;
  const leftKey = fieldIn(fields, recipe.join?.left, 'L');
  const rightKey = fieldIn(fields, recipe.join?.right, 'R');
  if (leftKey.type !== rightKey.type) invalid('Ключи соединения должны иметь одинаковый тип.');
  const exact = recipe.join.mode === 'exact-tag' || ((leftKey.isTag || rightKey.isTag) && recipe.join.mode !== 'text');
  const keyFor = (row, field, sheet) => {
    const value = convert(row.values[field.index], field.type, sheet, exact);
    if (typeof value !== 'string') return value;
    return exact ? exactTagKey(value) : searchToken(value);
  };
  const rightIndex = new Map();
  for (const row of right.rows) {
    const key = keyFor(row, rightKey, right);
    if (key === null) {
      notices.add('missingRightKey', { ...origin(right, row, 'R'), letter: rightKey.letter, ref: rightKey.ref });
      continue;
    }
    let group = rightIndex.get(key);
    if (!group) { group = { count: 0, first: row, examples: [], members: [] }; rightIndex.set(key, group); }
    group.count++;
    if (recipe.metric?.field?.startsWith('R:')) group.members.push(row);
    if (group.examples.length < 10) group.examples.push(row);
    if (group.count === 2) notices.add('duplicateRight', origin(right, row, 'R'));
  }
  const leftKeys = new Map();
  return row => {
    const key = keyFor(row, leftKey, left);
    if (key === null) return { status: 'missingKey' };
    const count = (leftKeys.get(key) || 0) + 1;
    leftKeys.set(key, count);
    if (count === 2) notices.add('duplicateLeft', origin(left, row, 'L'));
    const found = rightIndex.get(key);
    if (!found) return { status: 'unmatched' };
    if (found.members.length > 1) return {status:'matched',members:found.members};
    if (found.count > 1) {
      found.candidates ??= found.examples.map(candidate => origin(right, candidate, 'R'));
      return { status: 'ambiguous', count: found.count, candidates: found.candidates };
    }
    return { status: 'matched', row: found.first };
  };
}

function groupLabel(value) {
  if (value === null) return '(Пусто)';
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return String(value);
}

function aggregate(rows, groupField, metric, notices) {
  const groups = new Map(), rightMeasures = new Map();
  const total = { sum: 0, correction: 0, contributing: 0 };
  const unallocated = { sum: 0, correction: 0, contributing: 0 };
  function add(target, value) {
    // Compensated addition keeps small line items alongside large quantities.
    const adjusted = value - target.correction;
    const next = target.sum + adjusted;
    target.correction = (next - target.sum) - adjusted;
    target.sum = next;
    target.contributing++;
  }
  for (const row of rows) {
    const noAssignment = metric.field && groupField && groupField.role !== metric.field.role &&
      (row.joinStatus !== 'matched' || row.values[groupField.ref] == null);
    const category = groupField ? row.values[groupField.ref] : null;
    const key = groupField ? JSON.stringify([groupField.type, category]) : null;
    row.groupKey = key;
    if (!groups.has(key)) groups.set(key, { key, label: groupField ? groupLabel(category) : 'Все строки',
      category, rowCount: 0, untaggedRows: 0, sum: 0, correction: 0, contributing: 0, tags: new Set() });
    const group = groups.get(key);
    group.rowCount++;
    if (!row.tags.length) group.untaggedRows++;
    for (const tag of row.tags) group.tags.add(tag);
    if (metric.op === 'count') continue;
    const value = row.values[metric.field.ref];
    if (value === null) { notices.add('missingMeasure', row.origins[0]); continue; }
    if (metric.field.role !== 'R') {
      add(noAssignment ? unallocated : group, value); add(total, value);
      if (noAssignment) notices.add('unassignedWork',row.origins[0]);
      continue;
    }
    const right = row.origins.find(o=>o.role==='R');
    const existing = rightMeasures.get(right.rowNumber);
    if (!existing) {
      rightMeasures.set(right.rowNumber, { group, value, origin: right, conflict: noAssignment });
      if (noAssignment) notices.add('unassignedWork', right);
    } else if (existing.group === group) {
      notices.add('deduplicatedMeasure', right);
    } else if (!existing.conflict) {
      existing.conflict = true;
      notices.add('conflictingMeasureGroups', right);
    }
  }
  for (const entry of rightMeasures.values()) {
    add(entry.conflict ? unallocated : entry.group, entry.value);
    add(total, entry.value);
  }
  const valueOf = summary => summary.contributing ? summary.sum : null;
  return {
    groups: [...groups.values()].map(group => ({ key: group.key, label: group.label, category: group.category,
      rowCount: group.rowCount, untaggedRows: group.untaggedRows,
      value: metric.op === 'count' ? group.rowCount : valueOf(group), tags: [...group.tags] })),
    value: metric.op === 'count' ? rows.length : valueOf(total),
    unallocatedValue: valueOf(unallocated)
  };
}

export function evaluateDataset(recipe, sheets) {
  if (!recipe || typeof recipe !== 'object' || !Array.isArray(sheets)) invalid('Некорректное описание набора данных.');
  if (recipe.grain && recipe.grain !== 'row') invalid('Поддерживается детализация по строке основной таблицы.');
  const select = id => {
    const sheet = sheets.find(item => String(item.tableId) === String(id));
    if (!sheet) invalid('Исходная таблица не найдена: ' + String(id ?? ''));
    return sheet;
  };
  const left = select(recipe.leftTableId);
  const right = present(recipe.rightTableId) ? select(recipe.rightTableId) : null;
  if (!right && recipe.join?.right) invalid('Для соединения укажите вторую таблицу.');
  const selected = right ? [['L', left], ['R', right]] : [['L', left]];
  const fields = sourceFields(selected, recipe);
  const columns = [...fields.values()];
  const leftFields = columns.filter(field => field.role === 'L'), rightFields = columns.filter(field => field.role === 'R');
  const notices = warningsCollector();
  const join = makeJoin(recipe, left, right, fields, notices);
  const calculation = makeCalculation(recipe.calculation, fields);
  const dueField = recipe.calculation?.kind === 'overdue' ? fields.get(recipe.calculation.field) : null;
  const predicates = makeFilters(recipe.filters, fields);
  const groupField = recipe.groupBy ? fieldIn(fields, recipe.groupBy) : null;
  const metric = { op: recipe.metric?.op || 'count' };
  if (metric.op === 'sum') {
    metric.field = fieldIn(fields, recipe.metric.field);
    if (metric.field.type !== 'number') invalid('Для суммы выберите числовое поле.');
    if (recipe.metric.factKey) {
      const keyField = fieldIn(fields, recipe.metric.factKey, metric.field.role);
      if (keyField.type !== 'text') invalid('Ключ записи должен иметь тип «Текст».');
      const records = metric.field.role === 'L' ? left.rows : right.rows;
      const keys = new Set();
      for (const row of records) {
        const value = row.values[keyField.index];
        const key = value != null ? exactTagKey(String(value)) : '';
        if (!key || keys.has(key)) invalid('Ключ записи пуст или повторяется в строке ' + row.rowNumber + '.');
        keys.add(key);
      }
    }
  } else if (metric.op !== 'count') invalid('Неизвестный показатель. Доступны количество и сумма.');

  const project = (row, sheet, sourceColumns) => {
    const values = {};
    for (const field of sourceColumns) {
      const original = row?.values[field.index];
      const value = convert(original, field.type, sheet, field.isTag);
      if (value === null && present(original))
        notices.add('invalidValue', { ...origin(sheet, row, field.role), letter: field.letter, ref: field.ref });
      values[field.ref] = value;
    }
    return values;
  };
  const emptyRight = project(null, right, rightFields), projectedRight = new WeakMap();
  const rows = [], tags = new Set();
  let missingDueRows = 0, untaggedRows = 0;
  const measuredRight = metric.field?.role === 'R';
  function* joinedRows() {
    const included = new Set();
    let expanded = 0;
    for (const item of left.rows) {
      const match = join ? join(item) : {status:'single'};
      if (!measuredRight) { yield {item, match, linked:match.row}; continue; }
      if (!match.row && !match.members) {
        notices.add(match.status, origin(left,item,'L'));
        continue;
      }
      for (const linked of match.members || [match.row]) {
        if (++expanded > 500000) invalid('Соединение создаёт больше 500 000 строк. Уточните ключ или отбор.');
        included.add(linked);
        yield {item,match,linked};
      }
    }
    if (measuredRight) for (const linked of right.rows) {
      if (!included.has(linked)) yield {item:null,match:{status:'unmatched'},linked};
    }
  }
  const rejected = new Set(), accepted = new Set();
  for (const {item,match,linked} of joinedRows()) {
    const source = item ? origin(left,item,'L') : origin(right,linked,'R');
    const origins = item ? [source] : [];
    if (!item) notices.add('unmatched',source);
    if (linked) {
      origins.push(origin(right, linked, 'R'));
      if (!projectedRight.has(linked)) projectedRight.set(linked, project(linked, right, rightFields));
    } else if (join) notices.add(match.status === 'ambiguous' ? 'ambiguousRight' : match.status, source);
    const values = Object.assign(project(item, left, leftFields), linked ? projectedRight.get(linked) : emptyRight);
    if (dueField && values[dueField.ref] === null) {
      missingDueRows++;
      const location = origins.find(o=>o.role===dueField.role) ?? source;
      notices.add('missingDue', { ...location, ref: dueField.ref,
        ...(location.role === dueField.role && { letter: dueField.letter }) });
    }
    if (calculation) {
      const original = field => (field.role === 'L' ? item : linked)?.values[field.index];
      values[calculation.ref] = calculation.evaluate(values, original, linked);
    }
    const fact = measuredRight ? linked : item;
    if (!predicates.every(test => test(values))) { rejected.add(fact); continue; }
    accepted.add(fact);
    const rowTags = [...new Set([item?.code, linked?.code].filter(present))];
    if (!rowTags.length) untaggedRows++;
    for (const code of rowTags) tags.add(code);
    const key = item ? left.tableId + ':' + item.rowNumber + (match.members ? ':R:' + linked.rowNumber : '') : 'R:' + right.tableId + ':' + linked.rowNumber;
    rows.push({ key, values, origins, tags: rowTags, joinStatus: match.status,
      ...(match.candidates && { joinCandidateCount: match.count, joinCandidateOrigins: match.candidates }) });
  }
  const summary = aggregate(rows, groupField, metric, notices);
  const warnings = notices.list();
  if (summary.unallocatedValue !== null) {
    const message = warnings.find(item => item.code === 'conflictingMeasureGroups' || item.code === 'unassignedWork');
    const amount = summary.unallocatedValue.toLocaleString('ru', { maximumSignificantDigits: 16 });
    message.message += ' Не распределено по группам: ' + amount + '.';
  }
  // Read physical source cells independently of the projected join values.
  const measured = measuredRight ? right : left;
  const keyColumn = recipe.metric?.op === 'sum' && recipe.metric.factKey ? fields.get(recipe.metric.factKey) : null;
  const sourceFacts = [];
  for (const row of measured.rows) {
    if (rejected.has(row) && !accepted.has(row)) continue;
    const key = keyColumn ? convert(row.values[keyColumn.index],'text',measured,true) : measured.tableId+':'+row.rowNumber;
    const value = metric.field ? numberValue(row.values[metric.field.index]) : 1;
    sourceFacts.push([key, value, measured.tableId, row.rowNumber]);
  }
  if (sourceFacts.length !== accepted.size) invalid('Потеря исходной записи при соединении. Проверьте ключи.');
  return { columns: [...fields.values()], rows, groups: summary.groups, tags: [...tags], sourceFacts,
    totals: { factCount:sourceFacts.length, sourceCount:measured.rows.length, inputRows: measuredRight ? Math.max(rows.length,measured.rows.length) : left.rows.length, filteredRows: rows.length, value: summary.value, untaggedRows,
      unallocatedValue: summary.unallocatedValue, ...(dueField && { missingDueRows }) },
    warnings };
}
