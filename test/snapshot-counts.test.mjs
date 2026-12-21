import test from 'node:test';
import assert from 'node:assert/strict';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { readSnapshotCounts } from '../core/snapshot/counts.mjs';

test('snapshot counts use registry rows, distinct current document names, and geometry links', () => {
  const db = openNodeDatabase(':memory:');
  const catalog = createCatalog(db);
  try {
    catalog.importExcel({ name:'Pumps', source:'pumps.xlsx', sheet:'Sheet1', headerRow:1, headers:['Code'], tagColumn:0, rows:[['P-01']] });
    db.prepare('INSERT INTO tag_geometry(global_id,tag_code) VALUES(?,?)').run('0000000000000000000001', 'P-01');
    const doc = db.prepare('INSERT INTO project_documents(name,revision,checksum,bytes,imported_at,has_text) VALUES(?,?,?,?,?,?)');
    doc.run('pump.pdf', 1, 'a'.repeat(64), new Uint8Array([1]), '2026-12-17T12:00:00.000Z', 1);
    doc.run('pump.pdf', 2, 'b'.repeat(64), new Uint8Array([1]), '2026-12-17T12:00:00.000Z', 1);
    doc.run('list.pdf', 1, 'c'.repeat(64), new Uint8Array([1]), '2026-12-17T12:00:00.000Z', 1);
    assert.deepEqual(readSnapshotCounts(db), { tags:1, documents:2, objects:1 });
  } finally { catalog.close(); }
});

test('snapshot counts fail closed on a malformed database instead of returning misleading zeros', () => {
  const db = openNodeDatabase(':memory:');
  try { assert.throws(() => readSnapshotCounts(db), /tags/i); } finally { db.close(); }
});
