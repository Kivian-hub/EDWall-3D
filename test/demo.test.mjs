import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { fileURLToPath } from 'node:url';
import { buildDemoProject, buildReviewDemoProject } from '../scripts/demo-project.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('Live Demo database keeps the source conflict and the unlinked row', async () => {
  const bytes = await buildDemoProject(root);
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL, bytes);
  try {
    const tag = db.prepare('SELECT code, display_name, excel_source FROM tags WHERE code = ?').get('V3_NE_HI');
    assert.equal(tag.display_name, 'Discharge isolation valve NE');
    assert.equal(tag.excel_source, 'site-update.csv · CSV');
    const choice = db.prepare("SELECT source_kind FROM tag_value_choices WHERE tag_code = 'V3_NE_HI' AND field_key = 'extra:STATUS'").get();
    assert.equal(choice.source_kind, 'conflict');
    assert.ok(db.prepare("SELECT 1 FROM excel_tables WHERE source_file = 'register-en.xlsx'").get());
    assert.ok(db.prepare("SELECT 1 FROM excel_tables WHERE source_file = 'site-update.csv'").get());
    assert.ok(db.prepare("SELECT 1 FROM tags WHERE code = 'NEW-007'").get());
  } finally { db.close(); }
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
