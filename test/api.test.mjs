import { grantLocalSnapshot } from './snapshot-policy-fixture.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import readXlsxFile, { readSheet } from 'read-excel-file/node';
import { buildWorkbookBytes } from '../core/excel/excel-export.mjs';
import { test } from 'node:test';
import { startPortal } from '../server/server.mjs';
import { tryFastInterpret } from '../core/dataset/query-rules.mjs';

test('migration removes unrelated candidates and sends legacy normalized links for review', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-migrate-nwd-codes-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, body) => fetch(portal.url + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.equal((await request('/api/excel-import', {
    source: 'nwd.xlsx', name: 'Теги', sheet: 'Теги', tagColumn: 0, headerRow: 1,
    headers: ['Тег'], rows: [['1140-UX-001'], ['1140_up_001'], ['1140-UP-002'], ['Сталь']]
  })).status, 201);
  await portal.close();
  const old = new DatabaseSync(dbPath);
  try {
    old.exec('PRAGMA user_version = 13');
    const candidates = (name) => [{ model: 'plant.nwd', size: 4096, id: 1, name, path: name, geometry: 1 }];
    const put = old.prepare('INSERT INTO nwd_tag_matches VALUES (?, ?, ?, ?)');
    put.run('1140-UX-001', JSON.stringify(candidates('/1140-UP-001')), 0, 1);
    put.run('1140_up_001', JSON.stringify(candidates('/1140-UP-001')), 0, 1);
    put.run('1140-UP-002', JSON.stringify(candidates('/1140-UP-001')), null, 1);
    put.run('Сталь',JSON.stringify([{...candidates('Valve')[0],property:{group:'PDMS',name:'Материал',value:'Сталь'}}]),0,1);
  } finally {
    old.close();
  }
  portal = await startPortal({ port: 0, dbPath });
  const endpoint = '/api/nwd-tag-matches';
  const { matches } = await (await request(endpoint)).json();
  assert.deepEqual(matches.map(({ code, selected }) => [code, selected]), [['1140_up_001', null],['Сталь',null]]);
  assert.equal(matches[0].history[0].action, 'review');
  const unsafe = { code: matches[0].code, candidates: matches[0].candidates, count: 1, selected: 0 };
  assert.equal((await request(endpoint, { matches: [unsafe] })).status, 400);
  assert.equal(matches[1].history[0].action,'review');
  const invalid = { code: '1140-UX-001', candidates: matches[0].candidates, count: 1, selected: 0 };
  assert.equal((await request(endpoint, { matches: [invalid] })).status, 400);
});

test('archived XLS, confirmed NWD candidate and combined filters survive a server restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-book-filters-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const rows = Array.from({ length: 90 }, (_, i) =>
    ['VAL-' + (i + 100), i < 75 ? 'Готов' : 'Отложен', i >= 84 ? null : 'Север']);
  const contents = Buffer.from(await buildWorkbookBytes([
    { sheetName: 'Реестр', rawRows: true, rows: [['Тег', 'Статус', 'Участок'], ...rows] }
  ]));
  const archive = await fetch(portal.url + '/api/excel-workbooks', {
    method: 'POST', headers: { 'X-Workbook-Name': encodeURIComponent('Связи.xlsx') }, body: contents
  });
  assert.equal(archive.status, 201);
  const { id: workbookId } = await archive.json();
  const request = (path, body, method = 'POST') => fetch(portal.url + path, body && {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const imported = await request('/api/excel-import', {
    source: 'Связи.xlsx', name: 'Проверка книги', sheet: 'Реестр', workbookId,
    headerRow: 1, tagColumn: 0, headers: ['Тег', 'Статус', 'Участок'], rows
  });
  assert.equal(imported.status, 201);
  const { tableId } = await imported.json();
  const candidate = { model: 'site.nwd', size: 4096, id: 1, name: 'Valve', path: 'Plant › Valve', geometry: 1,
    property: { group: 'PDMS', name: 'Tag', value: 'VAL-184' } };
  const matches = '/api/nwd-tag-matches';
  const wrong = { ...candidate, property: { ...candidate.property, value: 'VAL-184-extra' } };
  assert.equal((await request(matches, { matches: [{ code: 'VAL-184', candidates: [wrong], count: 1, selected: null }] })).status, 400);
  const repeated = Array.from({ length: 13 }, (_, index) => ({
    ...candidate, id: index + 2, property: { ...candidate.property, value: 'VAL-185' }
  }));
  assert.equal((await request(matches, {
    matches: [{ code: 'VAL-185', candidates: repeated, count: repeated.length, selected: null }]
  })).status, 200);
  assert.equal((await request(matches, { matches: [{ code: 'VAL-184', candidates: [candidate], count: 1, selected: null }] })).status, 200);
  assert.equal((await request(matches, { code: 'VAL-184', candidate }, 'PUT')).status, 200);
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  const index = await (await request('/api/excel-tables')).json();
  assert.equal(index.tables[0].workbookId, workbookId);
  assert.equal(index.workbooks[0].name, 'Связи.xlsx');
  assert.deepEqual(Buffer.from(await (await request('/api/excel-workbooks/' + workbookId)).arrayBuffer()), contents);
  const parsed = await readSheet(contents, 'Реестр');
  assert.equal(parsed.length, 91);
  assert.deepEqual((await readXlsxFile(contents)).map(s => s.sheet), ['Реестр']);
  const filters = [{ column: 1, values: ['Отложен'] }, { column: 2, values: [null] }];
  const table = '/api/excel-tables/' + tableId;
  const { rows: pageRows, total } = await (await request(table, { filters })).json();
  assert.equal(total, 6);
  assert.equal(pageRows[0].rowNumber, 86);
  assert.equal(pageRows[0].withGeometry, true);
  const facet = await (await request(table + '?column=2', { filters })).json();
  assert.deepEqual(facet.values.map(({ value, count }) => [value, count]).sort(), [[null, 6], ['Север', 9]].sort());
  const state = await (await request(matches)).json();
  assert.equal(state.matches[0].selected, 0);
  assert.deepEqual(state.matches[0].candidates[0], candidate);
  assert.equal(state.matches[1].selected, null);
  assert.deepEqual(state.matches[1].candidates, repeated);
});

