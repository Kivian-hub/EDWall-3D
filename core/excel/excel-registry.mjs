import { exactTagKey } from '../catalog/tag-identity.mjs';

export const excelFields = {
  displayName: 'Наименование',
  category: 'Класс',
  module: 'Модуль',
  pbs: 'PBS',
  discipline: 'Дисциплина',
  storey: 'Уровень'
};

export const excelLimits = { rows: 100000, columns: 200, body: 48 * 1024 * 1024 };

export function columnLetter(index) {
  let label = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) {
    label = String.fromCharCode(65 + (number - 1) % 26) + label;
  }
  return label;
}

export function tagKey(code) {
  return code.trim().normalize('NFC').toLocaleUpperCase('ru');
}

const tagHeading = /^(?:tags?|tag(?:name|no|number|id|code)|т[еэ]ги?|(?:имя|название|номер|код|идентификатор)т[еэ]га|позиция|поз|(?:номер|код)позиции|обозначение|позиционноеобозначение|equipment(?:no|number|tag)|т[еэ]г(?:прибора|оборудования|элемента))$/;
const possibleHeading = /^(?:объект|имяобъекта|имя|name|код|code|id|номероборудования|кодоборудования|оборудование|идентификатор)$/;

function headingKey(value) {
  return typeof value === 'string' ? value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') : '';
}

// Class IDs and coordination references often look exactly like asset tags.
// A genuine tag heading still takes precedence over the other columns.
export function isReferenceSheet(headers) {
  const keys = headers.map(headingKey);
  if (keys.some(key => tagHeading.test(key))) return false;
  const journal = keys.some(key => /^(?:событие|event)$/.test(key)) &&
    keys.some(key => /^(?:дата|date|timestamp)$/.test(key));
  const modelReferences = keys.some(key => /^(?:recordid|idзаписи|идентификаторзаписи)$/.test(key)) &&
    keys.some(key => /^(?:ifc)?globalid/.test(key));
  return journal || modelReferences || (keys.some(key => /^(?:idкласса|классid|classid|idclass)$/.test(key)) &&
    keys.some(key => /^(?:класс|class|идполя|idполя|fieldid)$/.test(key))) ||
    (keys.length > 1 && keys.some(key => /^(?:коллизия|(?:код|номер|id)коллизии|clash(?:id|code|number|no)?)$/.test(key)));
}

function headingScore(value) {
  const key = headingKey(value);
  if (tagHeading.test(key)) return 40;
  if (possibleHeading.test(key)) return 6;
  return 0;
}

export function registeredTagColumn(headers, rows, knownCodes) {
  const candidates = headers.flatMap((header, index) => headingScore(header) === 40 &&
    rows.some(row => {
      const cell = row[index];
      return (typeof cell === 'string' || typeof cell === 'number') && knownCodes.has(tagKey(String(cell)));
    }) ? [index] : []);
  return candidates.length === 1 ? candidates[0] : null;
}

function resemblesTag(value) {
  return typeof value === 'string' && value.length <= 120 && /\p{L}/u.test(value) && /\d/.test(value) &&
    /^[\p{L}\p{N}/=][\p{L}\p{N}._/=:()-]+$/u.test(value.trim());
}

export function suggestTagColumn(headers, rows, knownCodes) {
  if (isReferenceSheet(headers)) return { index: -1, score: 0 };
  const sample = rows.slice(0, 80);
  let best = { index: -1, score: 0 };
  for (const [index, heading] of headers.entries()) {
    const values = sample.map((row) => row[index]).filter((value) => value != null && value !== '');
    if (!values.length) continue;
    const matches = values.filter((value) => knownCodes.has(tagKey(String(value)))).length;
    const shaped = values.filter(resemblesTag).length;
    const headingWeight = headingScore(heading);
    const evidence = 26 * matches / values.length + 16 * shaped / values.length;
    const score = headingWeight + evidence;
    if (score > best.score && (headingWeight || matches || (shaped && score >= 9))) best = { index, score };
  }
  return best;
}

export function suggestHeaderRow(data, knownCodes) {
  const first = data.findIndex((row) => row.some((value) => value != null && value !== ''));
  if (first < 0) return 1;
  let best = { row: first + 1, score: 0 };
  const end = Math.min(data.length, first + 20);
  for (let at = first; at < end; at++) {
    const headings = data[at];
    if (isReferenceSheet(headings) && !best.score) return at + 1;
    if (!headings.some((value) => headingScore(value))) continue;
    const { index, score } = suggestTagColumn(headings, data.slice(at + 1, at + 81), knownCodes);
    if (index >= 0 && headingScore(headings[index]) && score > best.score) best = { row: at + 1, score };
  }
  if (best.score > 0) return best.row;
  const sample = data.slice(first, first + 80);
  const width = sample.reduce((max, row) => Math.max(max, row.length), 0);
  const { index } = suggestTagColumn(Array(Math.min(width, excelLimits.columns)).fill(''), sample, knownCodes);
  if (index >= 0) {
    const firstTag = sample.slice(0, 20).findIndex((row) => resemblesTag(row[index]) || knownCodes.has(tagKey(String(row[index]))));
    if (firstTag === 0) return 0;
    for (let previous = firstTag - 1; previous >= 0; previous--) {
      if (sample[previous][index] != null && sample[previous][index] !== '') return first + previous + 1;
    }
  }
  return first + 1;
}

