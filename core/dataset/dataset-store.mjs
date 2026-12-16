import {somaSnapshot} from '../soma/soma-snapshot.mjs';
import {somaStore} from '../soma/soma-store.mjs';
import { sha256Hex } from '../sha256.mjs';
import { evaluateDataset } from './dataset-engine.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';

export const datasetSchema = `
  CREATE TABLE IF NOT EXISTS dataset_source_versions (
    table_id INTEGER PRIMARY KEY REFERENCES excel_tables(id), family_id INTEGER NOT NULL REFERENCES excel_tables(id),
    revision INTEGER NOT NULL, UNIQUE(family_id,revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS user_datasets (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
    mode TEXT NOT NULL CHECK(mode IN ('live','snapshot')), recipe_json TEXT NOT NULL, created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS dataset_snapshots (
    dataset_id INTEGER NOT NULL REFERENCES user_datasets(id), revision INTEGER NOT NULL,
    signature TEXT NOT NULL, created_at TEXT NOT NULL, recipe_json TEXT NOT NULL, sources_json TEXT NOT NULL,
    result_json TEXT NOT NULL, model_json TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(dataset_id,revision), UNIQUE(dataset_id,signature)
  ) STRICT;
`;

function check(condition, message, status = 400) {
  if (!condition) throw new TagSetError(status, message);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}

export function datasetPage(envelope, { offset = 0, limit = 100, groupKey, row } = {}) {
  offset = Number(offset);
  limit = Number(limit);
  check(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit >= 1 && limit <= 1000,
    'Некорректная страница набора.');
  const result = envelope.result;
  const rows = groupKey == null ? result.rows : result.rows.filter(row => row.groupKey === groupKey);
  if (row != null) {
    const index = rows.findIndex(item => item.key === row);
    check(index >= 0,'Строка по ссылке отсутствует в этой выборке.',404);
    offset = Math.floor(index / limit) * limit;
  }
  const {sourceFacts, ...publicResult} = result;
  return { ...envelope, result: { ...publicResult, rows: rows.slice(offset, offset + limit) }, offset, limit, totalRows: rows.length };
}