test('workbook deletion removes its archive and every sheet, even with another upload of the same name', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-workbook-delete-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const source = 'Монтаж & поставка.xlsx';
  const upload = async (values) => {
    const response = await fetch(portal.url + '/api/excel-workbooks', {
      method: 'POST', headers: { 'X-Workbook-Name': encodeURIComponent(source) },
      body: Buffer.from(await buildWorkbookBytes([{ sheetName: 'Реестр', rawRows: true, rows: values }]))
    });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  const workbookId = await upload([['Тег', 'Статус'], ['WORKBOOK-01', 'Готов']]);
  const otherBook = await upload([['Тег', 'Статус'], ['WORKBOOK-02', 'Ожидает']]);
  const main = { headerRow: 1, sheet: 'Реестр', headers: ['Тег', 'Статус'], tagColumn: 0 };
  const importSheet = async (data) => {
    const response = await fetch(portal.url + '/api/excel-import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, ...main, ...data })
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const { set } = await importSheet({ createSet: true, name: 'Импортированные теги', workbookId, rows: [['WORKBOOK-01', 'Готов']],
    otherSheets: [{ ...main, sheet: 'Монтаж', rows: [['WORKBOOK-01', 'Север']] }] });
  const legacy = await importSheet({ kind: 'table-source', name: 'Старая регистрация', rows: [['WORKBOOK-01', 'Юг']] });
  const index = async () => (await fetch(portal.url + '/api/excel-tables')).json();
  const removed = (await index()).tables.filter(table => table.workbookId === workbookId);
  assert.equal(removed.length, 2);

  const endpoint = '/api/excel-workbooks/' + workbookId;
  const deletion = await fetch(portal.url + endpoint, { method: 'DELETE' });
  assert.equal(deletion.status, 200);
  assert.deepEqual((await deletion.json()).tableIds.sort(), removed.map(table => table.id).sort());
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  const current = await index();
  assert.deepEqual(current.workbooks.map(book => book.id), [otherBook]);
  assert.deepEqual(current.tables.map(table => table.id), [legacy.tableId]);
  assert.equal((await fetch(portal.url + endpoint)).status, 404);
  await Promise.all(removed.map(async ({ id }) => {
    assert.equal((await fetch(portal.url + '/api/excel-tables/' + id)).status, 404);
  }));
  assert.equal((await fetch(portal.url + '/api/excel-workbooks/' + otherBook)).status, 200);
  const tag = await (await fetch(portal.url + '/api/tags/WORKBOOK-01')).json();
  assert.equal(tag.status, '');
  assert.ok(tag.history.some(h=>h.oldValue==='Готов'));
  const retainedSet = await (await fetch(portal.url + '/api/tag-sets/' + set.id)).json();
  assert.deepEqual(retainedSet.codes, ['WORKBOOK-01']);
});

test('deleting unarchived sources preserves a live dataset and keeps its source history usable', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-source-delete-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const post = async (path, body) => {
    const response = await fetch(portal.url + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const value = await response.json();
    assert.ok(response.ok, value.error);
    return value;
  };
  const imported = (source, label) => post('/api/excel-import', {
    kind: 'table-source', name: label, source, sheet: label, headerRow: 1, tagColumn: 0,
    headers: ['Тег', 'Участок'], rows: [['VAL-01', label]]
  });
  const original = 'Первая версия & вложения.csv';
  const base = await imported(original, 'Север');
  const auxiliary = await imported(original, 'Соседний лист');
  const head = await imported('actual.xlsx', 'Юг');
  const replacement = await imported('other.xlsx', 'Запад');
  await post('/api/datasets/sources/revision', { previousId: base.tableId, tableId: head.tableId });
  const recipe = (leftTableId) => ({ leftTableId, grain: 'row', fields: [], filters: [], groupBy: 'L:B', metric: { op: 'count' } });
  const live = await post('/api/datasets', { name: 'План монтажа', mode: 'live', recipe: recipe(base.tableId) });
  const snapshot = await post('/api/datasets', { name: 'Зафиксированный план', mode: 'snapshot', recipe: recipe(base.tableId) });
  const remove = source => fetch(portal.url + '/api/excel-workbooks?' + new URLSearchParams({ source }), { method: 'DELETE' });
  for (const source of [original, 'actual.xlsx']) {
    const response = await remove(source);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /План монтажа/);
  }
  const current = await (await fetch(portal.url + '/api/datasets/' + live.id)).json();
  assert.equal(current.sourceVersions[0].tableId, head.tableId);
  await post('/api/datasets', { id: live.id, name: live.name, mode: 'live', recipe: recipe(replacement.tableId) });
  const deleted = await remove(original);
  assert.equal(deleted.status, 200);
  assert.deepEqual((await deleted.json()).tableIds.sort(), [base.tableId, auxiliary.tableId].sort());
  const { sources } = await (await fetch(portal.url + '/api/datasets/sources')).json();
  assert.equal(sources.some(source => source.source === original), false);
  assert.deepEqual(sources.filter(source => source.tableId === head.tableId).map(({ familyId, revision }) => [familyId, revision]),
    [[head.tableId, 2]]);
  assert.equal((await remove('actual.xlsx')).status, 200);
  const frozen = await (await fetch(portal.url + '/api/datasets/' + snapshot.id)).json();
  assert.deepEqual(frozen.result, snapshot.result);
});

test('NWD properties import keeps repeated values and works without the source model', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-nwd-sheet-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, body) => fetch(portal.url + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const response = await request('/api/excel-import', {
    kind: 'nwd-export', name: 'Свойства из NWD', source: 'props.xlsx', sheets: [{
      sheet: 'Свойства NWD', headerRow: 1,
      headers: ['Файл NWD', 'ID узла', 'Объект', 'Вкладка', 'Свойство', 'Значение', 'Родительский узел'],
      rows: [['model.nwd', 41, 'V-101', 'PDMS', 'Масса', 0], ['model.nwd', 41, 'V-101', 'PDMS', 'Масса', 7]]
    }]
  });
  assert.equal(response.status, 201);
  const imported = await response.json();
  assert.equal(imported.set, null);
  const page = await (await request('/api/excel-tables/' + imported.tableId + '?q=' + encodeURIComponent('масса'))).json();
  assert.deepEqual(page.rows.map(({ values, code }) => [values[5], code]), [[0, null], [7, null]]);
});

