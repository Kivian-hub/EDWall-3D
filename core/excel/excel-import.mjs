import { excelLimits, prepareRegistry, registeredTagColumn, tagKey } from './excel-registry.mjs';
import { nwdSheetKind } from './excel-nwd-workbook.mjs';
import { registrySignature } from '../catalog/value-origins.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';
import { exactTagKey } from '../catalog/tag-identity.mjs';

function validSheet(sheet) {
  return typeof sheet?.sheet === 'string' && sheet.sheet.trim() && sheet.sheet.length <= 100 &&
    Array.isArray(sheet.headers) && sheet.headers.length <= excelLimits.columns &&
    sheet.headers.every(cell => typeof cell === 'string' && cell.length <= 300) &&
    Number.isInteger(sheet.headerRow) && sheet.headerRow >= 0 &&
    Array.isArray(sheet.rows) && sheet.rows.length <= 1048576 - sheet.headerRow &&
    sheet.rows.every(row => Array.isArray(row) && row.length <= sheet.headers.length &&
      row.every(cell => cell == null || typeof cell === 'string' || typeof cell === 'boolean' || Number.isFinite(cell)));
}

export function excelImporter(db, tagSets, excelTables, origins, documents) {
  const replaySource=db.prepare('SELECT table_id FROM source_import_keys WHERE signature=?');
  const saveSource=db.prepare('INSERT INTO source_import_keys VALUES (?,?)');
  const registryCodes = db.prepare('SELECT code FROM tags');
  const existingTags = db.prepare(
    'SELECT code, excel_attributes_json AS attributes, EXISTS (SELECT 1 FROM tag_geometry WHERE tag_code = tags.code) AS linked FROM tags'
  );
  const upsert = db.prepare(`
    INSERT INTO tags (code, ifc_name, ifc_class, category, storey, module, pbs,
                      discipline, display_name, excel_source, excel_attributes_json)
    VALUES ($code, '', '', coalesce($category, ''), coalesce($storey, ''), coalesce($module, ''),
            coalesce($pbs, ''), coalesce($discipline, ''), coalesce($displayName, ''), $source, $attributes)
    ON CONFLICT(code) DO UPDATE SET
      category = coalesce($category, tags.category),
      storey = coalesce($storey, tags.storey),
      module = coalesce($module, tags.module),
      pbs = coalesce($pbs, tags.pbs),
      discipline = coalesce($discipline, tags.discipline),
      display_name = coalesce($displayName, tags.display_name),
      excel_source = $source,
      excel_attributes_json = $attributes
  `);

  function saveOtherSheets(value, used, codes = []) {
    const knownCodes = new Set(codes.map(tagKey));
    for (const sheet of value.otherSheets ?? []) {
      if (!validSheet(sheet) || sheet.rows.length > excelLimits.rows) {
        throw new TagSetError(400, 'Проверьте содержимое листов книги Excel. На каждом листе допускается до 100 000 строк.');
      }
      if (used.has(sheet.sheet)) continue;
      used.add(sheet.sheet);
      const tagColumn = knownCodes.size ? registeredTagColumn(sheet.headers, sheet.rows, knownCodes) : null;
      excelTables.save({ ...sheet, source: value.source, name: value.name, workbookId: value.workbookId,
        tagIdentity: value.tagIdentity, tagColumn }, null, codes);
    }
  }

  function importTableSource(value) {
    const { source, sheet, headers, rows, headerRow, tagColumn, workbookId } = value;
    const name = typeof value.name === 'string' ? value.name.trim().normalize('NFC') : '';
    if (!name || name.length > 80 || !validSheet(value) || !headers.length || rows.length > excelLimits.rows ||
        (tagColumn != null && (!Number.isInteger(tagColumn) || tagColumn < 0 || tagColumn >= headers.length))) {
      throw new TagSetError(400, 'Проверьте название, заголовки, строки и столбец с тегом.');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const signature=registrySignature(value);
      const previous=replaySource.get(signature);
      if (previous) {
        db.exec('COMMIT');
        return {kind:'table-source',tableId:previous.table_id,stats:{rows:rows.length},reused:true};
      }
      const codes = registryCodes.all().map(({ code }) => code);
      const tableId = excelTables.save({ name, source, sheet, headers, rows, headerRow, tagColumn, workbookId }, null, codes);
      saveSource.run(signature,tableId);
      saveOtherSheets({ ...value, name }, new Set([sheet]), codes);
      db.exec('COMMIT');
      return { kind: 'table-source', tableId, stats: { rows: rows.length } };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function importNwdWorkbook(value) {
    const { source, sheets } = value;
    const name = typeof value.name === 'string' ? value.name.trim().normalize('NFC') : '';
    if (!name || name.length > 80 || typeof source !== 'string' || source.length > 255 || !/\.xlsx$/i.test(source) ||
        !Array.isArray(sheets) || !sheets.length) {
      throw new TagSetError(400, 'Выберите выгрузку NWD в XLSX и укажите название.');
    }
    const names = new Set();
    const counts = { objects: 0, properties: 0 };
    for (const sheet of sheets) {
      const kind = nwdSheetKind(sheet?.sheet, sheet?.headers);
      if (!kind || names.has(sheet.sheet) || !Array.isArray(sheet.headers) || sheet.headers.length > excelLimits.columns ||
          sheet.headers.some((cell) => typeof cell !== 'string' || cell.length > 300) ||
          !Number.isInteger(sheet.headerRow) || sheet.headerRow < 1 ||
          !Array.isArray(sheet.rows) || sheet.rows.length > 1048576 - sheet.headerRow ||
          sheet.rows.some((row) => !Array.isArray(row) || row.length > sheet.headers.length ||
            row.some((cell) => cell != null && typeof cell !== 'string' && typeof cell !== 'boolean' && !Number.isFinite(cell)))) {
        throw new TagSetError(400, 'Проверьте заголовки и содержимое листов выгрузки NWD.');
      }
      names.add(sheet.sheet);
      counts[kind] += sheet.rows.length;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const tables = sheets.map((sheet) => ({
        sheet: sheet.sheet, id: excelTables.save({ ...sheet, source, name, workbookId: value.workbookId }, null)
      }));
      saveOtherSheets(value, names);
      const tableId = (tables.find(({ sheet }) => sheet === value.activeSheet) ?? tables[0]).id;
      db.exec('COMMIT');
      return { kind: 'nwd-export', set: null, tableId, stats: counts };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return function importRegistry(value) {
    if (value?.kind === 'nwd-export') return importNwdWorkbook(value);
    const source = value?.source;
    const sheet = value?.sheet;
    const postgresSource = value?.kind === 'table-source' && /^PostgreSQL \/ [A-Za-z_]\w{0,62}$/.test(source);
    if (typeof source !== 'string' || source.length > 255 || (!postgresSource && !/\.(xlsx|csv|sqlite|db)$/i.test(source))
      || typeof sheet !== 'string' || !sheet.trim() || sheet.length > 100) {
      throw new TagSetError(400, 'Выберите файл .xlsx, .csv или .sqlite и лист/таблицу.');
    }
    if (value.kind === 'table-source') return importTableSource(value);
    const name = typeof value.name === 'string' ? value.name.trim().normalize('NFC') : '';
    if (!name || name.length > 80) throw new TagSetError(400, 'Укажите название источника до 80 символов.');
    value = { ...value, name };
    let registry;
    try {
      registry = prepareRegistry(value, { captureSources: true });
    } catch (error) {
      throw new TagSetError(400, error.message);
    }

    const { records, duplicates, noTag, conflicts, invalidTags } = registry;
    const signature = registrySignature(value);
    db.exec('BEGIN IMMEDIATE');
    try {
      const replay = origins.replay(signature);
      // The source is independent of any saved selection, including renamed or deleted sets.
      const makeSet = codes => value.createSet === true
        ? tagSets.save({ name: value.setName ?? name, appendTo:value.appendTo, codes }) : null;
      if (replay) {
        const codes = excelTables.codes(replay.tableId);
        const previous = replay.setId && tagSets.get(replay.setId);
        const members = new Set(codes);
        const same = previous && value.appendTo == null && previous.name === (value.setName ?? name) && previous.codes.length === codes.length &&
          previous.codes.every(code => members.has(code));
        const set = value.createSet && same ? previous : makeSet(codes);
        const result = { tableId: replay.tableId, set, codes, stats: replay.stats };
        db.exec('COMMIT');
        return result;
      }
      const identity = exactTagKey;
      const tags = new Map(existingTags.all().map((tag) => [identity(tag.code), tag]));
      const codes = [];
      let withGeometry = 0;
      for (const record of records) {
        const prior = tags.get(identity(record.code));
        if (prior) origins.preserve(prior.code,record,registry);
        const code = prior?.code ?? record.code;
        record.code = code;
        if (prior?.linked) withGeometry++;
        const attributes = new Map((prior ? JSON.parse(prior.attributes) : [])
          .map((attribute) => [tagKey(attribute.label), attribute]));
        for (const attribute of record.attributes) attributes.set(tagKey(attribute.label), attribute);
        upsert.run({
          code,
          source: source + ' · ' + sheet,
          category: null, storey: null, module: null, pbs: null, discipline: null, displayName: null,
          ...record.fields,
          attributes: JSON.stringify([...attributes.values()])
        });
        codes.push(code);
      }
      const set = makeSet(codes);
      const tableId = excelTables.save(value, value.appendTo != null ? null : set, codes);
      if (value.otherSheets?.length) {
        saveOtherSheets(value, new Set([sheet]), registryCodes.all().map(({ code }) => code));
      }
      const stats = { total: codes.length, withGeometry, withoutGeometry: codes.length - withGeometry, duplicates, noTag,
        ...(value.allowPartial && { conflicts, invalidTags }) };
      origins.save(tableId, signature, registry, stats);
      if (records.some(r=>!tags.has(identity(r.code)))) documents.reindex();
      db.exec('COMMIT');
      return { set, codes, tableId, stats };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}
