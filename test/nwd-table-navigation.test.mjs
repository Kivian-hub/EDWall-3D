import assert from 'node:assert/strict';
import test from 'node:test';
import * as sheets from '../core/excel/excel-nwd-workbook.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';

const object = ['mem/plant.nwd', 23, 'V1', 'Valve', 'Plant › V1', 'guid-1', null];
const property = ['mem/plant.nwd', 23, 'V1', 'PDMS', 'Mass', 0, null];
const live = { id: 23, name: 'V1', cls: 'Valve', path: 'Plant › V1', nativeGuid: 'guid-1',
  parent: '', groups: [{ name: 'PDMS', properties: [{ name: 'Mass', value: 0 }] }] };

test('rows verify the live object path or exact property before opening a node', () => {
  assert.equal(sheets.matchesExportedNode?.('objects', object, live), true);
  assert.equal(sheets.matchesExportedNode('objects', object, { ...live, path: 'Elsewhere › V1' }), false);
  assert.equal(sheets.matchesExportedNode('objects', object, { ...live, nativeGuid: 'another-guid' }), false);
  assert.equal(sheets.matchesExportedNode('properties', property, live), true);
  assert.equal(sheets.matchesExportedNode('properties', [...property.slice(0, 5), 'wrong value', ''], live), false);
});

test('visible model name matches an old exported path and duplicate file names stay ambiguous', () => {
  const layer = { name: 'plant.nwd', filename: 'stored-id.nwd', url: '/file/1' };
  assert.deepEqual(sheets.modelsForNwdRow?.('mem/plant.nwd', [layer]), [layer]);
  const other = { ...layer, url: '/file/2' };
  assert.equal(sheets.modelsForNwdRow('mem/plant.nwd', [layer, other]).length, 2);
  assert.deepEqual(sheets.modelsForNwdRow('other.nwd', [layer]), []);
});

test('property rows retrieve the corresponding object identity only from the same import', () => {
  const cat = openCatalog(':memory:', { seedDemo: false });
  const sheetsIn = [
    { sheet: 'Объекты NWD', headers: sheets.nwdObjectHeaders, headerRow: 1, rows: [object] },
    { sheet: 'Свойства NWD', headers: sheets.nwdPropertyHeaders, headerRow: 1, rows: [property] }
  ];
  const workbookId = cat.excelTables.addWorkbook('sample.xlsx', new Uint8Array([1])).id;
  cat.importExcel({ kind: 'nwd-export', source: 'sample.xlsx', name: 'sample', sheets: sheetsIn, workbookId });
  const propSheet = cat.excelTables.list().find(x => x.sheet === 'Свойства NWD');
  assert.deepEqual(cat.excelTables.nwdObjectRows?.(propSheet.id, object[0], 23), [object]);
  const other = cat.excelTables.addWorkbook('sample.xlsx', new Uint8Array([2])).id;
  cat.importExcel({ kind: 'nwd-export', source: 'sample.xlsx', name: 'sample', sheets: [sheetsIn[1]], workbookId: other });
  assert.deepEqual(cat.excelTables.nwdObjectRows(cat.excelTables.list()[0].id, object[0], 23), []);
});
