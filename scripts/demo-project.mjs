import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import readXlsxFile from 'read-excel-file/node';
import { parse } from 'csv-parse/sync';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { loadDemoSeedData } from '../core/catalog/seed-demo.mjs';

/** Build the in-memory SQLite database used by the static GitHub Pages demo. */
export async function buildDemoProject(root) {
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL);
  const catalog = createCatalog(db, { seedData: loadDemoSeedData() });
  try {
    const workbook = await readXlsxFile(join(root, 'examples', 'register-en.xlsx'));
    const register = Array.isArray(workbook) ? (workbook.find((sheet) => sheet.sheet === 'Register') ?? workbook[0]) : { sheet: 'Register', data: workbook };
    const headerRow = 2;
    const header = register.data[headerRow - 1] ?? [];
    const headers = header.map((value, index) => String(value ?? 'Column ' + (index + 1)));
    const rows = register.data.slice(headerRow).filter((row) => row.some((value) => value != null && value !== ''));
    const tagColumn = headers.indexOf('Tag');
    const mapping = {};
    const nameColumn = headers.indexOf('Name');
    if (nameColumn >= 0) mapping[nameColumn] = 'displayName';
    if (tagColumn < 0) throw new Error('Demo register has no Tag column');
    catalog.importExcel({
      source: 'register-en.xlsx', name: 'Register', sheet: 'Register', headerRow, headers, rows, mapping,
      tagColumn, allowPartial: true, tagIdentity: 'exact'
    });

    const csv = parse(readFileSync(join(root, 'examples', 'site-update.csv'), 'utf8'), { bom: true, skip_empty_lines: true });
    const csvHeaders = (csv.shift() ?? []).map(String);
    const csvTagColumn = csvHeaders.indexOf('Tag');
    if (csvTagColumn < 0) throw new Error('Demo site-update.csv has no Tag column');
    catalog.importExcel({
      source: 'site-update.csv', name: 'Site update', sheet: 'CSV', headerRow: 1, headers: csvHeaders, rows: csv,
      tagColumn: csvTagColumn, allowPartial: true, tagIdentity: 'exact'
    });
    return catalog.exportBytes();
  } finally {
    catalog.close();
  }
}

/** Separate project for the exact vs ambiguous review exercise (examples/review.ifc). */
export async function buildReviewDemoProject(root) {
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL);
  const catalog = createCatalog(db, { seedData: null });
  try {
    const csv = parse(readFileSync(join(root, 'examples', 'review.csv'), 'utf8'), { bom: true, skip_empty_lines: true });
    const headers = (csv.shift() ?? []).map(String);
    const tagColumn = headers.indexOf('Tag');
    if (tagColumn < 0) throw new Error('Review CSV has no Tag column');
    catalog.importExcel({
      source: 'review.csv', name: 'Review exercise', sheet: 'CSV', headerRow: 1,
      headers, rows: csv, tagColumn, allowPartial: true, tagIdentity: 'exact'
    });
    // MATCH-01 already has one unambiguous model object; REVIEW-01 has two candidates.
    catalog.linkGeometry('MATCH-01', '2Demo00000000000000003');
    return catalog.exportBytes();
  } finally {
    catalog.close();
  }
}
