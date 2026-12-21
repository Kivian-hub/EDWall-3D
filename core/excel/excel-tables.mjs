import { columnLetter, registeredTagColumn, tagKey } from './excel-registry.mjs';
import { fold } from '../catalog/tag-search.mjs';
import { searchToken } from '../dataset/project-query.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';
import { nwdSheetKind } from './excel-nwd-workbook.mjs';
import { exactTagKey } from '../catalog/tag-identity.mjs';

const pageSize = 75;
const metadata = `
  SELECT id, set_id AS setId, workbook_id AS workbookId, name, source_file AS source, sheet_name AS sheet,
         CASE WHEN json_type(columns_json) = 'object' THEN 0 ELSE header_row END AS headerRow,
         row_count AS rowCount, imported_at AS importedAt
    FROM excel_tables`;

function linkedTag(cell, codes, identity = exactTagKey) {
  return typeof cell === 'string' || typeof cell === 'number' ? codes.get(identity(String(cell))) ?? null : null;
}

export function repairRegistryWorkbookCompanions(db) {
  const companions = db.prepare(`
    SELECT t.id, t.sheet_name AS sheet, t.columns_json FROM excel_tables t
    WHERE t.set_id IS NULL AND t.workbook_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM excel_import_origins o JOIN excel_tables main ON main.id = o.table_id
      WHERE main.id < t.id AND main.workbook_id = t.workbook_id AND main.name = t.name
        AND main.source_file = t.source_file AND main.imported_at = t.imported_at
    )`).all();
  if (!companions.length) return;
  const codes = new Map(db.prepare('SELECT code FROM tags').all().map(({ code }) => [exactTagKey(code), code]));
  const knownCodes = new Set([...codes.keys()].map(tagKey));
  const readRows = db.prepare('SELECT row_number, cells_json FROM excel_table_rows WHERE table_id = ?');
  const assignCode = db.prepare('UPDATE excel_table_rows SET tag_code = ? WHERE table_id = ? AND row_number = ? AND tag_code IS NULL');
  const assignColumn = db.prepare('UPDATE excel_tables SET columns_json = ? WHERE id = ?');
  for (const companion of companions) {
    const stored = JSON.parse(companion.columns_json);
    const columns = Array.isArray(stored) ? stored : stored.columns;
    const labels = columns.map(({ label }) => label);
    if (columns.some(column => column.isTag) || nwdSheetKind(companion.sheet, labels)) continue;
    const rows = readRows.all(companion.id);
    const values = rows.map(row => JSON.parse(row.cells_json));
    const index = registeredTagColumn(labels, values, knownCodes);
    if (index == null) continue;
    columns[index].isTag = true;
    assignColumn.run(JSON.stringify(stored), companion.id);
    for (const [i, row] of rows.entries()) {
      const code = linkedTag(values[i][index], codes);
      if (code) assignCode.run(code, companion.id, row.row_number);
    }
  }
}

