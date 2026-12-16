import assert from 'node:assert/strict';
import test from 'node:test';
import initSqlJs from 'sql.js';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { loadDemoSeedData } from '../core/catalog/seed-demo.mjs';
import { nwdCheckedRanges } from '../src/nwd-checked-ranges.js';
import { createCatalog } from '../core/catalog/catalog-core.mjs';

const SQL = await initSqlJs();
const demoSeed = loadDemoSeedData();

const adapters = [
  { name: 'node:sqlite', open: () => openNodeDatabase(':memory:') },
  { name: 'sql.js (WASM)', open: () => openSqlJsDatabase(SQL) }
];

for (const adapter of adapters) {
  test(`registry workbook links its companion sheets and restores links from v17 on ${adapter.name}`, () => {
    const db = adapter.open();
    const cat = createCatalog(db, { seedData: demoSeed });
    try {
      const { code } = cat.tags()[0];
      const file = 'planning.xlsx';
      const workbookId = cat.excelTables.addWorkbook(file, Uint8Array.of(1)).id;
      const main = { source: file, workbookId, name: 'Pilot', sheet: 'Owners', tagColumn: 0, headerRow: 1,
        headers: ['Тег','Подрядчик'], rows: [[code,'Север']] };
      const extra = { sheet: 'Монтаж', headerRow: 1, headers: ['Тег','Позиция'], rows: [[code,'M-011'],['UNKNOWN-01','M-012']] };
      const { tableId: primary, set } = cat.importExcel({ ...main, createSet:true });
      const secondary = cat.excelTables.save({ ...main, ...extra, tagColumn: null });
      db.prepare('UPDATE excel_tables SET imported_at=? WHERE id IN (?,?)').run('2026-12-11T12:00:00Z', primary, secondary);
      const sameNameElsewhere = cat.excelTables.save({ ...main, ...extra, tagColumn: null });
      db.prepare('UPDATE excel_tables SET imported_at=? WHERE id=?').run('2026-12-11T12:05:00Z', sameNameElsewhere);
      const tagBefore = cat.tag(code);
      cat.tagSets.remove(set.id);
      db.exec('PRAGMA user_version = 17');
      const migrated = createCatalog(db);
      const sheet = migrated.excelTables.page(secondary, { offset: 0, query: '', code: '' });
      assert.equal(sheet.table.columns[0].isTag, true);
      assert.deepEqual(sheet.rows.map(row => row.code), [code, null]);
      assert.deepEqual(sheet.rows.map(row => row.values), extra.rows);
      assert.deepEqual(migrated.excelTables.codes(sameNameElsewhere), []);
      assert.deepEqual(migrated.tag(code), tagBefore);
      migrated.importExcel({ ...main, name: 'New pilot', otherSheets: [extra] });
      const newSheet = migrated.excelTables.list().find(table => table.sheet === extra.sheet && table.name === 'New pilot');
      assert.deepEqual(migrated.excelTables.codes(newSheet.id), [code]);
    } finally { cat.close(); }
  });

  test(`importing a dataset source keeps repeated keys and leaves the tag registry untouched on ${adapter.name}`, () => {
    const cat = createCatalog(adapter.open(), { seedData: demoSeed });
    try {
      const existing = cat.tags()[0];
      const tag = cat.tag(existing.code);
      const originalSetCount = cat.tagSets.list().length;
      const rows = [[existing.code, 'Север'], [existing.code, 'Юг'], ['QA-UNKNOWN', 'Юг']];
      const draft = { kind: 'table-source', source: 'contracts.xlsx', sheet: 'Contracts', name: 'Contracts',
        headerRow: 1, tagColumn: 0, headers: ['Tag','Contractor'], rows,
        otherSheets: [
          { sheet: 'Items', headerRow: 1, headers: ['Work','Tag'], rows: [['Install', existing.code], ['Store','QA-UNKNOWN']] },
          { sheet: 'Notes', headerRow: 1, headers: ['Note'], rows: [[existing.code]] },
          { sheet: 'Alternatives', headerRow: 1, headers: ['Тег','Позиция'], rows: [[existing.code,existing.code]] }
        ] };
      const imported = cat.importExcel(draft);
      const stored = cat.excelTables.page(imported.tableId, { offset: 0, query: '', code: '' });
      assert.equal(imported.kind, 'table-source');
      assert.deepEqual(stored.rows.map(row => [row.code, row.values]), [
        [existing.code, rows[0]], [existing.code, rows[1]], [null, rows[2]]
      ]);
      assert.deepEqual(cat.tag(existing.code), tag);
      assert.equal(cat.tag('QA-UNKNOWN'), null);
      assert.equal(cat.tagSets.list().length, originalSetCount);
      const sourceSheet = name => cat.excelTables.list().find(table => table.sheet === name).id;
      assert.deepEqual(cat.excelTables.codes(sourceSheet('Items')), [existing.code]);
      assert.deepEqual(cat.excelTables.codes(sourceSheet('Notes')), []);
      assert.deepEqual(cat.excelTables.codes(sourceSheet('Alternatives')), []);
      const noTag = cat.importExcel({ ...draft, tagColumn: null, headers: ['Code','Contractor'] });
      assert.deepEqual(cat.excelTables.codes(noTag.tableId), []);
    } finally { cat.close(); }
  });

  test(`provenance preserves conflicting rows, mapped fields and original cells on ${adapter.name}`, () => {
    const cat = createCatalog(adapter.open());
    try {
      const supply = { source: 'supply.xlsx', sheet: 'R', name: 'Supply register', tagColumn: 1, headerRow: 3,
        headers: ['skip','Tag','Status','Contractor','Area','Weight','Flag'], mapping: { 0: 'skip', 4: 'module' },
        allowPartial: true, rows: [
          ['x','P-01','Ready','Plant','North',0,false],
          ['y','P-01','Ordered','Plant','South',0,true]
        ] };
      const a = cat.importExcel(supply);
      const site = { ...supply, source: 'site.xlsx', name: 'Site register', rows: [['','P-01','Blocked',null,null,0,false]] };
      const b = cat.importExcel(site);
      const origins = cat.valueOrigins?.('P-01');
      assert.ok(origins?.fields.length);
      const status = origins.fields.find(f => f.label === 'Status');
      assert.equal(status.current, null);
      assert.equal(status.origin, 'conflict');
      assert.deepEqual(status.cells.map(c => [c.file,c.row,c.column,c.value,c.module,c.applied]), [
        ['site.xlsx',4,'C','Blocked','',false],['supply.xlsx',4,'C','Ready','North',false],
        ['supply.xlsx',5,'C','Ordered','South',false]
      ]);
      const owner = origins.fields.find(f => f.label === 'Contractor');
      assert.equal(owner.cells.find(c => c.applied).tableId, a.tableId);
      assert.equal(origins.fields.find(f => f.key === 'module').origin, 'conflict');
      assert.equal(origins.fields.find(f => f.label === 'Weight').cells[0].value, 0);
      assert.equal(origins.fields.find(f => f.label === 'Flag').cells[0].value, false);
      const again = cat.importExcel(site);
      assert.equal(again.tableId, b.tableId);
      assert.equal(again.set, null);
      assert.equal(b.set, null);
      assert.deepEqual(cat.valueOrigins('P-01'), origins);
      cat.importExcel({ ...supply, name: 'Another selection' });
      assert.equal(cat.valueOrigins('P-01').fields.find(f => f.label === 'Status').cells.length, 3);
      cat.updateTag('P-01', { status: 'Готов' });
      assert.equal(cat.valueOrigins('P-01').fields.find(f => f.label === 'Status').origin, 'manual');
      cat.updateTag('P-01', { status: 'Reviewed' });
      const manualStatus = cat.valueOrigins('P-01').fields.find(f => f.label === 'Status');
      assert.equal(manualStatus.origin, 'manual');
      assert.equal(manualStatus.current, 'Reviewed');
      cat.updateTag('P-01', { module: 'Workshop' });
      const edited = cat.valueOrigins('P-01').fields.find(f => f.key === 'module');
      assert.equal(edited.current, 'Workshop');
      assert.equal(edited.origin, 'manual');
      assert.ok(edited.cells.every(c => !c.applied));
      cat.db.prepare("UPDATE tags SET excel_source='legacy.xlsx', excel_attributes_json=? WHERE code=?")
        .run(JSON.stringify([{label:'Legacy',value:15}]),'P-01');
      const legacy = cat.valueOrigins('P-01').fields.find(f => f.label === 'Legacy');
      assert.equal(legacy.origin, 'unknown');
      assert.deepEqual(legacy.cells, []);
    } finally { cat.close(); }
  });
  test(`catalog-core full suite on ${adapter.name}`, async () => {
    const db = adapter.open();
    const cat = createCatalog(db, { seedData: demoSeed });
    try {
      const tags = cat.tags();
      assert.ok(tags.length > 50, 'should seed demo tags');
      const first = tags.find((t) => t.geometryIds.length > 0);
      assert.ok(first, 'should have geometry-linked tag');

      // Single tag & geometry reverse lookup
      const detail = cat.tag(first.code);
      assert.equal(detail.code, first.code);
      assert.equal(cat.geometry(first.geometryIds[0]).code, first.code);

      // Update tag + history + local links
      const updated = cat.updateTag(first.code, {
        displayName: 'Насос главный',
        status: 'Готов',
        links: [
          { label: 'Паспорт', url: '/docs/p.pdf' },
          { label: 'Инструкция', url: '/docs/instruction.pdf' }
        ]
      });
      assert.equal(updated.displayName, 'Насос главный');
      assert.equal(updated.status, 'Готов');
      assert.equal(updated.links.length, 2);
      assert.ok(updated.history.some((h) => h.field === 'displayName' && h.newValue === 'Насос главный'));

      // Batch update
      const batch = cat.batchUpdateTags([first.code, tags[1].code], { module: 'Модуль 05' });
      assert.equal(batch.updated, 2);
      assert.equal(cat.tag(first.code).module, 'Модуль 05');

      // Search & rules
      const searchRes = cat.search.exact('насос');
      assert.ok(searchRes.includes(first.code));
      const ruleRes = cat.search.rules([{ field: 'module', operator: 'equals', value: 'Модуль 05' }]);
      assert.equal(ruleRes.codes.length, 2);

      // Tag sets (static & dynamic)
      const staticSet = cat.tagSets.save({ name: 'Ручной набор', codes: [first.code] });
      assert.deepEqual(staticSet.codes, [first.code]);
      const dynSet = cat.tagSets.save({
        name: 'Динамический',
        rules: [{ field: 'module', operator: 'equals', value: 'Модуль 05' }]
      });
      assert.equal(dynSet.codes.length, 2);

      // Excel import + tables
      const imported = cat.importExcel({
        source: 'test.xlsx',
        sheet: 'Лист1',
        headerRow: 1,
        tagColumn: 0,
        name: 'Импорт 1',
        headers: ['Тег', 'Наименование', 'Статус'],
        mapping: { '1': 'displayName', '2': 'extra' },
        rows: [
          [first.code, 'Клапан обновлённый', 'Смонтирован'],
          ['NEW-TAG-01', 'Новый насос', 'В работе']
        ]
      });
      assert.equal(imported.stats.total, 2);
      assert.equal(imported.stats.withGeometry, 1);
      assert.equal(imported.stats.withoutGeometry, 1);
      const tablePage = cat.excelTables.page(imported.tableId, { offset: 0, query: '' });
      assert.equal(tablePage.total, 2);

      // Saved views, model colors, presentations
      const view = cat.savedViews.save({
        name: 'Вид 1',
        state: {
          camera: { position: [1, 2, 3], target: [0, 0, 0], near: 0.1 },
          codes: [first.code],
          isolate: true,
          showShell: true,
          section: { x: 100, y: 100, z: 100 }
        }
      });
      assert.equal(view.name, 'Вид 1');
      cat.modelColors.paint({ codes: [first.code], color: '#ff0000' });
      assert.equal(cat.modelColors.list().length, 1);
      const pres = cat.presentations.save({ name: 'Сценарий 1', viewIds: [view.id] });
      assert.equal(pres.viewIds.length, 1);

      // Link rules, import profiles, project settings, geometry linking, quality report
      const lr = cat.linkRules.save({
        name: 'По имени',
        ifcKey: 'Name',
        registryKey: 'code',
        options: { homoglyphs: true, ignoreCase: true }
      });
      assert.equal(lr.ifcKey, 'Name');
      assert.equal(cat.linkRules.list().length, 1);

      const prof = cat.importProfiles.save({
        name: 'Реестр SQL',
        sourceFile: 'tags.xlsx',
        sheetName: 'Лист1',
        headerRow: 1,
        tagColumn: 0,
        mapping: { 'Статус': 'attribute' }
      });
      assert.equal(prof.name, 'Реестр SQL');

      cat.settings.set('cardTemplate', { groups: ['Паспорт', 'Процесс'] });
      assert.deepEqual(cat.settings.get('cardTemplate'), { groups: ['Паспорт', 'Процесс'] });

      const guid = '1234567890123456789012';
      const applied = cat.applyGeometryLinks([{ code: 'NEW-TAG-01', globalIds: [guid] }]);
      assert.equal(applied.linked, 1);
      assert.equal(cat.geometry(guid).code, 'NEW-TAG-01');
      cat.unlinkGeometry(guid);
      assert.equal(cat.geometry(guid), undefined);

      const qr = cat.qualityReport();
      assert.ok(qr.total > 50);
      assert.ok(qr.coveragePct > 0);

      // XLSX exports
      const tagsXlsx = await cat.exportTagsWorkbook([first.code]);
      assert.equal(tagsXlsx[0], 0x50); // 'P'
      assert.equal(tagsXlsx[1], 0x4b); // 'K'
      const auditXlsx = await cat.exportAuditWorkbook([{ code: first.code, status: 'OK', before: [], after: [] }]);
      assert.equal(auditXlsx[0], 0x50);

      // SQLite binary roundtrip on sql.js
      if (adapter.name.startsWith('sql.js')) {
        const bytes = cat.exportBytes();
        assert.ok(bytes instanceof Uint8Array && bytes.length > 4096);
        const reopened = createCatalog(openSqlJsDatabase(SQL, bytes));
        assert.equal(reopened.tag(first.code).module, 'Модуль 05');
        assert.equal(reopened.linkRules.list().length, 1);
        assert.equal(reopened.importProfiles.list().length, 1);
        reopened.close();
      }
    } finally {
      cat.close();
    }
  });
}

