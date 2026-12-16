import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { createDatasetMart } from '../core/dataset/dataset-mart.mjs';
import { createApiRouter } from '../server/api-routes.mjs';
import { evaluateDataset } from '../core/dataset/dataset-engine.mjs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SQL = await initSqlJs();

test('document mentions keep exact codes and coordinates across revisions', async () => {
  const { findTagMentions } = await import('../core/documents/document-index.mjs');
  const locations = [{ label: 'Страница 2', text: 'Заменить PV-001 на PV-002. PV-001A и pv-001 отдельны.' }];
  const result = findTagMentions(locations, ['PV-001', 'PV-002']);
  assert.deepEqual(result.map(({ code, location }) => [code, location]), [
    ['PV-001', 'Страница 2'], ['PV-002', 'Страница 2']
  ]);
});

test('BI publication keeps a stable path, archives revisions and rejects an older concurrent release', async t => {
  const { createDatasetPublisher } = await import('../core/dataset/dataset-publisher.mjs');
  const folder = await mkdtemp(join(tmpdir(), 'portal-bi-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const publisher = createDatasetPublisher(folder);
  const make = revision => {
    const db = new SQL.Database();
    db.exec('CREATE TABLE dataset_metadata(snapshot_revision INTEGER); INSERT INTO dataset_metadata VALUES (' + revision + ');');
    try { return db.export(); } finally { db.close(); }
  };
  const first = await publisher.publish({ id: 4, revision: 1, bytes: make(1) });
  const second = await publisher.publish({ id: 4, revision: 2, bytes: make(2) });
  assert.equal(first.path, second.path);
  assert.equal((await publisher.status(4)).revision, 2);
  assert.deepEqual(await readFile(join(folder, 'dataset-4-r1.sqlite')), Buffer.from(make(1)));
  await assert.rejects(publisher.publish({ id: 4, revision: 1, bytes: make(1) }), /более новая/);
  assert.equal((await publisher.status(4)).revision, 2);
});

test('SQLite preview lists views, keeps populated sheets and marks overflow before import', async () => {
  const { readSqliteSheets } = await import('../core/excel/sqlite-sheets.mjs');
  const db = new SQL.Database();
  db.exec("CREATE TABLE normal(tag TEXT); INSERT INTO normal VALUES ('PV-001'); CREATE VIEW overview AS SELECT * FROM normal;" +
    "CREATE TABLE oversized(tag TEXT); INSERT INTO oversized VALUES ('A'), ('B'), ('C');");
  try {
    assert.deepEqual(readSqliteSheets(db, 2), [
      { sheet: 'normal', data: [['tag'], ['PV-001']] },
      { sheet: 'oversized', data: [], overflow: true },
      { sheet: 'overview', data: [['tag'], ['PV-001']] }
    ]);
  } finally {
    db.close();
  }
});

test('BI facts count each source work once and expose unallocated cost in either sheet order', () => {
  const table = (tableId, header, rows) => ({
    tableId, source: 'nwd.xlsx', sheet: header, columns: [
      { label: 'Тег', letter: 'A', isTag: true }, { label: header, letter: 'B' }
    ],
    rows: rows.map(([code, value], index) => ({ code, rowNumber: index + 2, values: [code, value] }))
  });
  const works = table(1, 'Стоимость', [['A', 35], ['B', 35], ['C', 4]]);
  const assignments = table(2, 'Подрядчик', [['A', 'Север'], ['A', 'Юг'], ['B', 'Север'], ['C', 'Север']]);
  for (const workSide of ['L', 'R']) {
    const assignmentSide = workSide === 'L' ? 'R' : 'L';
    const recipe = { leftTableId: workSide === 'L' ? 1 : 2, rightTableId: workSide === 'L' ? 2 : 1,
      join: { left: 'L:A', right: 'R:A' }, groupBy: assignmentSide + ':B',
      metric: { op: 'sum', field: workSide + ':B' } };
    const result = evaluateDataset(recipe, [works, assignments]);
    const snapshot = { id: 1, name: 'Монтаж', revision: 1, createdAt: '2026-12-12', recipe, sourceVersions: [], result };
    const db = new SQL.Database(createDatasetMart(SQL, snapshot, 'http://192.168.1.20/projects/nwd/'));
    try {
      assert.deepEqual(db.exec('SELECT COUNT(*), SUM(metric_value) FROM dataset_facts')[0].values, [[3, 74]]);
      assert.deepEqual(db.exec('SELECT metric_value FROM dataset_fact_groups WHERE allocation_status = \'unallocated\'')[0].values, [[35]]);
      assert.deepEqual(db.exec('SELECT SUM(metric_value) FROM dataset_fact_groups')[0].values, [[74]]);
    } finally { db.close(); }
  }
});

const adapters = { node: () => openNodeDatabase(':memory:'), portable: () => openSqlJsDatabase(SQL) };
for (const [name, open] of Object.entries(adapters)) {
  test(name + ' rejects incompatible source revisions and skips identical rows', t => {
    const c = createCatalog(open());
    t.after(() => c.close());
    const table = (name, headers, rows) => c.importExcel({kind:'table-source', name, source:name+'.csv',
      sheet:'CSV', tagColumn:null, headerRow:1, headers, rows}).tableId;
    const previousId = table('First',['ID','Value','Old'],[['001',0,3],['A',2,4],['a',5,6]]);
    const tableId = table('Second',['Value','Key','New'],[[5,'a',7],[null,'001',8],[3,'1',9]]);
    const request = {previousId, tableId, previousKey:'A', nextKey:'B'};
    assert.throws(() => c.datasets.linkRevision(request), /Столбцы изменились/);
    assert.equal(c.datasets.sources().length, 2);
    assert.equal(c.tags().length, 0);
    const update = (headers,rows) => c.datasets.linkRevision({...request,nextKey:'A',tableId:table('Other',headers,rows)});
    assert.throws(() => update(['ID'],[['x'],['x']]), /повторяется.*2 и 3/);
    assert.throws(() => update(['ID','N'],[[null,0]]), /Пустой ключ/);
    assert.throws(() => update(['ID','N','N'],[['x',1,2]]), /Столбцы изменились/);
    assert.equal(update(['ID','Value','Old'],[['A',2,4],['a',5,6],['001',0,3]]).identical,true);
  });

  test(name + ' preserves exact sheet revisions and immutable typed snapshots', t => {
    const c = createCatalog(open());
    t.after(() => c.close());
    const supply = (name, amount) => c.importExcel({ name, source: 'register.xlsx', sheet: 'Смета', headerRow: 1, tagColumn: 0,
      headers: ['Тег','Сумма'], rows: [['P-01',amount]] }).tableId;
    const original = supply('Первый источник', 12);
    const independent = supply('Второй источник', 90);
    const newer = supply('Новая версия', 20);
    assert.equal(c.datasets?.sources().length, 3);
    assert.equal(c.datasets.sources().find(s => s.tableId === original).revision, 1);
    const selected = c.datasets.preview({ leftTableId: original,
      sheetSelection: { filters: [{ column: 1, values: [12] }], sort: { column: 1, direction: 'asc' } } });
    assert.equal(selected.result.rows.length, 1);
    assert.equal(c.datasets.preview({ leftTableId: original,
      sheetSelection: { filters: [{ column: 1, values: [90] }] } }).result.rows.length, 0);
    const recipe = { leftTableId: original, grain:'row', fields:[{ref:'L:A',type:'text'},{ref:'L:B',type:'number'}],
      metric:{op:'sum',field:'L:B'} };
    const saved = c.datasets.save({ name:'Контроль', mode:'live', recipe });
    assert.equal(saved.result.totals.value, 12);
    assert.equal(c.datasets.save({ name:'Контроль', mode:'live', recipe }).id, saved.id);
    const old = c.datasets.snapshot(saved.id);
    assert.ok(old.revision > 0);
    assert.equal(c.datasets.snapshot(saved.id).revision, old.revision);
    c.datasets.linkRevision({previousId: original,tableId:newer});
    c.datasets.linkRevision({previousId: original,tableId:newer});
    assert.equal(c.datasets.get(saved.id).result.totals.value, 20);
    assert.equal(c.datasets.get(saved.id,old.revision).result.totals.value, 12);
    assert.equal(c.datasets.get(saved.id).result.rows[0].origins[0].tableId, newer);
    assert.equal(c.datasets.get(saved.id).result.rows[0].origins[0].rowNumber, 2);
    assert.equal(c.datasets.sources().find(s=>s.tableId===independent).revision, 1);
    assert.equal(c.datasets.get(saved.id).sourceVersions[0].revision, 2);
    const next = c.datasets.snapshot(saved.id);
    assert.ok(next.revision > old.revision);
    assert.equal(c.datasets.get(saved.id,old.revision).sourceVersions[0].tableId, original);
    const evidence = { models:[{model:'test.nwd',revision:'a'.repeat(64),status:'ready'}],complete:true };
    const identified = c.datasets.snapshot(saved.id, evidence);
    assert.ok(identified.revision > next.revision);
    assert.deepEqual(c.datasets.get(saved.id,identified.revision).modelEvidence, evidence);
    const bytes = createDatasetMart(SQL,identified,'http://127.0.0.1:8775/projects/example/');
    const mart = new SQL.Database(bytes);
    try {
      const data = mart.exec('SELECT L_B,typeof(L_B),portal_url FROM dataset_rows')[0].values[0];
      assert.deepEqual(data.slice(0,2),[20,'real']);
      assert.deepEqual(mart.exec('SELECT input_rows,filtered_rows,metric_value FROM dataset_totals')[0].values[0],[1,1,20]);
      const link = new URL(data[2]);
      assert.equal(link.pathname,'/projects/example/');
      assert.equal(link.searchParams.get('revision'),String(identified.revision));
      assert.equal(link.searchParams.get('asOf'),identified.createdAt);
      assert.deepEqual(mart.exec('SELECT source_file,sheet,row_number FROM dataset_origins')[0].values[0],
        ['register.xlsx','Смета',2]);
    } finally { mart.close(); }
    const damaged = c.importExcel({name:'Переставленные столбцы',source:'v3.xlsx',sheet:'Смета',headerRow:1,
      tagColumn:0,headers:['Тег','Количество'],rows:[['P-01',1000]]}).tableId;
    c.datasets.linkRevision({previousId:newer,tableId:damaged});
    assert.throws(()=>c.datasets.get(saved.id),/столбец B/i);
    assert.equal(c.datasets.get(saved.id,old.revision).result.totals.value,12);
    if (name === 'portable') {
      const reopened = createCatalog(openSqlJsDatabase(SQL,c.exportBytes()));
      try {
        assert.equal(reopened.datasets.get(saved.id,old.revision).result.totals.value,12);
        assert.equal(reopened.datasets.get(saved.id,identified.revision).modelEvidence.models[0].revision,evidence.models[0].revision);
        assert.equal(reopened.datasets.sources().find(s=>s.tableId===damaged).revision,3);
      } finally { reopened.close(); }
    }
  });
}

test('shared dataset API paginates grouped rows and validates NWD revision before historical navigation', async t => {
  const c = createCatalog(adapters.node());
  t.after(()=>c.close());
  const {tableId} = c.importExcel({name:'Источник',source:'v.xlsx',sheet:'Лист',headerRow:1,tagColumn:0,
    headers:['Тег','Зона'],rows:[['A-1','Север'],['A-2','Юг'],['A-3','Север']]});
  let hash = 'a'.repeat(64);
  const nwdSearch = {search:async()=>({complete:true,models:[{model:'test.nwd',revision:hash,status:'ready'}]})};
  const route = createApiRouter({catalog:c,nwdSearch,getDatasetSql:async()=>SQL});
  const request = (method,path,body) => {
    const url = new URL(path,'http://127.0.0.1');
    return route({method,pathname:url.pathname,searchParams:url.searchParams,body,portalUrl:'http://127.0.0.1/projects/p/'});
  };
  const recipe = {leftTableId:tableId,grain:'row',groupBy:'L:B',metric:{op:'count'}};
  const saved = (await request('POST','/api/datasets',{name:'Проверка',mode:'snapshot',recipe})).json;
  assert.equal(saved.modelCompatibility.status,'verified');
  await assert.rejects(request('GET','/api/datasets/1?revision=1&asOf=invalid'),/дата/i);
  const group = saved.result.groups.find(g=>g.label==='Север');
  const page = (await request('GET','/api/datasets/1?revision=1&limit=1&groupKey='+encodeURIComponent(group.key))).json;
  assert.equal(page.totalRows,2);
  assert.equal(page.result.rows.length,1);
  assert.equal(page.result.groups.length,2);
  const last = saved.result.rows.at(-1);
  const addressed = (await request('GET','/api/datasets/1?revision=1&limit=1&row='+encodeURIComponent(last.key))).json;
  assert.equal(addressed.offset,2);
  assert.equal(addressed.result.rows[0].key,last.key);
  await assert.rejects(request('GET','/api/datasets/1?row=missing'),/Строка/);
  hash = 'b'.repeat(64);
  assert.equal((await request('GET','/api/datasets/1?revision=1')).json.modelCompatibility.status,'changed');
  assert.ok((await request('GET','/api/datasets/1/mart.sqlite?revision=1')).bytes.length > 4096);
  await assert.rejects(request('GET','/api/datasets/1/mart.sqlite'),/ревизию/);
  const renamed = (await request('POST','/api/datasets',{id:1,name:'Другой заголовок',mode:'snapshot',
    recipe:{...recipe,filters:[{field:'L:B',op:'eq',value:'Юг'}]}})).json;
  assert.equal(renamed.id,1);
  assert.equal(renamed.revision,2);
  assert.equal(renamed.totalRows,1);
  const beforeEdit = (await request('GET','/api/datasets/1?revision=1')).json;
  assert.equal(beforeEdit.name,'Проверка');
  assert.equal(beforeEdit.totalRows,3);
});

test('dataset geometry filters match the sheet and frozen revisions retain their selected rows', async t => {
  const catalog = createCatalog(adapters.node());
  t.after(() => catalog.close());
  const { tableId } = catalog.importExcel({ name:'Ведомость', source:'test.xlsx', sheet:'Монтаж', headerRow:1, tagColumn:0,
    headers:['Тег','Работа'], rows:[['A-1','A'],['A-2','B'],['A-3','C']] });
  let linked = new Set(['A-1']);
  const unverified = new Set(['A-3']);
  let lookups = 0;
  const route = createApiRouter({ catalog, readNwdCoverage:async () => { lookups++; return { linked, unverified }; } });
  const request = async (method, path, body) => {
    const url = new URL(path, 'http://127.0.0.1');
    return (await route({ method, pathname:url.pathname, searchParams:url.searchParams, body })).json;
  };
  const tags = data => data.result.rows.flatMap(row => row.tags);
  const recipe = { leftTableId:tableId, sheetSelection:{ geometry:'missing' } };
  const sheet = await request('POST', '/api/excel-tables/' + tableId, { geometry:'missing' });
  assert.deepEqual(sheet.rows.map(row => row.code), ['A-2']);
  assert.deepEqual(tags(await request('POST','/api/datasets/preview',{ recipe })), ['A-2']);
  const live = await request('POST','/api/datasets',{ name:'Без 3D', mode:'live', recipe });
  const path = '/api/datasets/' + live.id;
  assert.deepEqual(tags(live), ['A-2']);
  const one = await request('POST',path+'/snapshots',{});
  linked = new Set(['A-2']);
  assert.deepEqual(tags(await request('GET',path)), ['A-1']);
  const two = await request('POST',path+'/snapshots',{});
  assert.notEqual(two.revision, one.revision);
  const before = lookups;
  assert.deepEqual(tags(await request('GET',path+'?revision='+one.revision)), ['A-2']);
  assert.equal(lookups, before);
  assert.deepEqual(tags(await request('POST','/api/datasets/preview',{
    recipe:{ ...recipe, sheetSelection:{ geometry:'linked' } }
  })), ['A-2']);
});

test('Portable dataset publisher validates marts, archives revisions and rejects facts mismatch without replacing the previous publication', async () => {
  const { createPortableDatasetPublisher } = await import('../core/dataset/portable-publisher.mjs');
  const files = new Map();
  const downloads = [];
  let mode = 'folder';
  const store = {
    getState: () => ({ mode }),
    async readMartFile(name) {
      const file = files.get(name);
      return file ? { bytes: file.bytes, size: file.bytes.length, lastModified: 1767323045000 } : null;
    },
    async writeMartFile(name, bytes) { files.set(name, { bytes: new Uint8Array(bytes) }); },
    downloadBytes(bytes, filename) { downloads.push({ bytes: new Uint8Array(bytes), filename }); }
  };
  const make = (revision, value = 10, id = 4, url = 'http://127.0.0.1:8775/projects/p/') => {
    const db = new SQL.Database();
    try {
      db.run('CREATE TABLE dataset_metadata(dataset_id INTEGER, snapshot_revision INTEGER, portal_url TEXT)');
      db.run('INSERT INTO dataset_metadata VALUES (?,?,?)', [id, revision, url]);
      db.run('CREATE TABLE dataset_facts(fact_key TEXT PRIMARY KEY, metric_value REAL, source_table_id INTEGER, source_row_number INTEGER)');
      db.run('INSERT INTO dataset_facts VALUES (?,?,?,?)', ['a:1', value, 1, 2]);
      return db.export();
    } finally { db.close(); }
  };
  const facts = value => [['a:1', value, 1, 2]];
  const publisher = createPortableDatasetPublisher(store, { getSqlJs: async () => SQL });
  const first = make(1, 10);
  const published = await publisher.publish({ id: 4, revision: 1, bytes: first, expectedFacts: facts(10) });
  assert.equal(published.storage, 'folder');
  assert.equal((await publisher.status(4)).revision, 1);
  assert.deepEqual([...files.keys()].sort(), ['dataset-4-r1.sqlite', 'dataset-4.sqlite']);
  assert.deepEqual(Buffer.from(files.get('dataset-4-r1.sqlite').bytes), Buffer.from(first));
  assert.equal(downloads.length, 0);

  const second = make(2, 20);
  await publisher.publish({ id: 4, revision: 2, bytes: second, expectedFacts: facts(20) });
  assert.equal((await publisher.status(4)).revision, 2);
  assert.deepEqual(Buffer.from(files.get('dataset-4-r1.sqlite').bytes), Buffer.from(first), 'old archive remains available');
  assert.deepEqual(Buffer.from(files.get('dataset-4.sqlite').bytes), Buffer.from(second), 'active file is the new revision');
  assert.deepEqual(Buffer.from(files.get('dataset-4-r2.sqlite').bytes), Buffer.from(second));
  await assert.rejects(publisher.publish({ id: 4, revision: 1, bytes: first, expectedFacts: facts(10) }), /более новая/);
  assert.equal((await publisher.status(4)).revision, 2);

  await assert.rejects(publisher.publish({ id: 4, revision: 3, bytes: make(3, 30), expectedFacts: facts(10) }), /Сверка/);
  assert.equal((await publisher.status(4)).revision, 2, 'failed facts check keeps the previous publication');
  await assert.rejects(publisher.publish({ id: 4, revision: 2, bytes: make(2, 99) }), /отличается/);
  assert.deepEqual(Buffer.from(files.get('dataset-4.sqlite').bytes), Buffer.from(second));
  await assert.rejects(publisher.publish({ id: 4, revision: 4, bytes: make(5, 40) }), /Проверка витрины/);
  await assert.rejects(publisher.publish({ id: 4, revision: 4, bytes: new Uint8Array([1, 2, 3, 4]) }), (error) => error.status === 409);
  assert.equal(files.has('dataset-4-r4.sqlite'), false);

  mode = 'memory';
  files.clear();
  const memoryPublisher = createPortableDatasetPublisher(store, { getSqlJs: async () => SQL });
  const downloaded = await memoryPublisher.publish({ id: 4, revision: 1, bytes: first, expectedFacts: facts(10) });
  assert.equal(downloaded.storage, 'download');
  assert.equal(downloaded.downloaded, true);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].filename, 'dataset-4-r1.sqlite');
  assert.deepEqual(Buffer.from(downloads[0].bytes), Buffer.from(first));
  assert.equal(files.size, 0, 'memory mode offers a download instead of writing a folder');
  assert.equal((await memoryPublisher.status(4)).revision, 1);
  mode = 'opfs';
  const opfsPublisher = createPortableDatasetPublisher(store, { getSqlJs: async () => SQL });
  await opfsPublisher.publish({ id: 4, revision: 2, bytes: second, expectedFacts: facts(20) });
  assert.equal(downloads.length, 2);
  assert.equal(downloads[1].filename, 'dataset-4-r2.sqlite');
  assert.equal(files.size, 0);
  const invalidBefore = downloads.length;
  await assert.rejects(opfsPublisher.publish({ id: 4, revision: 3, bytes: make(3, 30), expectedFacts: facts(10) }), /Сверка/);
  assert.equal(downloads.length, invalidBefore, 'invalid mart must not be downloaded');
});