test('Excel sorting and 3D availability apply before pagination and preserve row links', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'excel-geometry-sorting-'));
  const portal = await startPortal({ port:0, dbPath:join(directory,'tags.sqlite') });
  t.after(async()=>{await portal.close(); await rm(directory,{recursive:true,force:true});});
  const request = (path, body) => fetch(portal.url + path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const rows = Array.from({length:83},(_,i)=>['QA-'+i,'Зона '+String(83-i).padStart(3,'0'),i]);
  rows.push(['V3_NE_HI','Якорь',100],['V3_NW_LO','Альфа',2],['UNKNOWN','Ёмкость',null]);
  const imported = await request('/api/excel-import',{kind:'table-source',source:'sort.xlsx',name:'Проверка',sheet:'Реестр',
    tagColumn:0,headerRow:1,headers:['Тег','Зона','Число'],rows});
  assert.equal(imported.status,201);
  const path = '/api/excel-tables/'+(await imported.json()).tableId;
  const asc = await (await request(path,{sort:{column:1,direction:'asc'}})).json();
  assert.deepEqual(asc.rows.slice(0,3).map(r=>r.values[1]),['Альфа','Ёмкость','Зона 001']);
  const desc = await (await request(path,{sort:{column:1,direction:'desc'}})).json();
  assert.deepEqual(desc.rows.slice(0,2).map(r=>r.values[1]),['Якорь','Зона 083']);
  const origin = await (await request(path+'?row=2',{sort:{column:1,direction:'asc'}})).json();
  assert.equal(origin.offset,75);
  assert.ok(origin.rows.some(row=>row.rowNumber===2));
  const linked = await (await request(path,{geometry:'linked',sort:{column:1,direction:'asc'}})).json();
  assert.deepEqual(linked.rows.map(r=>r.code),['V3_NW_LO','V3_NE_HI']);
  const missing = await (await request(path,{geometry:'missing',filters:[{column:1,values:['Ёмкость','Альфа']}]})).json();
  assert.deepEqual(missing.rows.map(r=>r.values[0]),['UNKNOWN']);
  const facet = await (await request(path+'?column=1',{geometry:'linked'})).json();
  assert.deepEqual(facet.values.map(v=>v.value),['Альфа','Якорь']);
  const numeric = await (await request(path,{sort:{column:2,direction:'desc'}})).json();
  assert.deepEqual(numeric.rows.slice(0,3).map(r=>r.values[2]),[100,82,81]);
  assert.equal((await request(path,{sort:{column:100,direction:'asc'}})).status,400);
});

test('partial Excel import keeps conflicting and unkeyed rows without losing the tags it can identify', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-excel-partial-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const response = await fetch(portal.url + '/api/excel-import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      createSet: true, name: 'Частичное распознавание', source: 'tags.csv', sheet: 'CSV',
      headerRow: 0, headers: ['Столбец A', 'Столбец B'], tagColumn: 0, allowPartial: true,
      rows: [['VAL-101', 'Открыт'], ['VAL-101', 'Закрыт'], [null, 'Без тега'], ['P-201', 'Готов']]
    })
  });
  assert.equal(response.status, 201);
  const imported = await response.json();
  assert.deepEqual(imported.set.codes, ['VAL-101', 'P-201']);
  assert.equal(imported.stats.conflicts, 1);
  assert.equal(imported.stats.noTag, 1);
  const page = await (await fetch(portal.url + '/api/excel-tables/' + imported.tableId)).json();
  assert.equal(page.table.headerRow, 0);
  assert.deepEqual(page.rows.map(({ rowNumber, values }) => [rowNumber, values[1]]),
    [[1, 'Открыт'], [2, 'Закрыт'], [3, 'Без тега'], [4, 'Готов']]);
});

test('saved search criteria survive a restart and stay in their project', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-search-presets-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const { path } = await (await request('/api/projects', 'POST', { name: 'Поиск в проекте' })).json();
  const endpoint = path + '/api/saved-searches';
  const criteria = { query: 'EQ', facets: { geometry: 'linked' }, rules: [
    { field: 'code', op: 'contains', value: 'RISER' }, { field: 'storey', value: 'Plant level' }
  ], match: 'any' };
  const response = await request(endpoint, 'POST', { name: 'Моя выборка', criteria });
  assert.equal(response.status, 201);
  const saved = await response.json();
  assert.deepEqual(saved.criteria, criteria);
  assert.equal((await request(endpoint, 'POST', { name: 'моя выборка', criteria })).status, 409);
  assert.equal((await request(endpoint, 'POST', { name: 'Пустой', criteria: {} })).status, 400);

  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual((await (await request('/api/saved-searches')).json()).searches, []);
  assert.deepEqual((await (await request(endpoint)).json()).searches, [saved]);
  assert.equal((await request(endpoint + '/' + saved.id, 'DELETE')).status, 200);
  assert.deepEqual((await (await request(endpoint)).json()).searches, []);
});