for (const adapter of adapters) {
  test('static selections preserve geometry, exact table codes and rollback on ' + adapter.name, t => {
    const db = adapter.open(), catalog = createCatalog(db);
    t.after(() => catalog.close());
    const source = { kind:'table-source', name:'Фрагмент', source:'PostgreSQL / site',
      sheet:'plant', headerRow:1, tagColumn:0, headers:['Тег','Статус'],
      rows:[['PV-01','OK'],['pv-01','OK'],['PV-01','OK'],['PV-02','OFF'],[null,'OK']] };
    const {tableId} = catalog.importExcel(source);
    assert.deepEqual(catalog.tagSets.list(), []);
    const options = {query:'pv', filters:[{column:1,values:['OK']}]};
    const selection = save => catalog.excelTables.selection(tableId, options, save);
    assert.deepEqual(selection(), {codes:['PV-01','pv-01'],skipped:0,unlinked:2});
    const saved = catalog.tagSets.save({name:'Объект', geometryIds:['entity-1','entity-1']});
    assert.deepEqual(catalog.tagSets.get(saved.id).geometryIds,['entity-1']);
    assert.throws(() => selection(({codes})=> catalog.tagSets.save({name:'Объект',codes})), /уже существует/);
    assert.deepEqual(catalog.tags(), []);
    const result = selection(({codes})=>catalog.tagSets.save({name:'База',codes}));
    assert.deepEqual(catalog.tagSets.get(result.id).codes,['PV-01','pv-01']);
    assert.equal(catalog.tags().length,2);
    assert.equal(selection().unlinked,0);
    const registry = {...source,kind:undefined,source:'tags.xlsx',rows:[['X-001','OK']]};
    const first = catalog.importExcel(registry);
    assert.equal(first.set,null);
    const again = catalog.importExcel({...registry,createSet:true});
    assert.equal(again.tableId,first.tableId);
    assert.deepEqual(again.set.codes,['X-001']);
    catalog.tagSets.remove(again.set.id);
    assert.equal(catalog.importExcel(registry).tableId,first.tableId);
  });
}