// Do not replace a leading reference table with a support sheet just because
// its revision numbers or secondary object identifiers resemble tags.
export function suggestWorksheet(sheets, knownCodes) {
  let best = { index: 0, score: 0 };
  let referenceFirst = false;
  for (const [index, { data }] of sheets.entries()) {
    const headerRow = suggestHeaderRow(data, knownCodes);
    const headers = data[headerRow - 1] ?? data[0]?.map(() => '') ?? [];
    if (index === 0) referenceFirst = isReferenceSheet(headers);
    if (referenceFirst && !headers.some(header => tagHeading.test(headingKey(header)))) continue;
    const { score } = suggestTagColumn(headers, data.slice(headerRow, headerRow + 80), knownCodes);
    if (score > best.score) best = { index, score };
  }
  return best.index;
}

function cellValue(value, allowPartial, isTag) {
  if (typeof value === 'string') {
    const result = isTag ? exactTagKey(value) : value.trim();
    const limit = allowPartial ? 32767 : 8192;
    if (result.length > limit) throw new Error('В одной из ячеек больше ' + limit + ' символов.');
    return result || null;
  }
  if (typeof value === 'boolean' || Number.isFinite(value)) return value;
  if (value == null) return null;
  throw new Error('В таблице есть неподдерживаемое значение.');
}

export function prepareRegistry(input, { captureSources = false } = {}) {
  if (!input || !Array.isArray(input.headers) || !input.headers.length || input.headers.length > excelLimits.columns) {
    throw new Error('Выберите строку заголовков. На листе допускается до 200 столбцов.');
  }
  if (!Array.isArray(input.rows) || input.rows.length > excelLimits.rows) {
    throw new Error('На листе допускается до 100 000 строк данных.');
  }
  const { tagColumn, headerRow, allowPartial = false } = input;
  if (!Number.isInteger(tagColumn) || tagColumn < 0 || tagColumn >= input.headers.length) {
    throw new Error('Выберите столбец с тегом.');
  }
  if (!Number.isInteger(headerRow) || headerRow < (allowPartial ? 0 : 1)) throw new Error('Укажите номер строки заголовков.');

  const mapping = input.mapping ?? {};
  const headers = input.headers.map((value, index) => {
    if (typeof value !== 'string' || value.length > 300) throw new Error('Заголовок столбца должен содержать до 300 символов.');
    return value.trim() || 'Столбец ' + columnLetter(index);
  });
  const headerCounts = new Map();
  for (const name of headers) {
    const key = tagKey(name);
    headerCounts.set(key, (headerCounts.get(key) ?? 0) + 1);
  }
  for (const key of Object.keys(mapping)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= headers.length || String(index) !== key) {
      throw new Error('Не найден столбец из настроек импорта.');
    }
  }
  const used = new Set();
  const columns = headers.map((name, index) => {
    if (index === tagColumn) return { target: 'tag', label: name };
    const target = mapping[index] ?? 'extra';
    if (target !== 'extra' && target !== 'skip') {
      if (!Object.hasOwn(excelFields, target)) throw new Error('Неизвестное поле карточки.');
      if (used.has(target)) throw new Error('Поле «' + excelFields[target] + '» выбрано более одного раза.');
      used.add(target);
    }
    const label = headerCounts.get(tagKey(name)) > 1 ? name + ' (' + columnLetter(index) + ')' : name;
    return { target, label };
  });

  const unique = new Map();
  let noTag = 0;
  let duplicates = 0;
  let invalidTags = 0;
  const conflicts = new Set();
  for (const [index, row] of input.rows.entries()) {
    const line = headerRow + index + 1;
    if (!Array.isArray(row) || row.length > columns.length) throw new Error('Проверьте столбцы в строке ' + line + '.');
    const values = row.map((cell, i) => cellValue(cell, allowPartial, i === tagColumn));
    if (values.every((value) => value === null)) continue;
    const cell = values[tagColumn];
    if (cell == null) {
      noTag++;
      continue;
    }
    if (typeof cell === 'boolean' || String(cell).length > 120) {
      if (allowPartial) {
        invalidTags++;
        continue;
      }
      throw new Error('В строке ' + line + ' нужен текстовый или числовой тег длиной до 120 символов.');
    }
    const code = String(cell).normalize('NFC');
    const key = exactTagKey(code);
    let record = unique.get(key);
    if (record) duplicates++;
    else {
      record = { code, values: [], disputed: new Set() };
      unique.set(key, record);
    }

    for (const [column, value] of values.entries()) {
      if (value === null || ['skip', 'tag'].includes(columns[column].target)) continue;
      const previous = record.values[column];
      if (previous && previous.value !== value) {
        if (allowPartial) {
          record.disputed.add(column);
          conflicts.add(record.code + '\u0000' + column);
          continue;
        }
        throw new Error('Тег «' + code + '»: столбец «' + columns[column].label +
          '» содержит разные значения в строках ' + previous.line + ' и ' + line + '.');
      }
      if (!previous) record.values[column] = { value, line };
    }
  }
  if (!unique.size) throw new Error('Под заголовками нет строк с тегами.');

  const records = [...unique.values()].map(({ code, values, disputed }) => {
    const fields = {};
    const attributes = [];
    const chosenCells = [];
    for (const [column, item] of values.entries()) {
      if (!item) continue;
      const { target, label } = columns[column];
      if (captureSources) chosenCells.push([column, item.line]);
      if (target === 'extra') attributes.push({ label, value: item.value });
      else fields[target] = typeof item.value === 'boolean' ? (item.value ? 'Да' : 'Нет') : String(item.value);
    }
    return { code, fields, attributes, ...(captureSources && { chosenCells, disputed }) };
  });
  return { records, duplicates, noTag, conflicts: conflicts.size, invalidTags, ...(captureSources && { columns }) };
}