test('projects keep their own registry and models across a server restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-projects-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, options) => fetch(portal.url + path, options);
  const post = (path, body) => request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const created = await post('/api/projects', { name: 'Новый объект' });
  assert.equal(created.status, 201);
  const { path } = await created.json();
  assert.match(path, /^\/projects\/[a-z0-9-]+$/);
  assert.deepEqual((await (await request(path + '/api/tags')).json()).tags, []);
  assert.deepEqual((await (await request(path + '/api/models')).json()).models, []);

  const imported = await post(path + '/api/excel-import', {
    name: 'Теги объекта', source: 'assets.xlsx', sheet: 'Теги', tagColumn: 0, headerRow: 1,
    headers: ['Тег', 'Состояние'], rows: [['PRJ-101', 'Готов']]
  });
  assert.equal(imported.status, 201);
  const source = await readFile(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const uploaded = await request(path + '/api/models', {
    method: 'POST', headers: { 'x-model-name': 'project.nwd' }, body: source
  });
  assert.equal(uploaded.status, 201);
  const model = await uploaded.json();
  assert.ok(model.url.startsWith(path + '/api/models/'));
  assert.equal((await request(model.url.slice(path.length))).status, 404);
  assert.equal((await request('/api/tags/PRJ-101')).status, 404);

  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  assert.ok((await (await request('/api/projects')).json()).projects.some((p) => p.path === path));
  const registry = await (await request(path + '/api/tags')).json();
  assert.equal(registry.project.name, 'Новый объект');
  assert.equal(registry.project.modelUrl, model.url);
  assert.deepEqual(registry.tags.map(({ code }) => code), ['PRJ-101']);
  assert.deepEqual(Buffer.from(await (await request(model.url)).arrayBuffer()), source);
});

test('painting a whole sheet reaches tags beyond the first page and supports resetting one color', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-model-colors-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const imported = await request('/api/excel-import', 'POST', {
    name: 'Лист для окраски', source: 'assets.xlsx', sheet: 'Теги', tagColumn: 0, headerRow: 1,
    headers: ['Тег', 'Состояние'],
    rows: [...Array.from({ length: 76 }, (_, i) => ['PAINT-' + i]), ['V3_NE_HI', 'Готов к эксплуатации']]
  });
  assert.equal(imported.status, 201);
  const { tableId } = await imported.json();
  assert.equal((await (await request('/api/tags/V3_NE_HI')).json()).status, 'Готов');
  const painted = await request('/api/model-colors', 'POST', { tableId, color: '#6412df' });
  assert.equal(painted.status, 200);
  assert.equal((await painted.json()).colors.length, 77);
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  const colors = (await (await request('/api/model-colors')).json()).colors;
  assert.ok(colors.some(({ code, color }) => code === 'V3_NE_HI' && color === '#6412df'));
  assert.equal((await request('/api/model-colors', 'POST', { codes: ['V3_NE_HI'], color: null })).status, 200);
  assert.equal((await (await request('/api/model-colors')).json()).colors.length, 76);
  assert.equal((await request('/api/model-colors', 'POST', { codes: ['V3_NE_HI'], color: 'red' })).status, 400);
});

test('deleting a managed project removes it from the list after server restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-project-delete-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const endpoint = '/api/projects';
  const create = async (name) => (await request(endpoint, 'POST', { name })).json();
  const removed = await create('Удаляемый проект');
  const kept = await create('Соседний проект');
  await (await request(removed.path + '/api/tags')).json();
  assert.equal((await request(endpoint, 'DELETE', { path: '/' })).status, 400);
  assert.equal((await request(endpoint, 'DELETE', { path: removed.path })).status, 200);
  assert.equal((await request(removed.path + '/api/tags')).status, 404);
  assert.equal((await request(endpoint, 'DELETE', { path: removed.path })).status, 404);
  const id = removed.path.split('/').at(-1);
  assert.equal(existsSync(join(directory, 'projects', id)), false);
  assert.equal(existsSync(join(directory, 'projects', '.deleted-' + id, 'tags.sqlite')), true);
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual((await (await request(endpoint)).json()).projects.map(({ path }) => path), ['/', kept.path]);
  assert.equal((await request(kept.path + '/api/tags')).status, 200);
});

test('manual NWD colors persist without tags and can be reset on part of a range', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-nwd-paint-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const endpoint = '/api/model-colors';
  const request = (method, body) => fetch(portal.url + endpoint, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const model = { model: 'project.nwd', size: 4096 };
  const paint = (start, end, color) => request('POST', { color, nwdRanges: [{ ...model, start, end }] });
  assert.equal((await paint(10, 20, '#cc0033')).status, 200);
  assert.equal((await paint(13, 16, '#006633')).status, 200);
  assert.equal((await paint(14, 18, null)).status, 200);
  assert.equal((await paint(25, 24, '#cc0033')).status, 400);
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual((await (await request('GET')).json()).nwdColors, [
    { ...model, start: 10, end: 12, color: '#cc0033' },
    { ...model, start: 13, end: 13, color: '#006633' },
    { ...model, start: 19, end: 20, color: '#cc0033' }
  ]);
});

test('presentation steps preserve their order and remove references to deleted views', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-presentation-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const state = {
    codes: ['V3_NE_HI'], camera: { position: [3, 4, 5], target: [1, 0, 2], near: 0.005 },
    isolate: true, showShell: false, style: { statusMode: true, colors: [{ code: 'V3_NE_HI', color: '#6412df' }] }
  };
  const view1 = await (await request('/api/views', 'POST', { name: 'Клапан сбоку', state })).json();
  const view2 = await (await request('/api/views', 'POST', { name: 'Второй ракурс', state })).json();
  const created = await request('/api/presentations', 'POST', { name: 'Показ', viewIds: [view2.id, view1.id] });
  assert.equal(created.status, 201);
  const presentation = await created.json();
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual((await (await request('/api/presentations')).json()).presentations, [presentation]);
  assert.deepEqual((await (await request('/api/views')).json()).views[0].state.style, state.style);
  await request('/api/views/' + view2.id, 'DELETE');
  assert.deepEqual((await (await request('/api/presentations')).json()).presentations[0].viewIds, [view1.id]);
});