for (const adapter of adapters) {
  test('append preserves previous tags, geometry, exclusions and dynamic rules on ' + adapter.name, t => {
    const db = adapter.open(), c = createCatalog(db);
    t.after(() => c.close());
    c.importExcel({source:'base.csv', name:'Base', sheet:'CSV', headerRow:1, headers:['Тег'],
      rows:[['PV-01'],['pv-01'],['PV-1']], tagColumn:0});
    const node = (id,end,excluded=false) => ({id,end,excluded,name:'N'+id,model:'Plant',size:500,revision:'a'});
    const start = c.tagSets.save({name:'Обход',codes:['PV-01'],geometryIds:['g1'],nwdNodes:[node(1,10),node(4,6,true)]});
    const appendTo = start.id;
    const second = {appendTo,codes:['pv-01','PV-01','PV-1'],geometryIds:['g1','g2'],nwdNodes:[node(4,6),node(5,5,true)]};
    const updated = c.tagSets.save(second);
    assert.deepEqual(updated.codes,['PV-01','pv-01','PV-1']);
    assert.deepEqual(updated.geometryIds,['g1','g2']);
    assert.deepEqual(nwdCheckedRanges(updated.nwdNodes).map(n=>[n.start,n.end]),[[1,4],[6,10]]);
    assert.deepEqual(c.tagSets.save(second),updated);
    assert.throws(()=>c.tagSets.save({appendTo,nwdNodes:[{...node(2,2),revision:'b'}]}),/версиям/);
    assert.throws(()=>c.tagSets.save({appendTo,codes:['UNKNOWN']}),/отсутствует/);
    assert.deepEqual(c.tagSets.get(appendTo),updated);
    const siblings = c.tagSets.save({appendTo,nwdNodes:[node(11,14),node(15,15)]});
    assert.deepEqual(siblings.nwdNodes.map(n=>n.id),[1,5,11,15]);
    const rules = [{field:'category',value:'Нет'}];
    const live = c.tagSets.save({name:'По условиям',rules});
    const extra = c.tagSets.save({...second,appendTo:live.id});
    assert.deepEqual(extra.rules,live.rules);
    assert.deepEqual(c.tagSets.save({name:'По условиям',rules}, live.id),extra);
    c.tagSets.remove(appendTo);
    assert.throws(()=>c.tagSets.save(second),/не найден/);
    assert.equal(c.tagSets.list().length,1);
  });
}