export function excelTableQueries(db, removeSources) {
  const workbookList = db.prepare('SELECT id, name, length(contents) AS sizeBytes FROM excel_workbooks ORDER BY id DESC');
  const bookById = db.prepare('SELECT name, contents FROM excel_workbooks WHERE id = ?');
  const saveBook = db.prepare('INSERT INTO excel_workbooks (name, contents) VALUES (?, ?) RETURNING id');
  const sameBook = db.prepare('SELECT id FROM excel_workbooks WHERE name=? AND contents=? LIMIT 1');
  const bookSheets = db.prepare('SELECT id FROM excel_tables WHERE workbook_id=? OR (workbook_id IS NULL AND source_file=?)');
  const deleteSheets = db.prepare('DELETE FROM excel_tables WHERE id IN (SELECT value FROM json_each(?))');
  const deleteBook = db.prepare('DELETE FROM excel_workbooks WHERE id=?');
  const list = db.prepare(metadata + ' ORDER BY id DESC');
  const find = db.prepare(metadata.replace('SELECT id', 'SELECT columns_json, id') + ' WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO excel_tables (set_id, workbook_id, name, source_file, sheet_name, header_row, columns_json, row_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
  `);
  const insertRow = db.prepare(`
    INSERT INTO excel_table_rows (table_id, row_number, tag_code, cells_json) VALUES (?, ?, ?, ?)
  `);
  const geometryFilter = `($geometry = '' OR CASE $geometry
    WHEN 'linked' THEN r.tag_code IN (SELECT value FROM json_each($linked))
    WHEN 'missing' THEN r.tag_code IS NULL OR r.tag_code NOT IN (SELECT value FROM json_each($excluded))
  END)`;
  const filter = `r.table_id = $id AND ${geometryFilter} AND ($query = '' OR CASE WHEN $tagIndex >= 0
    THEN instr(portal_fold(coalesce(r.tag_code, json_extract(r.cells_json, '$[' || cast($tagIndex as integer) || ']'))), $query) > 0
    ELSE EXISTS (SELECT 1 FROM json_each(r.cells_json) AS c WHERE instr(portal_fold(c.value), $query) > 0)
    END) AND NOT EXISTS (
      SELECT 1 FROM json_each($filters) AS f
      WHERE NOT EXISTS (
        SELECT 1 FROM json_each(f.value, '$.values') AS v
        WHERE coalesce(r.cells_json -> ('$[' || json_extract(f.value, '$.column') || ']'), 'null') =
          (f.value -> ('$.values[' || v.key || ']'))
      )
    )`;
  const count = db.prepare('SELECT count(*) AS total FROM excel_table_rows AS r WHERE ' + filter);
  const selectedCells = db.prepare(`SELECT r.row_number AS rowNumber, r.tag_code AS code,
    r.cells_json -> ('$[' || cast($tagIndex as integer) || ']') AS token
    FROM excel_table_rows r WHERE ${filter} ORDER BY r.row_number`);
  const attachCode = db.prepare('UPDATE excel_table_rows SET tag_code=? WHERE table_id=? AND row_number=? AND tag_code IS NULL');
  const createTag = db.prepare(`INSERT OR IGNORE INTO tags (code,ifc_name,ifc_class,category,storey,module,pbs,discipline,excel_source)
    VALUES (?, '', '', '', '', '', '', '', ?)`);
  const allCodes = db.prepare('SELECT DISTINCT tag_code AS code FROM excel_table_rows WHERE table_id = ? AND tag_code IS NOT NULL');
  const locate = db.prepare(`SELECT min(r.row_number) AS locatedRow FROM excel_table_rows AS r
    WHERE ${filter} AND portal_fold(r.tag_code) = $code`);
  const countBefore = db.prepare('SELECT count(*) AS total FROM excel_table_rows AS r WHERE ' +
    filter + ' AND r.row_number < $row');
  const selectRows = `
    SELECT r.row_number AS rowNumber, r.tag_code AS code, r.cells_json,
           CASE $geometry WHEN 'linked' THEN 1 WHEN 'missing' THEN 0 ELSE
             (EXISTS (SELECT 1 FROM tag_geometry WHERE tag_code = r.tag_code) OR
              EXISTS (SELECT 1 FROM nwd_tag_matches WHERE tag_code = r.tag_code AND selected IS NOT NULL))
           END AS withGeometry
      FROM excel_table_rows AS r
     WHERE ${filter}`;
  const rowPage = order => db.prepare(`${selectRows} ORDER BY ${order} LIMIT ${pageSize} OFFSET $offset`);
  const rows = rowPage('r.row_number');
  const sourceRows = db.prepare(selectRows + ' ORDER BY r.row_number');
  const sortCell = 'r.cells_json ->> $sortPath';
  const sorting = new Map(['asc', 'desc'].map(direction => {
    const order = `CASE WHEN ${sortCell} IS NULL OR ${sortCell} = '' THEN 1 ELSE 0 END,
      CASE WHEN typeof(${sortCell}) = 'text' THEN portal_fold(${sortCell}) ELSE ${sortCell} END ${direction}, r.row_number`;
    return [direction, {
      rows: rowPage(order),
      sourceRows: db.prepare(`${selectRows} ORDER BY ${order}`),
      position: db.prepare(`SELECT position FROM (
        SELECT r.row_number, row_number() OVER (ORDER BY ${order}) - 1 AS position
        FROM excel_table_rows r WHERE ${filter}
      ) WHERE row_number = $row`)
    }];
  }));
  const projectMatch = `EXISTS (
    SELECT 1 FROM json_each(r.cells_json) AS c WHERE instr(portal_search_token(
      CASE WHEN c.type IN ('true','false') THEN c.type ELSE c.value END), $query) > 0
  )`;
  const foundRows = db.prepare(`
    SELECT r.table_id AS tableId, t.name, t.source_file AS source, t.sheet_name AS sheet, r.row_number AS rowNumber,
           r.tag_code AS code, r.cells_json
      FROM excel_table_rows AS r JOIN excel_tables AS t ON t.id = r.table_id
     WHERE ${projectMatch}
     ORDER BY r.table_id DESC, r.row_number LIMIT 50 OFFSET $offset
  `);
  const foundCodes = db.prepare(`
    SELECT r.tag_code AS code, count(*) AS total FROM excel_table_rows AS r
     WHERE ${projectMatch} GROUP BY r.tag_code
  `);
  const findRow = db.prepare('SELECT row_number FROM excel_table_rows WHERE table_id = ? AND row_number = ?');
  const siblingSheets = db.prepare(`SELECT sibling.id FROM excel_tables AS src JOIN excel_tables AS sibling
    ON (src.workbook_id IS NOT NULL AND sibling.workbook_id = src.workbook_id)
      OR (src.workbook_id IS NULL AND sibling.workbook_id IS NULL AND sibling.source_file = src.source_file
          AND sibling.imported_at = src.imported_at AND sibling.name = src.name AND sibling.set_id IS src.set_id)
    WHERE src.id = ? AND sibling.sheet_name LIKE 'Объекты NWD%'`);
  const objectRows = db.prepare(`SELECT cells_json FROM excel_table_rows WHERE table_id = ?
    AND json_extract(cells_json, '$[0]') = ? AND json_extract(cells_json, '$[1]') = ? LIMIT 2`);
  const choices = db.prepare(`
    SELECT coalesce(r.cells_json -> $path, 'null') AS token, count(*) AS count
      FROM excel_table_rows AS r
     WHERE ${filter} AND ($find = '' OR instr(portal_fold(json_extract(r.cells_json, $path)), $find) > 0)
     GROUP BY token ORDER BY token COLLATE NOCASE LIMIT 101
  `);

  function sheetInfo(id) {
    const found = find.get(id);
    if (!found) return null;
    const { columns_json, ...table } = found;
    const metadata = JSON.parse(columns_json);
    return { ...table, columns: Array.isArray(metadata) ? metadata : metadata.columns };
  }

  function filterParams(table, { query, filters, geometry, coverage }) {
    const linked = coverage?.linked ? [...coverage.linked] : [];
    return { id:table.id, query:fold(query), tagIndex:table.columns.findIndex(({ isTag }) => isTag),
      filters:JSON.stringify(filters), geometry:geometry ?? '', linked:JSON.stringify(linked),
      excluded:JSON.stringify(geometry === 'missing' ? [...linked, ...(coverage?.unverified ?? [])] : []) };
  }

  return {
    nwdObjectRows(tableId, file, nodeId) {
      return siblingSheets.all(tableId).flatMap(({ id }) => {
        const sheet = sheetInfo(id);
        if (nwdSheetKind(sheet.sheet, sheet.columns.map(c => c.label)) !== 'objects') return [];
        return objectRows.all(id, file, nodeId).map(row => JSON.parse(row.cells_json));
      });
    },
    workbooks: () => workbookList.all(),
    workbook: (id) => bookById.get(id),
    addWorkbook(name, bytes) {
      if (typeof name !== 'string' || name.length > 255 || /[\\/\r\n]/.test(name) || !/\.xlsx?$/i.test(name) ||
          !(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 50 * 1024 * 1024) {
        throw new TagSetError(400, 'Выберите файл .xls или .xlsx размером до 50 МБ.');
      }
      const { id } = sameBook.get(name, bytes) ?? saveBook.get(name, bytes);
      return { id, name, sizeBytes: bytes.length };
    },
    removeWorkbook({ id = null, source = null }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const tableIds = bookSheets.all(id, source).map(sheet => sheet.id);
        removeSources(tableIds);
        deleteSheets.run(JSON.stringify(tableIds));
        if (id !== null) deleteBook.run(id);
        db.exec('COMMIT');
        return { deleted: true, tableIds };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    save(input, set, linkedCodes = set?.codes ?? []) {
      const indexes = input.headers.map((_, index) => index).filter(
        (index) => index === input.tagColumn || input.mapping?.[index] !== 'skip'
      );
      const columns = indexes.map((index) => ({
        letter: columnLetter(index),
        label: input.headers[index].trim() || 'Столбец ' + columnLetter(index),
        isTag: index === input.tagColumn
      }));
      const storedColumns = input.headerRow === 0 ? { columns } : columns;
      const { id } = insert.get(set?.id ?? null, input.workbookId ?? null, input.name ?? set?.name, input.source, input.sheet, Math.max(1, input.headerRow),
        JSON.stringify(storedColumns), input.rows.length);
      const identity = exactTagKey;
      const codes = new Map(linkedCodes.map((code) => [identity(code), code]));
      for (const [index, row] of input.rows.entries()) {
        const cell = input.tagColumn == null ? null : row[input.tagColumn];
        const code = linkedTag(cell, codes, identity);
        insertRow.run(id, input.headerRow + index + 1, code,
          JSON.stringify(indexes.map((column) => row[column] ?? null)));
      }
      return id;
    },
    list: () => list.all(),
    selectSourceRows(id, { query = '', filters = [], sort = null, geometry = '' } = {}, coverage) {
      const table = sheetInfo(id);
      if (!table) throw new TagSetError(404, 'Лист источника не найден.');
      if (typeof query !== 'string' || query.length > 500 || !Array.isArray(filters) || filters.length > table.columns.length ||
          filters.some(f => !f || !Number.isInteger(f.column) || f.column < 0 ||
            f.column >= table.columns.length || !Array.isArray(f.values) || f.values.length > 100 ||
            f.values.some(value => value != null && !['string', 'number', 'boolean'].includes(typeof value)))) {
        throw new TagSetError(400, 'Некорректные условия сохранённого листа.');
      }
      if (!['', 'linked', 'missing'].includes(geometry) || (geometry && !coverage)) {
        throw new TagSetError(400, 'Проверка наличия 3D недоступна.');
      }
      const parameters = filterParams(table, { query, filters, geometry, coverage });
      const ordered = sort && sorting.get(sort.direction);
      if (sort && (!ordered || !Number.isInteger(sort.column) || sort.column < 0 || sort.column >= table.columns.length)) {
        throw new TagSetError(400, 'Столбец сортировки не найден.');
      }
      return ordered ? ordered.sourceRows.all({ ...parameters, sortPath: '$[' + sort.column + ']' })
        : sourceRows.all(parameters);
    },
    // Use the same predicate as page(), across the entire result (including unregistered source codes).
    selection(id, options, save) {
      const table = sheetInfo(id);
      if (!table) throw new TagSetError(404, 'Лист источника не найден.');
      const params = filterParams(table, options);
      if (params.tagIndex < 0) throw new TagSetError(400, 'Укажите столбец тегов при импорте.');
      const codes = new Set(), unlinked = [];
      let skipped = 0;
      for (const { code, rowNumber, token } of selectedCells.all(params)) {
        const cell = code ?? JSON.parse(token ?? 'null');
        const key = ['string','number'].includes(typeof cell) ? exactTagKey(String(cell)) : '';
        if (!key || key.length > 120) { skipped++; continue; }
        codes.add(key);
        if (!code) unlinked.push({ rowNumber, key });
      }
      const result = { codes:[...codes], skipped, unlinked:new Set(unlinked.map(row=>row.key)).size };
      if (!save) return result;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const { rowNumber, key } of unlinked) {
          createTag.run(key, table.source + ' · ' + table.sheet);
          attachCode.run(key, id, rowNumber);
        }
        const set = save(result);
        db.exec('COMMIT');
        return set;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    codes: (id) => find.get(id) ? allCodes.all(id).map(({ code }) => code) : null,
    search(query, offset) {
      const parameters = { query: searchToken(query) };
      if (!parameters.query) return { rows: [], codes: [], total: 0 };
      const groups = foundCodes.all(parameters);
      const sheets = new Map();
      return {
        rows: foundRows.all({ ...parameters, offset }).map(({ cells_json, ...row }) => {
          const values = JSON.parse(cells_json);
          const exact = values.findIndex(value => searchToken(value) === parameters.query);
          const index = exact >= 0 ? exact : values.findIndex(value => searchToken(value).includes(parameters.query));
          if (!sheets.has(row.tableId)) sheets.set(row.tableId, sheetInfo(row.tableId).columns);
          const column = sheets.get(row.tableId)[index];
          return { ...row, value: values[index], letter: column.letter, column: column.label };
        }),
        codes: groups.map(({ code }) => code).filter(Boolean),
        total: groups.reduce((total, group) => total + group.total, 0)
      };
    },
    values(id, { column, query, filters, search, geometry, coverage }) {
      const table = sheetInfo(id);
      if (!table) return null;
      if (column >= table.columns.length) throw new TagSetError(400, 'Столбец не найден.');
      const parameters = filterParams(table, { query, geometry, coverage, filters:filters.filter(item=>item.column !== column) });
      const data = choices.all({ ...parameters, path:'$[' + column + ']', find:fold(search) });
      return { values: data.slice(0, 100).map(({ token, count }) => ({ value: JSON.parse(token), count })), more: data.length > 100 };
    },
    page(id, { offset, query, code, row, filters = [], geometry, coverage, sort }) {
      const table = sheetInfo(id);
      if (!table) return null;
      const parameters = filterParams(table, { query, filters, geometry, coverage });
      const sorted = sort && sorting.get(sort.direction);
      if (sort && (!sorted || sort.column >= table.columns.length)) throw new TagSetError(400, 'Столбец сортировки не найден.');
      const orderedParameters = sort ? { ...parameters, sortPath:'$[' + sort.column + ']' } : parameters;
      const { total } = count.get(parameters);
      const locatedRow = row ? findRow.get(id, row)?.row_number ?? null
        : code ? locate.get({ ...parameters, code: fold(code) }).locatedRow : null;
      if (locatedRow !== null) {
        const before = sorted ? sorted.position.get({ ...orderedParameters, row:locatedRow })?.position :
          countBefore.get({ ...parameters, row:locatedRow }).total;
        if (before != null) offset = Math.floor(before / pageSize) * pageSize;
      }
      const data = (sorted?.rows ?? rows).all({ ...orderedParameters, offset }).map(({ cells_json, withGeometry, ...row }) =>
        ({ ...row, values: JSON.parse(cells_json), withGeometry: Boolean(withGeometry) }));
      return { table, rows: data, total, offset, pageSize, locatedRow };
    }
  };
}