test('legacy rule sets keep their conditions and recalculate membership against the live registry', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-rule-sets-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const rules = [{ field: 'category', value: 'Клапаны' }, { field: 'module', value: '03' }];
  const preview = await request('/api/tag-query', 'POST', { rules });
  assert.equal(preview.status, 200);
  assert.deepEqual((await preview.json()).codes, []);
  const saved = await request('/api/tag-sets', 'POST', { name: 'Клапаны модуля 03', rules });
  assert.equal(saved.status, 400);
  const db = new DatabaseSync(dbPath);
  let id;
  try {
    id = db.prepare('INSERT INTO tag_sets(name,name_key,rules_json) VALUES(?,?,?) RETURNING id')
      .get('Клапаны модуля 03','клапаны модуля 03',JSON.stringify(rules)).id;
    db.prepare('UPDATE tags SET module = ? WHERE code = ?').run('Модуль 03', 'V3_NE_HI');
    db.prepare('UPDATE tags SET module = ? WHERE code = ?').run('03', 'EL201');
  } finally {
    db.close();
  }
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  const found = await request('/api/tag-sets/' + id);
  assert.equal(found.status, 200);
  assert.deepEqual(await found.json(), { id, name: 'Клапаны модуля 03', rules, codes: ['V3_NE_HI'] });
  assert.equal((await request('/api/tag-query', 'POST', { rules: [{ field: 'unknown', value: '03' }] })).status, 400);
  const updated = await request('/api/tag-sets/' + id, 'PUT', {
    name: 'Щиты модуля 03', rules: [{ field: 'category', value: 'Электрощиты' }, rules[1]]
  });
  assert.deepEqual((await updated.json()).codes, ['EL201']);
});

test('saved views retain a camera, a selection and visibility settings across a restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-saved-views-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal = await startPortal({ port: 0, dbPath });
  t.after(async () => {
    await portal.close();
    await rm(directory, { recursive: true, force: true });
  });
  const request = (path, method = 'GET', body) => fetch(portal.url + path, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const state = { codes: ['V3_NE_HI'], camera: { position: [3, 4, 5], target: [1, 0, 2], near: 0.005 },
    isolate: true, showShell: false };
  const saved = await request('/api/views', 'POST', { name: 'Клапан с востока', state });
  assert.equal(saved.status, 201);
  const view = await saved.json();
  await portal.close();
  portal = await startPortal({ port: 0, dbPath });
  const listing = await request('/api/views');
  assert.deepEqual((await listing.json()).views, [{ id: view.id, name: 'Клапан с востока', state }]);
  assert.equal((await request('/api/views', 'POST', {
    name: 'Недопустимый ракурс', state: { ...state, camera: { ...state.camera, position: [3, 4] } }
  })).status, 400);
  assert.equal((await request('/api/views/' + view.id, 'DELETE')).status, 200);
  assert.deepEqual((await (await request('/api/views')).json()).views, []);
});

