import {writeSomaMart} from '../soma/soma-snapshot.mjs';
import { isLocalHttpUrl } from '../../server/local-policy.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';

function metricFacts(recipe, result) {
  const field = recipe.metric?.op === 'sum' ? recipe.metric.field : null;
  const role = field?.startsWith('R:') ? 'R' : 'L';
  const facts = new Map();
  const groups = new Map(result.groups.map(group => [group.key, group]));
  const assignmentGroup = recipe.groupBy?.startsWith(role === 'L' ? 'R:' : 'L:');
  for (const row of result.rows) {
    const origin = row.origins.find(item => item.role === role);
    if (!origin) continue;
    const key = recipe.metric?.factKey ? String(row.values[recipe.metric.factKey]) : origin.tableId + ':' + origin.rowNumber;
    const value = field ? row.values[field] : 1;
    const unallocated = assignmentGroup && (row.joinStatus !== 'matched' || groups.get(row.groupKey)?.category == null);
    const existing = facts.get(key);
    if (existing) {
      existing.unallocated ||= unallocated || existing.groupKey !== row.groupKey;
      existing.rows.push(row.key);
    } else {
      facts.set(key, { key, origin, value, unallocated, groupKey: row.groupKey, rows: [row.key] });
    }
  }
  let sum = 0, correction = 0, contributing = 0, magnitude = 0;
  for (const { value } of facts.values()) {
    if (value == null) continue;
    const adjusted = value - correction;
    const next = sum + adjusted;
    correction = (next - sum) - adjusted;
    sum = next;
    magnitude += Math.abs(value);
    contributing++;
  }
  const expected = result.totals.value;
  const actual = contributing || !field ? sum : null;
  if (expected !== actual && (expected == null || actual == null ||
      Math.abs(expected - actual) > Number.EPSILON * Math.max(1, magnitude) * 8)) {
    throw new TagSetError(409, 'Итог строк витрины не совпадает с итогом набора. Проверьте исходные данные.');
  }
  return [...facts.values()];
}