for (const adapter of adapters) test('NWD batch checks every decision and rolls back on ' + adapter.name, () => {
  const db = adapter.open();
  const cat = createCatalog(db);
  try {
    const matches = cat.nwdTagMatches;
    const items = ['PV-01','PV-02','PV-03'].map((code,i) => ({
      code, candidate:{model:'plant.nwd',size:100,revision:'a'.repeat(64),id:1+i*10,
        geometry:1,name:code,path:'Plant › '+code}
    }));
    cat.importExcel({source:'test.xlsx',sheet:'Лист1',headerRow:1,tagColumn:0,name:'Импорт',
      headers:['Тег','Наименование'],mapping:{'1':'displayName'},rows:items.map(({code})=>[code,'Клапан'])});
    const proposals=items.map(({code,candidate})=>({code,candidates:[candidate],count:1,selected:null}));
    const [a,b,c]=items;
    Object.assign(a.candidate,{parts:[11],assembly:'equipment',total:2,end:12});
    assert.throws(()=>matches.propose([{...proposals[0],selected:0}]));
    matches.propose(proposals);
    assert.throws(()=>matches.confirmMany([]));
    assert.throws(()=>matches.confirmMany([a,a]));
    assert.throws(()=>matches.confirmMany([a,b]),/геометрия/);
    assert.throws(()=>matches.confirmMany([a,{...c,candidate:{...c.candidate,id:30}}]),/изменено/);
    assert.ok(matches.list().every(row=>row.selected===null && !row.history.length));
    const result=matches.confirmMany([a,c]);
    assert.deepEqual(result.map(row=>row.selected),[0,null,0]);
    assert.deepEqual(result.map(row=>row.history.length),[1,0,1]);
    assert.throws(()=>matches.confirmMany([b]),/геометрия/);
    assert.throws(()=>matches.confirmMany([a,c]),/изменено/);
    matches.confirm({...a,action:'revoke',reason:'Нужна проверка'});
    matches.confirm({...a,action:'reject',reason:'Другая сборка'});
    assert.throws(()=>matches.confirmMany([b,a]),/отклонён/);
    assert.deepEqual(matches.list().map(row=>row.selected),[null,null,0]);
  } finally { cat.close(); }
});