test('the portal reads imported tags and live card attributes from SQL', async (t) => {
  const implementation = new URL('../server/server.mjs', import.meta.url);
  assert.ok(existsSync(implementation), 'The portal HTTP API has not been implemented yet.');
  const directory = await mkdtemp(join(tmpdir(), 'tectum-test-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal;
  t.after(async () => {
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath });
  const get = (path) => fetch(portal.url + path);

  const listing = await (await get('/api/tags')).json();
  assert.equal(listing.tags.length, 130);
  assert.equal(listing.tags.filter((tag) => tag.ifcClass === 'IfcValve').length, 8);
  assert.equal(new Set(listing.tags.map((tag) => tag.code)).size, 130);

  const card = await (await get('/api/tags/V3_NW_LO')).json();
  assert.equal(card.ifcName, 'V3_NW_LO valve');
  assert.deepEqual(card.geometryIds, ['2Demo00000000000000001']);
  assert.equal(card.storey, 'Plant level');
  assert.equal(card.discipline, 'Трубопроводы');
  assert.equal((await get('/api/tags/MISSING')).status, 404);
  assert.equal((await get('/data/tags.sqlite')).status, 404);

  const reverse = await (await get('/api/geometry/2Demo00000000000000001')).json();
  assert.equal(reverse.code, 'V3_NW_LO');

  const model = await get('/model.ifc');
  assert.ok((await model.text()).startsWith('ISO-10303-21;'));

  const db = new DatabaseSync(dbPath);
  try {
    db.prepare('UPDATE tags SET ifc_name = ? WHERE code = ?').run('Проверено в SQL', 'V3_NW_LO');
    db.prepare('DELETE FROM tag_geometry WHERE global_id = ?').run('2Demo00000000000000001');
  } finally {
    db.close();
  }
  const updated = await (await get('/api/tags/V3_NW_LO')).json();
  assert.equal(updated.ifcName, 'Проверено в SQL');
  assert.deepEqual(updated.geometryIds, []);
  assert.equal((await get('/api/geometry/2Demo00000000000000001')).status, 404);
});

test('custom sets survive migration and restart and keep only known unique tags', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-tag-sets-test-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal;
  t.after(async () => {
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const previousDb = new DatabaseSync(dbPath);
  try {
    previousDb.exec(await readFile(new URL('../core/catalog/schema.sql', import.meta.url), 'utf8'));
    const insert = previousDb.prepare("INSERT INTO tags VALUES (?, ?, 'IfcValve', 'Клапаны', '', '', '', '', '{}')");
    insert.run('V3_NW_LO', 'Пользовательская запись');
    insert.run('V3_NE_HI', 'V3_NE_HI unknown');
    previousDb.exec('PRAGMA user_version = 1');
  } finally {
    previousDb.close();
  }

  const list = '/api/tag-sets';
  const call = (path = list, method = 'GET', value) => fetch(portal.url + path, {
    method,
    ...(value && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
  });
  portal = await startPortal({ port: 0, dbPath });
  const initial = await call();
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), { sets: [] });
  assert.equal((await call(list,'POST',{name:'Чужой регистр',codes:['v3_nw_lo']})).status,400);
  const created = await call(list, 'POST', { name: ' Клапаны показа ', codes: ['V3_NW_LO', 'V3_NW_LO', 'V3_NE_HI'] });
  assert.equal(created.status, 201);
  const set = await created.json();
  assert.deepEqual(set, { id: set.id, name: 'Клапаны показа', codes: ['V3_NW_LO', 'V3_NE_HI'] });
  assert.equal((await call(list, 'POST', { name: 'КЛАПАНЫ ПОКАЗА', codes: ['V3_NE_HI'] })).status, 409);
  assert.equal((await call(list, 'POST', { name: 'Пустой', codes: [] })).status, 400);

  await portal.close();
  portal = undefined;
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual(await (await call()).json(), { sets: [set] });
  assert.equal((await (await call('/api/tags/V3_NW_LO')).json()).ifcName, 'Пользовательская запись');
  const path = list + '/' + set.id;
  assert.equal((await call(path, 'PUT', { name: 'Сбой', codes: ['UNKNOWN'] })).status, 400);
  assert.deepEqual(await (await call()).json(), { sets: [set] });
  const update = await call(path, 'PUT', { name: 'Обновлённый набор', codes: ['V3_NE_HI'] });
  assert.equal(update.status, 200);
  assert.deepEqual(await update.json(), { id: set.id, name: 'Обновлённый набор', codes: ['V3_NE_HI'] });
  assert.equal((await call(path, 'DELETE')).status, 200);
  assert.deepEqual(await (await call()).json(), { sets: [] });
});

test('an Excel registry updates cards, creates one set and keeps unmatched tags', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-excel-test-'));
  const dbPath = join(directory, 'tags.sqlite');
  let portal;
  t.after(async () => {
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath });
  const get = (path) => fetch(portal.url + path);
  const payload = {
    createSet: true, name: 'Реестр поездки',
    source: 'registry.xlsx',
    sheet: 'Реестр',
    headerRow: 2,
    tagColumn: 1,
    headers: ['Статус', 'Позиция', 'Зона', 'Вес', 'Отметка', 'Наименование', 'Служебное'],
    mapping: { 2: 'module', 5: 'displayName', 6: 'skip' },
    rows: [
      ['Отдельный', ' V3_NE_HI ', 'Участок В', 1, true, 'Другая запись', 'не импортировать'],
      ['Готов', 'V3_NE_HI', 'Участок А', 0, false, 'Клапан отсечной'],
      ['Готов', 'V3_NE_HI', 'Участок А', null, null, 'Клапан отсечной'],
      ['В работе', 'NEW-007', 'Участок Б', 10.25, true, 'Запасной насос'],
      ['Строка без тега', null]
    ]
  };
  const upload = (value) => fetch(portal.url + '/api/excel-import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value)
  });
  const response = await upload(payload);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.set.name, 'Реестр поездки');
  assert.deepEqual(result.set.codes, [' V3_NE_HI ', 'V3_NE_HI', 'NEW-007']);
  assert.deepEqual(result.stats, { total: 3, withGeometry: 1, withoutGeometry: 2, duplicates: 1, noTag: 1 });

  const tableList = await get('/api/excel-tables');
  assert.equal(tableList.status, 200);
  const { tables: [sheet] } = await tableList.json();
  assert.equal(sheet.source, 'registry.xlsx');
  assert.equal(sheet.sheet, 'Реестр');
  assert.equal(sheet.rowCount, 5);
  assert.equal(sheet.name, 'Реестр поездки');
  const tablePath = '/api/excel-tables/' + sheet.id;
  const page = await (await get(tablePath)).json();
  assert.deepEqual(page.table.columns.map(({ label, isTag }) => [label, isTag]), [
    ['Статус', false], ['Позиция', true], ['Зона', false], ['Вес', false],
    ['Отметка', false], ['Наименование', false]
  ]);
  assert.deepEqual(page.rows.map(({ rowNumber, code, withGeometry }) => [rowNumber, code, withGeometry]), [
    [3, ' V3_NE_HI ', false], [4, 'V3_NE_HI', true], [5, 'V3_NE_HI', true], [6, 'NEW-007', false], [7, null, false]
  ]);
  assert.deepEqual(page.rows[0].values, ['Отдельный', ' V3_NE_HI ', 'Участок В', 1, true, 'Другая запись']);
  assert.deepEqual(page.rows[4].values, ['Строка без тега', null, null, null, null, null]);
  const filtered = await (await get(tablePath + '?q=new-007')).json();
  assert.equal(filtered.total, 1);
  assert.equal(filtered.rows[0].rowNumber, 6);

  const separate = await (await get('/api/tags/%20V3_NE_HI%20')).json();
  assert.equal(separate.displayName, 'Другая запись');
  assert.deepEqual(separate.geometryIds, []);
  const matched = await (await get('/api/tags/V3_NE_HI')).json();
  assert.equal(matched.ifcClass, 'IfcValve');
  assert.equal(matched.ifcName, 'V3_NE_HI valve');
  assert.equal(matched.displayName, 'Клапан отсечной');
  assert.equal(matched.module, 'Участок А');
  assert.equal(matched.geometryIds.length, 1);
  assert.equal(matched.attributes.ScanType, 'valve');
  assert.deepEqual(matched.excelAttributes, [
    { label: 'Статус', value: 'Готов' },
    { label: 'Вес', value: 0 },
    { label: 'Отметка', value: false }
  ]);
  const added = await (await get('/api/tags/NEW-007')).json();
  assert.equal(added.displayName, 'Запасной насос');
  assert.deepEqual(added.geometryIds, []);

  const duplicateName = await upload({ ...payload, rows: [['Подменено', 'NEW-007'], ['Новый тег', 'OTHER-TAG']] });
  assert.equal(duplicateName.status, 409);
  assert.equal((await get('/api/tags/OTHER-TAG')).status, 404);
  assert.equal((await (await get('/api/tags/NEW-007')).json()).excelAttributes[0].value, 'В работе');

  const conflict = await upload({ ...payload, name: 'Новый набор', rows: [['Готов', 'V3_NE_HI'], ['В работе', 'V3_NE_HI']] });
  assert.equal(conflict.status, 400);
  assert.match((await conflict.json()).error, /V3_NE_HI/);
  assert.equal((await (await get('/api/tag-sets')).json()).sets.length, 1);

  await portal.close();
  portal = undefined;
  portal = await startPortal({ port: 0, dbPath });
  assert.deepEqual((await (await get(tablePath)).json()).rows, page.rows);
  assert.equal((await (await get('/api/tags/NEW-007')).json()).module, 'Участок Б');
  assert.deepEqual((await (await get('/api/tag-sets')).json()).sets[0].codes, [' V3_NE_HI ', 'V3_NE_HI', 'NEW-007']);

  const automatic = await upload({
    name: 'Автоматические поля', source: 'registry.xlsx', sheet: 'Реестр',
    headerRow: 1, tagColumn: 0, headers: ['Тег', 'Оператор'],
    rows: [['NEW-007', 'Дежурный']]
  });
  assert.equal(automatic.status, 201);
  const merged = await (await get('/api/tags/NEW-007')).json();
  assert.equal(merged.module, 'Участок Б');
  assert.deepEqual(merged.excelAttributes.at(-1), { label: 'Оператор', value: 'Дежурный' });

  const longSheet = await (await upload({
    name: 'Длинный лист', source: 'registry.xlsx', sheet: 'Реестр',
    headerRow: 1, tagColumn: 0, headers: ['Тег'],
    rows: [...Array.from({ length: 77 }, (_, i) => ['ROW-' + i]), ['V3_NE_HI']]
  })).json();
  const located = await (await get('/api/excel-tables/' + longSheet.tableId + '?locate=v3_ne_hi')).json();
  assert.equal(located.offset, 75);
  assert.equal(located.locatedRow, 79);
  assert.equal(located.rows.at(-1).code, 'V3_NE_HI');
  const excluded = await (await get('/api/excel-tables/' + longSheet.tableId + '?q=ROW&locate=V3_NE_HI')).json();
  assert.equal(excluded.locatedRow, null);
});