// Export a standalone SQLite database. The project database stays private.
export function createDatasetMart(SQL, snapshot, portalUrl) {
  const { id, name, revision, createdAt, recipe, sourceVersions, result } = snapshot;
  const facts = metricFacts(recipe, result);
  const db = new SQL.Database();
  const statements = [];
  const selected = recipe.publishFields;
  if (selected && (!Array.isArray(selected) || !selected.length ||
      selected.some(ref => !result.columns.some(c=>c.ref===ref)) ||
      (recipe.metric?.op === 'sum' && [recipe.metric.field,recipe.metric.factKey].some(ref=>ref && !selected.includes(ref))) ||
      (recipe.groupBy && !selected.includes(recipe.groupBy)))) {
    throw new TagSetError(400,'Включите поля показателя, ключ работы и группировку в состав публикации.');
  }
  const columns = result.columns.filter(c=>!selected || selected.includes(c.ref)).map(column => ({...column, sqlName:column.ref.replace(':','_')}));
  const types = { text:'TEXT', number:'REAL', date:'DATE', boolean:'BOOLEAN' };
  const quote = value => '"' + value.replaceAll('"','""') + '"';
  const link = (field, value) => {
    const url = new URL(portalUrl);
    if (!isLocalHttpUrl(portalUrl) && !(url.protocol === 'file:' && !url.host)) {
      throw new TagSetError(400, 'Ссылка на EDWall-3D должна быть локальной.');
    }
    url.search = '';
    url.hash = '';
    url.searchParams.set('dataset',id);
    url.searchParams.set('revision',revision);
    url.searchParams.set('asOf',createdAt);
    if (field) url.searchParams.set(field,value);
    return url.href;
  };
  function insert(table, size) {
    const stmt = db.prepare('INSERT INTO ' + table + ' VALUES (' + Array(size).fill('?').join(',') + ')');
    statements.push(stmt);
    return values => stmt.run(values.map(v => v == null ? null : typeof v === 'boolean' ? Number(v) : v));
  }
  try {
    db.run(`CREATE TABLE dataset_metadata(dataset_id INTEGER,name TEXT,snapshot_revision INTEGER,captured_at DATETIME,
      calculation_date DATE,portal_url TEXT,model_revisions_json TEXT,recipe_json TEXT);
      CREATE TABLE dataset_sources(role TEXT,family_id INTEGER,source_revision INTEGER,table_id INTEGER,source_file TEXT,sheet TEXT,imported_at DATETIME);
      CREATE TABLE dataset_fields(column_name TEXT PRIMARY KEY,field_ref TEXT,label TEXT,field_type TEXT);
      CREATE TABLE dataset_groups(group_key TEXT PRIMARY KEY,label TEXT,metric_value REAL,row_count INTEGER,portal_url TEXT);
      CREATE TABLE dataset_totals(input_rows INTEGER,filtered_rows INTEGER,metric_value REAL,missing_due_rows INTEGER,unallocated_value REAL);
      CREATE TABLE dataset_origins(row_key TEXT,role TEXT,table_id INTEGER,source_file TEXT,sheet TEXT,row_number INTEGER);
      CREATE TABLE dataset_row_tags(row_key TEXT,tag TEXT);
      CREATE TABLE dataset_warnings(code TEXT,affected_count INTEGER,message TEXT);
      CREATE TABLE dataset_facts(fact_key TEXT PRIMARY KEY, metric_value REAL, allocation_status TEXT NOT NULL,
        group_key TEXT, source_table_id INTEGER NOT NULL, source_row_number INTEGER NOT NULL, portal_url TEXT NOT NULL);
      CREATE TABLE dataset_fact_rows(fact_key TEXT NOT NULL, row_key TEXT NOT NULL, PRIMARY KEY(fact_key,row_key));
      CREATE TABLE dataset_join_candidates(row_key TEXT NOT NULL, source_table_id INTEGER NOT NULL, source_row_number INTEGER NOT NULL);
      CREATE TABLE dataset_rows(row_key TEXT PRIMARY KEY,group_key TEXT,join_status TEXT,portal_url TEXT
      ${columns.map(c => ', ' + quote(c.sqlName) + ' ' + types[c.type]).join('')});`);
    db.run('BEGIN');
    insert('dataset_metadata',8)([id,name,revision,createdAt,recipe.calculation?.asOf,link(),
      JSON.stringify(snapshot.modelEvidence ?? {}),JSON.stringify(selected ? {
        publishFields:selected, metric:recipe.metric, groupBy:recipe.groupBy,
        filters:recipe.filters?.map(f=>selected.includes(f.field) ? f : {excluded:true})
      } : recipe)]);
    const source = insert('dataset_sources',7);
    for (const s of sourceVersions) source([s.role,s.familyId,s.revision,s.tableId,s.source,s.sheet,s.importedAt]);
    const field = insert('dataset_fields',4);
    for (const c of columns) field([c.sqlName,c.ref,c.label,c.type]);
    const row = insert('dataset_rows',4+columns.length);
    const origin = insert('dataset_origins',6);
    const tag = insert('dataset_row_tags',2);
    const candidate = insert('dataset_join_candidates',3);
    const repeatedMeasureRows = new Set(facts.flatMap(fact => fact.rows.slice(1)));
    const metricField = recipe.metric?.op === 'sum' ? recipe.metric.field : null;
    writeSomaMart(db,insert,result.soma);
    const includeTags = !selected || result.columns.filter(c=>c.isTag).every(c=>selected.includes(c.ref));
    for (const r of result.rows) {
      row([r.key,r.groupKey,r.joinStatus,link('row',r.key),
        ...columns.map(c => c.ref === metricField && repeatedMeasureRows.has(r.key) ? null : r.values[c.ref])]);
      for (const o of r.origins) origin([r.key,o.role,o.tableId,o.source,o.sheet,o.rowNumber]);
      if (includeTags) for (const code of r.tags) tag([r.key,code]);
      for (const o of r.joinCandidateOrigins ?? []) candidate([r.key,o.tableId,o.rowNumber]);
    }
    const fact = insert('dataset_facts',7);
    const factRow = insert('dataset_fact_rows',2);
    for (const f of facts) {
      fact([f.key,f.value,f.unallocated ? 'unallocated' : 'allocated',f.unallocated ? null : f.groupKey,
        f.origin.tableId,f.origin.rowNumber,link('row',f.rows[0])]);
      for (const rowKey of f.rows) factRow([f.key,rowKey]);
    }
    db.run(`CREATE VIEW dataset_fact_groups AS
      SELECT f.allocation_status, f.group_key,
        CASE WHEN f.allocation_status='unallocated' THEN 'Не распределено' ELSE g.label END AS label,
        SUM(f.metric_value) AS metric_value, COUNT(*) AS fact_count
      FROM dataset_facts f LEFT JOIN dataset_groups g ON f.group_key IS g.group_key
      GROUP BY f.allocation_status,f.group_key,g.label;`);
    const group = insert('dataset_groups',5);
    for (const g of result.groups) group([g.key,g.label,g.value,g.rowCount,link('groupKey',g.key)]);
    insert('dataset_totals',5)([result.totals.inputRows,result.totals.filteredRows,result.totals.value,
      result.totals.missingDueRows,result.totals.unallocatedValue]);
    const warning = insert('dataset_warnings',3);
    for (const w of result.warnings) warning([w.code,w.count,w.message]);
    if (!result.sourceFacts) throw new TagSetError(409,'У старого снимка нет независимой сверки. Создайте новый снимок для публикации.');
    const expected = new Map(result.sourceFacts.map(([id,...record])=>[id,record]));
    const actual = db.exec('SELECT fact_key,metric_value,source_table_id,source_row_number FROM dataset_facts')[0]?.values ?? [];
    const errors = [];
    for (const [key,value,tableId,rowNumber] of actual) {
      const original = expected.get(key);
      if (!original || original[0] !== value || original[1] !== tableId || original[2] !== rowNumber) errors.push(key);
      expected.delete(key);
    }
    if (errors.length || expected.size || result.sourceFacts.length !== actual.length)
      throw new TagSetError(409,'Сверка исходных работ не пройдена. Проверьте позиции: '+[...expected.keys(),...errors].slice(0,20).join(', '));
    db.run('COMMIT');
    return db.export();
  } finally {
    for (const stmt of statements) stmt.free();
    db.close();
  }
}
