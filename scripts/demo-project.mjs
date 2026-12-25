import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import initSqlJs from 'sql.js';
import readXlsxFile from 'read-excel-file/node';
import { parse } from 'csv-parse/sync';
import PDFDocument from 'pdfkit';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { installSqlClock } from '../core/db/sql-clock.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { loadDemoSeedData } from '../core/catalog/seed-demo.mjs';

const DEMO_TIMESTAMP_MS = Date.parse('2026-01-01T00:00:00Z');

const passportName = 'pump-station-valve-passport.pdf';
const passportPages = [
  {
    title: 'Equipment passport',
    subtitle: 'Pump station / discharge line',
    sections: [
      ['Document', 'PS-DEMO-001 / Revision 1'],
      ['Equipment', 'Discharge isolation valve, north-east pump skid'],
      ['Purpose', 'Locate the valve assembly in the model and review its maintenance records.'],
      ['Contents', 'See page 2 for equipment identity and open work orders.']
    ]
  },
  {
    title: 'Equipment and work orders',
    subtitle: 'Discharge isolation valve',
    sections: [
      ['Equipment tag', 'V3_NE_HI'],
      ['Location', 'Pump station / north-east skid / discharge line'],
      ['WO-101 / Pressure test', 'Pending. Review the pressure test record before closing this work order.'],
      ['WO-102 / Actuator', 'Calibration recorded in the site update. Check the source before accepting the register status.']
    ]
  }
];

async function buildPumpPassport() {
  const doc = new PDFDocument({
    size: 'A4', margin: 56, autoFirstPage: false,
    info: { Title: 'Pump station valve passport', Author: 'EDWall-3D demo', CreationDate: new Date(DEMO_TIMESTAMP_MS) }
  });
  const bytes = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.once('end', () => resolve(Buffer.concat(chunks)));
    doc.once('error', reject);
  });
  for (const [index, page] of passportPages.entries()) {
    doc.addPage();
    doc.rect(56, 52, 43, 4).fill('#008273');
    doc.fillColor('#42616d').font('Helvetica-Bold').fontSize(10).text('PUMP STATION  /  SYNTHETIC EXAMPLE', 56, 74);
    doc.moveDown(1.5).fillColor('#15313d').fontSize(29).text(page.title);
    doc.moveDown(0.35).fillColor('#42616d').font('Helvetica').fontSize(15).text(page.subtitle);
    doc.moveDown(2);
    for (const [label, value] of page.sections) {
      doc.fillColor('#42616d').font('Helvetica-Bold').fontSize(10).text(label);
      doc.moveDown(0.3).fillColor('#15313d').font('Helvetica').fontSize(13).text(value, { lineGap: 3 });
      doc.moveDown(1.1);
    }
    doc.fillColor('#42616d').fontSize(10).text(`TRAINING DOCUMENT / PAGE ${index + 1} OF ${passportPages.length}`, 56, 752);
  }
  doc.end();
  return {
    name: passportName,
    bytes: await bytes,
    locations: passportPages.map((page, index) => ({
      label: page.title, page: index + 1,
      text: [page.title, page.subtitle, ...page.sections.map(([label, value]) => `${label}: ${value}`)].join('\n')
    }))
  };
}

/** Build the same pump project for Portable and the static demo. */
export async function buildDemoProject(root) {
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL);
  installSqlClock(db).set(DEMO_TIMESTAMP_MS);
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
    const passport = await buildPumpPassport();
    catalog.documents.addBytes(passport);
    db.prepare('UPDATE project_documents SET imported_at = ?').run(new Date(DEMO_TIMESTAMP_MS).toISOString());
    return { database: catalog.exportBytes(), passport };
  } finally {
    catalog.close();
  }
}

/** Separate project for the exact vs ambiguous review exercise (examples/review.ifc). */
export async function buildReviewDemoProject(root) {
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL);
  installSqlClock(db).set(DEMO_TIMESTAMP_MS);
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