test('canonical English NWD SQLite keys work alongside legacy Russian keys and API errors return structured code + English error', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tectum-nwd-keys-errors-'));
  const dbPath = join(dir, 'tags.sqlite');
  let portal;
  let db;
  t.after(async () => {
    await portal?.close();
    db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  portal = await startPortal({ port: 0, dbPath });
  db = new DatabaseSync(dbPath);
  db.exec(`INSERT INTO tags (code, ifc_name, ifc_class, category, storey, module, pbs, discipline, attributes_json)
    VALUES ('TAG-EN', 'PUMP-101', 'IfcPump', 'Exact', '', '', '', '', '{"nwd_branch":"EN-Branch.nwd","nwd_object_name":"PUMP-101","nwd_branch_count":4}'),
           ('TAG-RU', 'PUMP-202', 'IfcPump', 'Точное', '', '', '', '', '{"Ветка NWD":"RU-Branch.nwd","Имя объекта в NWD":"PUMP-202","Объектов в ветке":2}')`);

  const tagsResp = await fetch(portal.url + '/api/tags');
  assert.equal(tagsResp.status, 200);
  const { tags } = await tagsResp.json();
  const en = tags.find(x => x.code === 'TAG-EN');
  const ru = tags.find(x => x.code === 'TAG-RU');
  assert.deepEqual({ branch: en.nwdBranch, name: en.nwdName, expected: en.nwdExpected }, { branch: 'EN-Branch.nwd', name: 'PUMP-101', expected: 4 });
  assert.deepEqual({ branch: ru.nwdBranch, name: ru.nwdName, expected: ru.nwdExpected }, { branch: 'RU-Branch.nwd', name: 'PUMP-202', expected: 2 });

  const notFound = await fetch(portal.url + '/api/unknown-route');
  assert.equal(notFound.status, 404);
  assert.deepEqual(await notFound.json(), { code: 'NOT_FOUND', error: 'Not found.' });

  const badJson = await fetch(portal.url + '/api/tag-sets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad'
  });
  assert.equal(badJson.status, 400);
  const badBody = await badJson.json();
  assert.equal(badBody.code, 'BAD_REQUEST');
  assert.match(badBody.error, /Invalid JSON/);

  const wrongMedia = await fetch(portal.url + '/api/tag-sets', { method: 'POST', body: '{}' });
  assert.equal(wrongMedia.status, 415);
  assert.equal((await wrongMedia.json()).code, 'UNSUPPORTED_MEDIA_TYPE');
});