export function datasetQueries(db, selectSourceRows) {
  const sheetColumns = `SELECT t.id AS tableId, t.source_file AS source, t.sheet_name AS sheet, t.name,
    t.imported_at AS importedAt, t.row_count AS rowCount, t.columns_json,
    coalesce(v.family_id,t.id) AS familyId, coalesce(v.revision,1) AS revision
    FROM excel_tables t LEFT JOIN dataset_source_versions v ON v.table_id=t.id`;
  const findSheet = db.prepare(sheetColumns + ' WHERE t.id=?');
  const listSheets = db.prepare(sheetColumns + ' ORDER BY t.id DESC');
  const latest = db.prepare(sheetColumns + ' WHERE coalesce(v.family_id,t.id)=? ORDER BY revision DESC LIMIT 1');
  const sourceRows = db.prepare('SELECT row_number AS rowNumber, tag_code AS code, cells_json FROM excel_table_rows WHERE table_id=? ORDER BY row_number');
  const insertVersion = db.prepare('INSERT INTO dataset_source_versions(table_id,family_id,revision) VALUES(?,?,?)');
  const datasets = db.prepare('SELECT * FROM user_datasets ORDER BY id DESC');
  const byId = db.prepare('SELECT * FROM user_datasets WHERE id=?');
  const byName = db.prepare('SELECT * FROM user_datasets WHERE name_key=?');
  const insertSet = db.prepare('INSERT INTO user_datasets(name,name_key,mode,recipe_json,created_at) VALUES(?,?,?,?,?) RETURNING id');
  const updateSet = db.prepare('UPDATE user_datasets SET name=?,name_key=?,mode=?,recipe_json=? WHERE id=?');
  const versions = db.prepare('SELECT revision,created_at AS createdAt,sources_json FROM dataset_snapshots WHERE dataset_id=? ORDER BY revision DESC');
  const findVersion = db.prepare('SELECT * FROM dataset_snapshots WHERE dataset_id=? AND revision=?');
  const sameVersion = db.prepare('SELECT revision FROM dataset_snapshots WHERE dataset_id=? AND signature=?');
  const addSnapshot = db.prepare('INSERT INTO dataset_snapshots(dataset_id,revision,signature,created_at,recipe_json,sources_json,result_json,model_json) VALUES(?,?,?,?,?,?,?,?)');
  const usedSource = db.prepare(`SELECT 1 AS used FROM user_datasets WHERE json_extract(recipe_json,'$.leftTableId')=?
    OR json_extract(recipe_json,'$.rightTableId')=? LIMIT 1`);
  const affectedLiveDataset = db.prepare(`
    SELECT d.name FROM user_datasets d
    JOIN excel_tables t ON t.id IN (json_extract(d.recipe_json,'$.leftTableId'), json_extract(d.recipe_json,'$.rightTableId'))
    LEFT JOIN dataset_source_versions v ON v.table_id=t.id
    WHERE d.mode='live' AND EXISTS (
      SELECT 1 FROM json_each(?) removed WHERE removed.value = t.id OR removed.value = (
        SELECT table_id FROM dataset_source_versions WHERE family_id=coalesce(v.family_id,t.id)
        ORDER BY revision DESC LIMIT 1
      )
    ) LIMIT 1`);
  const deleteVersions = db.prepare('DELETE FROM dataset_source_versions WHERE table_id IN (SELECT value FROM json_each(?))');
  const firstVersion = db.prepare('SELECT table_id AS id FROM dataset_source_versions WHERE family_id=? ORDER BY revision LIMIT 1');
  const moveFamily = db.prepare('UPDATE dataset_source_versions SET family_id=? WHERE family_id=?');

  function sheet(row) {
    check(row, 'Лист источника не найден.', 404);
    const { columns_json, ...info } = row;
    const parsed = JSON.parse(columns_json);
    return { ...info, id: row.tableId, columns: Array.isArray(parsed) ? parsed : parsed.columns };
  }

  function sourceFor(id) {
    check(Number.isSafeInteger(id) && id > 0, 'Выберите сохранённый лист.');
    return sheet(findSheet.get(id));
  }

  function sameSourceVersion({ previousId, tableId, previousKey, nextKey } = {}) {
    const previous = sourceFor(previousId), next = sourceFor(tableId);
    check(previousId !== tableId, 'Выберите две разные таблицы.');
    function indexedRows(source, letter, side) {
      const column = source.columns.findIndex(c => c.letter === letter);
      check(column >= 0, 'Выберите ключ ' + side + ' таблицы.');
      const rows = new Map();
      for (const row of sourceRows.all(source.tableId)) {
        const values = JSON.parse(row.cells_json);
        const raw = values[column];
        const key = typeof raw === 'string' ? raw.trim().normalize('NFC') : raw;
        check(key != null && key !== '', 'Пустой ключ в строке ' + row.rowNumber + ' ' + side + ' таблицы. Выберите другой ключ.');
        if (rows.has(key)) {
          throw new TagSetError(400, 'Ключ «' + key + '» повторяется в строках ' + rows.get(key).rowNumber +
            ' и ' + row.rowNumber + ' ' + side + ' таблицы. Выберите столбец с уникальными значениями.');
        }
        rows.set(key, { values, rowNumber: row.rowNumber });
      }
      return rows;
    }
    const before = indexedRows(previous, previousKey, 'первой'), after = indexedRows(next, nextKey, 'второй');
    check(previousKey === nextKey && JSON.stringify(previous.columns) === JSON.stringify(next.columns),
      'Столбцы изменились. Сопоставьте их до замены действующего источника.', 409);
    if (before.size !== after.size) return false;
    for (const [key, row] of before) {
      const other = after.get(key);
      if (!other || row.values.some((value, i) => value !== other.values[i])) return false;
    }
    return true;
  }

  function sources() {
    const found = new Map();
    for (const row of listSheets.all()) {
      if (!found.has(row.familyId) || found.get(row.familyId).revision < row.revision) found.set(row.familyId, sheet(row));
    }
    return [...found.values()];
  }

  function transaction(op) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = op();
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  // Runs inside the workbook deletion transaction, before its sheets are removed.
  function removeSources(tableIds) {
    if (!tableIds.length) return;
    const ids = JSON.stringify(tableIds);
    const live = affectedLiveDataset.get(ids);
    check(!live, 'Живой набор «' + live?.name + '» использует лист этого файла. Выберите для набора другой источник.', 409);
    deleteVersions.run(ids);
    for (const id of tableIds) {
      const first = firstVersion.get(id);
      if (first) moveFamily.run(first.id, id);
    }
  }

  function linkRevision({ previousId, tableId, previousKey, nextKey } = {}) {
    return transaction(() => {
      const previous = sourceFor(previousId);
      const next = sourceFor(tableId);
      check(previousId !== tableId, 'Выберите два разных сохранённых листа.');
      if (next.familyId === previous.familyId && next.revision === previous.revision + 1) return next;
      check(next.familyId === next.tableId && next.revision === 1 && latest.get(next.familyId).revision === 1,
        'Этот лист уже входит в историю версий.', 409);
      check(!usedSource.get(next.tableId,next.tableId), 'Этот лист уже используется как самостоятельный источник набора.', 409);
      check(latest.get(previous.familyId).tableId === previousId, 'Источник уже обновлён. Выберите его актуальную версию.', 409);
      if ((previousKey || nextKey) && sameSourceVersion({previousId, tableId, previousKey, nextKey}))
        return { ...previous, identical:true };
      insertVersion.run(tableId,previous.familyId,previous.revision + 1);
      return sourceFor(tableId);
    });
  }

  function calculate(recipe, coverage) {
    check(recipe && typeof recipe === 'object', 'Отсутствует описание набора.');
    const roles = [['L', recipe.leftTableId]];
    if (recipe.rightTableId != null) roles.push(['R', recipe.rightTableId]);
    const dependencies = new Set([recipe.groupBy,recipe.join?.left,recipe.join?.right,recipe.metric?.field,recipe.metric?.factKey,
      recipe.calculation?.field,recipe.calculation?.completedField,recipe.calculation?.left,recipe.calculation?.right,
      ...(Array.isArray(recipe.fields) ? recipe.fields.map(f=>f?.ref) : []),
      ...(Array.isArray(recipe.filters) ? recipe.filters.map(f=>f?.field) : [])]);
    const selected = roles.map(([role,id]) => {
      const base = sourceFor(id);
      const head = sheet(latest.get(base.familyId));
      if (head.tableId !== id) {
        if (role === 'L' && recipe.sheetSelection) {
          check(JSON.stringify(base.columns) === JSON.stringify(head.columns),
            'Столбцы изменились. Проверьте фильтры и сортировку исходного листа.', 409);
        }
        for (const column of base.columns.filter(c => c.isTag || dependencies.has(role + ':' + c.letter))) {
          const current = head.columns.find(c => c.letter === column.letter);
          check(current?.label === column.label && Boolean(current.isTag) === Boolean(column.isTag),
            'В новой версии листа «' + head.sheet + '» изменён столбец ' + column.letter + ' «' + column.label +
            '». Откройте новую версию источника и сопоставьте поля.',409);
        }
      }
      return {...head,role};
    });
    const effective = { ...recipe, leftTableId: selected[0].tableId };
    if (selected[1]) effective.rightTableId = selected[1].tableId;
    const sheets = selected.map(source => {
      const rows = recipe.sheetSelection && source.role === 'L' ? selectSourceRows(source.tableId, recipe.sheetSelection, coverage)
        : sourceRows.all(source.tableId);
      return { ...source, rows: rows.map(({ cells_json, rowNumber, code }) => ({ rowNumber, code, values: JSON.parse(cells_json) })) };
    });
    let result;
    try { result = evaluateDataset(effective,sheets); }
    catch (error) { throw new TagSetError(400,error.message); }
    return { recipe, sourceVersions: selected, result };
  }

  function metadata(record) {
    check(record,'Набор не найден.',404);
    return { id:record.id, name:record.name, mode:record.mode, createdAt:record.created_at };
  }
  function history(id) {
    return versions.all(id).map(({sources_json,...row}) => ({...row,sourceVersions:JSON.parse(sources_json)}));
  }
  function get(id,revision,coverage) {
    const record = byId.get(id);
    const meta = metadata(record);
    const versions = history(id);
    if (revision == null && record.mode === 'snapshot') revision = versions[0]?.revision;
    if (revision != null) {
      const frozen = findVersion.get(id,revision);
      check(frozen,'Запрошенная версия набора не найдена.',404);
      const stored = JSON.parse(frozen.result_json);
      return { ...meta, name:stored.name ?? meta.name,mode:stored.mode ?? meta.mode,revision, versions,
        createdAt:frozen.created_at, recipe:JSON.parse(frozen.recipe_json),sourceVersions:JSON.parse(frozen.sources_json),
        result:stored.result ?? stored,modelEvidence:JSON.parse(frozen.model_json) };
    }
    return { ...meta, revision:null, versions, ...calculate(JSON.parse(record.recipe_json),coverage) };
  }
  function geometryFor(id, includeFrozen = false) {
    const record = byId.get(id);
    metadata(record);
    if (record.mode === 'snapshot' && !includeFrozen) return undefined;
    return JSON.parse(record.recipe_json).sheetSelection?.geometry;
  }
  function freeze(record, calculated, evidence = {complete:false,models:[]}) {
    const {recipe,sourceVersions,result} = calculated;
    const soma=somaSnapshot(db,somaStore(db),recipe,result);
    if(soma)result.soma=soma;
    const signature = sha256Hex(JSON.stringify(['source-facts-v1',...(soma?[soma]:[]),record.name,record.mode,canonical(recipe),sourceVersions.map(s=>[s.familyId,s.revision,s.tableId]),
      (evidence.models || []).map(m=>[m.model,m.revision ?? null]).sort((a,b)=>a[0].localeCompare(b[0])),
      ...(recipe.sheetSelection?.geometry ? [result.rows.map(row => row.key)] : [])]));
    let revision = sameVersion.get(record.id,signature)?.revision;
    if (!revision) {
      revision = (history(record.id)[0]?.revision ?? 0) + 1;
      addSnapshot.run(record.id,revision,signature,new Date().toISOString(),JSON.stringify(recipe),
        JSON.stringify(sourceVersions),JSON.stringify({name:record.name,mode:record.mode,result}),JSON.stringify(evidence));
    }
    return get(record.id,revision);
  }
  function save(input, evidence, coverage) {
    const name = typeof input?.name === 'string' ? input.name.trim().normalize('NFC') : '';
    check(name && name.length <= 100, 'Введите название набора длиной до 100 символов.');
    check(['live','snapshot'].includes(input.mode),'Выберите режим набора.');
    const nameKey = name.toLocaleLowerCase('ru');
    return transaction(() => {
      const encoded = JSON.stringify(canonical(input.recipe));
      let row = byName.get(nameKey);
      if (input.id != null) {
        check(Number.isSafeInteger(input.id) && byId.get(input.id),'Редактируемый набор не найден.',404);
        check(!row || row.id === input.id,'Набор с таким названием уже существует.',409);
        row = byId.get(input.id);
      } else if (row) {
        check(row.mode === input.mode && row.recipe_json === encoded,'Набор с таким названием уже существует.',409);
        return get(row.id,null,coverage);
      }
      const calculated = calculate(input.recipe,coverage);
      if (row) {
        updateSet.run(name,nameKey,input.mode,encoded,row.id);
        row = byId.get(row.id);
      } else row = byId.get(insertSet.get(name,nameKey,input.mode,encoded,new Date().toISOString()).id);
      return input.mode === 'snapshot' ? freeze(row,calculated,evidence) :
        { ...metadata(row),revision:null,versions:history(row.id),...calculated };
    });
  }
  return { sources, linkRevision, removeSources, preview:calculate, save, get, geometryFor,
    list: () => datasets.all().map(row => ({ ...metadata(row), latestRevision:versions.all(row.id)[0]?.revision ?? null })),
    snapshot: (id,evidence,coverage) => transaction(() => {
      const row = byId.get(id);
      metadata(row);
      return freeze(row,calculate(JSON.parse(row.recipe_json),coverage),evidence);
    })
  };
}
