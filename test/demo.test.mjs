import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildDemoProject, buildReviewDemoProject } from '../scripts/demo-project.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('Pump demo keeps the source conflict, unlinked row and valve passport, with the PDF on the right page', async () => {
  const { database, passport } = await buildDemoProject(root);
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL, database);
  try {
    const tag = db.prepare('SELECT code, display_name, excel_source FROM tags WHERE code = ?').get('V3_NE_HI');
    assert.equal(tag.display_name, 'Discharge isolation valve NE');
    assert.equal(tag.excel_source, 'site-update.csv · CSV');
    const choice = db.prepare("SELECT source_kind FROM tag_value_choices WHERE tag_code = 'V3_NE_HI' AND field_key = 'extra:STATUS'").get();
    assert.equal(choice.source_kind, 'conflict');
    assert.ok(db.prepare("SELECT 1 FROM excel_tables WHERE source_file = 'register-en.xlsx'").get());
    assert.ok(db.prepare("SELECT 1 FROM excel_tables WHERE source_file = 'site-update.csv'").get());
    assert.ok(db.prepare("SELECT 1 FROM tags WHERE code = 'NEW-007'").get());
    const document = db.prepare('SELECT id, name, bytes FROM project_documents').get();
    assert.equal(document.name, 'pump-station-valve-passport.pdf');
    assert.deepEqual(Buffer.from(document.bytes), passport.bytes);
    assert.deepEqual(db.prepare('SELECT code, page FROM document_tag_mentions WHERE document_id = ?').all(document.id), [
      { code: 'V3_NE_HI', page: 2 }
    ]);
  } finally { db.close(); }

  const loading = getDocument({ data: new Uint8Array(passport.bytes), useSystemFonts: true, verbosity: 0 });
  try {
    const pdf = await loading.promise;
    assert.equal(pdf.numPages, 2);
    const content = async index => (await (await pdf.getPage(index)).getTextContent()).items.map(item => item.str).join(' ');
    assert.doesNotMatch(await content(1), /V3_NE_HI/);
    const details = await content(2);
    assert.match(details, /V3_NE_HI/);
    assert.match(details, /WO-101.*Pressure test/);
  } finally { await loading.destroy(); }
});

test('Review Demo database links MATCH-01 and keeps REVIEW-01 for human review', async () => {
  const bytes = await buildReviewDemoProject(root);
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL, bytes);
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM tags WHERE code IN ('MATCH-01','REVIEW-01','match-01')").get().n, 3);
    assert.ok(db.prepare("SELECT 1 FROM tag_geometry WHERE tag_code = 'MATCH-01'").get());
    assert.equal(db.prepare("SELECT count(*) AS n FROM tag_geometry WHERE tag_code = 'REVIEW-01'").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM tag_geometry WHERE tag_code = 'match-01'").get().n, 0);
  } finally { db.close(); }
});