test('SQLite returns exact tag codes and the local generator interprets equipment requests', { timeout: 150000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ifc-search-test-'));
  let portal;
  t.after(async () => {
    await portal?.close();
    await rm(directory, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  const request = (path, body) => fetch(portal.url + path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  } : undefined);
  const prepared = await request('/api/excel-import', {
    name: 'Поисковая проверка', source: 'test.xlsx', sheet: 'Теги', headerRow: 1, tagColumn: 0,
    headers: ['Тег', 'Класс оборудования', 'Модуль участка', 'Статус', 'Рабочее примечание'],
    mapping: { 1: 'category', 2: 'module' },
    rows: [
      ['P-031', 'Насосы', 'Модуль 03', 'Готов', 'Узел оборотной воды'],
      ['P-031-MAIN', 'Насосы', 'M-103', 'Готов', 'Резервный привод'],
      ['V3_NE_HI', 'Клапаны', 'Модуль 01', 'Готов к эксплуатации'],
      ['V3_NE_LO', 'Клапаны', 'Модуль 01', 'Не готов']
    ]
  });
  assert.equal(prepared.status, 201);
  for (const [q, codes] of [
    ['p-031', ['P-031']],
    ['оборотной воды', ['P-031']],
    ['возврат воды', []]
  ]) {
    const response = await request('/api/search?q=' + encodeURIComponent(q));
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).codes, codes, q);
  }
  const cases = [
    ['покажи все насосы в модуле 03', ['P-031'], 0],
    ['клапаны со статусом готов', ['V3_NE_HI'], 1],
    ['клапаны со статусом не готов', ['V3_NE_LO'], 1],
    ['щиты питания', ['EL201', 'EL202'], 2],
    ['электрические щиты', ['EL201', 'EL202'], 2],
    ['шкафы с автоматами для распределения электроэнергии', ['EL201', 'EL202'], 2],
    ['оборудование для перекачки жидкости в модуле 03', ['P-031'], 0],
    ['покажи насосы в модуле 77', [], 0]
  ];
  // The model-only part of this extended-test suite is optional. Fast rule queries run
  // even without the package; queries that need @huggingface/transformers are skipped
  // instead of turning its 503 into a failed test.
  let optionalTransformers = true;
  try { import.meta.resolve('@huggingface/transformers'); } catch { optionalTransformers = false; }
  const skippedModelQueries = [];
  for (const [query, codes, withGeometry] of cases) {
    if (!optionalTransformers && tryFastInterpret(query) === null) {
      skippedModelQueries.push(query);
      continue;
    }
    const response = await request('/api/ai-search', { query });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.model, 'Qwen3-0.6B');
    assert.deepEqual(result.codes, codes, JSON.stringify({ query, result }));
    assert.equal(result.withGeometry, withGeometry, query);
  }
  if (!optionalTransformers) {
    t.diagnostic('Skipped model-only queries: ' + skippedModelQueries.join(' | '));
    t.skip('Optional @huggingface/transformers not staged');
  }
});
test('pinned /r snapshot viewer route serves only report assets with Portable CSP', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'portal-snapshot-route-'));
  const dbPath = join(directory, 'tags.sqlite');
  const snapshotDir = join(directory, 'snapshots', 'demo-snapshot', '1');
  await mkdir(snapshotDir, { recursive: true });
  const viewer = '<!doctype html><html><head><title>Pinned snapshot</title></head><body><p>viewer</p></body></html>';
  const allowedOrigin = 'https://dashboard.example';
  await mkdir(join(snapshotDir, 'models'), { recursive: true });
  await writeFile(join(snapshotDir, 'viewer.html'), viewer);
  await writeFile(join(snapshotDir, 'viewer-data.json'), '{"language":"en"}');
  await writeFile(join(snapshotDir, 'models', 'plant room.ifc'), 'IFC');
  await writeFile(join(snapshotDir, 'snapshot.json'), '{"schema":1}');
  await writeFile(join(snapshotDir, 'project.sqlite'), 'not publicly routed');
  await grantLocalSnapshot(directory, 'demo-snapshot');
  const portal = await startPortal({ port: 0, dbPath, snapshotParentOrigins: allowedOrigin });
  t.after(async () => { await portal.close(); await rm(directory, { recursive: true, force: true }); });
  const response = await fetch(portal.url + '/r/demo-snapshot/1/viewer.html');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/html/);
  assert.match(response.headers.get('content-security-policy') || '', /script-src[^;]*'unsafe-inline'/);
  assert.match(response.headers.get('content-security-policy') || '', new RegExp("frame-ancestors 'self' " + allowedOrigin.replaceAll('.', '\\.')));
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  const viewerBody = await response.text();
  assert.match(viewerBody, /window\.__TECTUM_VIEWER_PARENT_ORIGINS__ = \["https:\/\/dashboard\.example"\]/);
  assert.match(viewerBody, /<p>viewer<\/p>/);
  const manifest = await fetch(portal.url + '/r/demo-snapshot/1/snapshot.json');
  assert.equal(manifest.status, 200);
  assert.deepEqual(await manifest.json(), { schema: 1 });
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/viewer-data.json')).status, 200);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/models/plant%20room.ifc')).status, 200);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/models/..%2Fproject.sqlite')).status, 404);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/project.sqlite')).status, 404);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/other.html')).status, 404);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/viewer.html', { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(portal.url + '/r/demo-snapshot/1/viewer.html', { method: 'POST' })).status, 405);
  assert.equal((await fetch(portal.url + '/r/BAD_ID/1/viewer.html')).status, 404);
  const invalidDir = await mkdtemp(join(tmpdir(), 'portal-snapshot-origins-invalid-'));
  t.after(() => rm(invalidDir, { recursive: true, force: true }));
  await assert.rejects(startPortal({ port: 0, dbPath: join(invalidDir, 'tags.sqlite'), snapshotParentOrigins: '*' }), /exact http\(s\) origins/);
});

test('oversized project requests return 413 and normal project creation still works', async t=>{
  const directory=await mkdtemp(join(tmpdir(),'request-size-'));
  const portal=await startPortal({port:0,dbPath:join(directory,'tags.sqlite')});
  t.after(async()=>{
    await portal.close();
    await rm(directory,{recursive:true,force:true});
  });
  const post=opts=>fetch(portal.url+'/api/projects',{
    method:'POST',headers:{'Content-Type':'application/json'},...opts,
  });
  const payload=JSON.stringify({name:'Synthetic',description:'a'.repeat(4100)});
  const stream=new ReadableStream({
    start(controller){
      const bytes=new TextEncoder().encode(payload);
      controller.enqueue(bytes.subarray(0,2000));
      controller.enqueue(bytes.subarray(2000));
      controller.close();
    }
  });
  for(const opts of [{body:payload},{body:stream,duplex:'half'}]){
    const rejected=await post(opts);
    assert.equal(rejected.status,413);
    assert.equal(rejected.headers.get('connection'),'close');
    assert.match((await rejected.json()).error,/size limit/);
  }
  const projects=await (await fetch(portal.url+'/api/projects')).json();
  assert.ok(!projects.projects.some(project=>project.name==='Synthetic'));
  const accepted=await post({body:JSON.stringify({name:'Synthetic'})});
  assert.equal(accepted.status,201);
});

test('indexed XLSX documents download with the spreadsheet type and original bytes', async t=>{
  const directory=await mkdtemp(join(tmpdir(),'xlsx-download-'));
  const portal=await startPortal({port:0,dbPath:join(directory,'tags.sqlite')});
  t.after(async()=>{
    await portal.close();
    await rm(directory,{recursive:true,force:true});
  });
  const workbook=Buffer.from(await buildWorkbookBytes([{sheetName:'Register',rawRows:true,rows:[['Tag'],['PUMP-01']]}]));
  const response=await fetch(portal.url+'/api/documents',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'Register.XLSX',content:workbook.toString('base64'),locations:[]}),
  });
  assert.equal(response.status,201);
  const {id}=await response.json();
  const download=await fetch(portal.url+`/api/documents/${id}/file`);
  assert.equal(download.status,200);
  assert.equal(download.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),workbook);
});
