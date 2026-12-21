import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import JSZip from 'jszip';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { documentLimits } from '../core/documents/document-limits.mjs';
import { createNodeDocumentBlobStore } from '../core/documents/document-blob-store.mjs';
import { encodeDocumentBinary } from '../core/documents/document-binary.mjs';

test('document versions stay immutable and a copied snapshot keeps the old version', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-document-versions-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'tags.sqlite');
  const snapshotPath = join(directory, 'snapshot-copy.sqlite');
  const catalog = createCatalog(openNodeDatabase(dbPath), { seedData: null });
  catalog.importExcel({ name: 'Doc tags', source: 'tags.xlsx', sheet: 'Tags', headerRow: 1, tagColumn: 0, headers: ['Tag'], rows: [['PV-001'], ['PV-002']] });
  const first = catalog.documents.add({ name: 'memo.docx', content: Buffer.from('PK first version').toString('base64'), locations: [{ label: 'Абзац 1', text: 'First PV-001 mention.' }] });
  assert.equal(first.revision, 1);
  catalog.db.prepare('VACUUM INTO ?').run(snapshotPath);
  const second = catalog.documents.add({ name: 'memo.docx', content: Buffer.from('PK second version').toString('base64'), locations: [{ label: 'Абзац 1', text: 'Second PV-002 mention.' }] });
  assert.equal(second.revision, 2);
  const current = catalog.documents.list().filter(document => document.name === 'memo.docx');
  assert.deepEqual(current.map(document => document.revision), [2, 1]);
  assert.equal(Buffer.from(catalog.documents.file(first.id).bytes).toString(), 'PK first version');
  assert.equal(Buffer.from(catalog.documents.file(second.id).bytes).toString(), 'PK second version');
  assert.equal(catalog.documents.blocks(first.id)[0].text, 'First PV-001 mention.');
  assert.equal(catalog.documents.mentions('PV-001').length, 0);
  assert.equal(catalog.documents.mentions('PV-002')[0].name, 'memo.docx');
  const duplicate = catalog.documents.add({ name: 'memo.docx', content: Buffer.from('PK second version').toString('base64'), locations: [{ label: 'Абзац 1', text: 'Second PV-002 mention.' }] });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.revision, 2);
  catalog.close();
  const frozen = openCatalog(snapshotPath, { seedDemo: false });
  try {
    const docs = frozen.documents.list().filter(document => document.name === 'memo.docx');
    assert.deepEqual(docs.map(document => document.revision), [1]);
    assert.equal(frozen.documents.mentions('PV-001').length, 1);
    assert.equal(frozen.documents.mentions('PV-002').length, 0);
    assert.equal(frozen.documents.blocks(docs[0].id)[0].text, 'First PV-001 mention.');
  } finally { frozen.close(); }
});

test('document limits enforce content, location, text and 500 MB project quota boundaries', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-document-limits-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const catalog = createCatalog(openNodeDatabase(join(directory, 'tags.sqlite')), { seedData: null });
  try {
    assert.deepEqual(documentLimits, {
      fileBytes: 50_000_000, contentChars: 67_000_000, locations: 5000,
      textChars: 2_000_000, bodyBytes: 80 * 1024 * 1024, projectBytes: 500_000_000
    });
    const indexError = /лимита индексации/;
    assert.throws(() => catalog.documents.add({ name: 'huge.pdf', content: 'A'.repeat(documentLimits.contentChars + 1), locations: [] }), indexError);
    assert.throws(() => catalog.documents.add({ name: 'many.pdf', content: Buffer.from('PKx').toString('base64'),
      locations: Array.from({ length: documentLimits.locations + 1 }, (_, index) => ({ label: 'p' + index, text: 'x' })) }), indexError);
    assert.throws(() => catalog.documents.add({ name: 'long.pdf', content: Buffer.from('PKx').toString('base64'),
      locations: [{ label: 'p1', text: 'x'.repeat(documentLimits.textChars + 1) }] }), indexError);
    assert.equal(catalog.documents.list().length, 0);

    const fill = documentLimits.projectBytes - 5;
    catalog.db.prepare("INSERT INTO project_documents(name,revision,checksum,bytes,imported_at,has_text) VALUES ('quota-fill.docx',1,'quota-fill',zeroblob(?),'2026-01-01T00:00:00.000Z',0)").run(fill);
    const fits = catalog.documents.add({ name: 'fits.docx', content: Buffer.from('PKabc').toString('base64'), locations: [{ label: 'p1', text: 'fits' }] });
    assert.equal(fits.revision, 1);
    assert.equal(catalog.db.prepare('SELECT COALESCE(SUM(length(bytes)),0) AS total FROM project_documents').get().total, documentLimits.projectBytes);
    assert.throws(() => catalog.documents.add({ name: 'overflow.docx', content: Buffer.from('PKz').toString('base64'), locations: [] }), /Project document storage limit \(500 MB\) is exceeded/);
    assert.equal(catalog.documents.list().some(document => document.name === 'overflow.docx'), false);
  } finally { catalog.close(); }
});

test('Node document blob store migrates in-DB bytes, dedupes content and reloads from disk', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-document-blobs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'tags.sqlite'), blobDir = join(directory, 'document-blobs');
  const legacy = createCatalog(openNodeDatabase(dbPath), { seedData: null });
  const content = Buffer.from('PK external document blob').toString('base64');
  const doc = legacy.documents.add({ name: 'blob-a.docx', content, locations: [{ label: 'p1', text: 'No mentions here' }] });
  const checksum = legacy.db.prepare('SELECT checksum FROM project_documents WHERE id=?').get(doc.id).checksum;
  assert.ok(legacy.db.prepare('SELECT length(bytes) AS len FROM project_documents WHERE id=?').get(doc.id).len > 0);
  legacy.close();

  const store = createNodeDocumentBlobStore(blobDir);
  const catalog = createCatalog(openNodeDatabase(dbPath), { seedData: null, documentBlobStore: store });
  assert.equal(catalog.db.prepare('SELECT length(bytes) AS len FROM project_documents WHERE id=?').get(doc.id).len, 0);
  assert.deepEqual(readdirSync(blobDir), [checksum]);
  assert.equal(Buffer.from(catalog.documents.file(doc.id).bytes).toString(), 'PK external document blob');
  const copy = catalog.documents.add({ name: 'blob-copy.docx', content, locations: [{ label: 'p1', text: 'Copy' }] });
  assert.deepEqual(readdirSync(blobDir), [checksum], 'identical content shares one blob');
  assert.equal(Buffer.from(catalog.documents.file(copy.id).bytes).toString(), 'PK external document blob');
  assert.equal(Buffer.from(catalog.documents.file(doc.id).bytes).toString(), 'PK external document blob');
  catalog.close();
  const reopened = createCatalog(openNodeDatabase(dbPath), { seedData: null, documentBlobStore: store });
  assert.equal(Buffer.from(reopened.documents.file(doc.id).bytes).toString(), 'PK external document blob');
  reopened.close();
});

test('Desktop server stores document blobs externally and restores them from backup', { timeout: 60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-document-server-blobs-'));
  const dbPath = join(directory, 'tags.sqlite');
  const { startPortal } = await import('../server/server.mjs');
  const portal = await startPortal({ port: 0, dbPath });
  t.after(async () => { await portal.close(); await rm(directory, { recursive: true, force: true }); });
  const bytes = Buffer.from('PK server external document');
  const response = await fetch(portal.url + '/api/documents/binary', { method: 'POST', headers: { 'content-type': 'application/octet-stream' },
    body: encodeDocumentBinary({ name: 'server-blob.docx', locations: [{ label: 'p1', text: 'Server document' }], bytes: new Uint8Array(bytes) }) });
  assert.equal(response.status, 201);
  const document = await response.json();
  const readDb = openNodeDatabase(dbPath);
  const row = readDb.prepare('SELECT checksum,length(bytes) AS len FROM project_documents WHERE id=?').get(document.id);
  readDb.close();
  assert.equal(row.len, 0);
  assert.deepEqual(readdirSync(join(directory, 'document-blobs')), [row.checksum]);
  assert.deepEqual(Buffer.from(await (await fetch(portal.url + '/api/documents/' + document.id + '/file')).arrayBuffer()), bytes);
  const zip = await JSZip.loadAsync(await (await fetch(portal.url + '/api/backup.zip')).arrayBuffer());
  assert.equal(zip.file('document-blobs/' + row.checksum).name, 'document-blobs/' + row.checksum);
  const target = join(directory, 'restored');
  const { restoreDesktop } = await import('../scripts/restore-project.mjs');
  await restoreDesktop(await zip.generateAsync({ type: 'uint8array' }), target);
  assert.deepEqual(await (await import('node:fs/promises')).readFile(join(target, 'document-blobs', row.checksum)), bytes);
  const { createNodeDocumentBlobStore } = await import('../core/documents/document-blob-store.mjs');
  const restored = createCatalog(openNodeDatabase(join(target, 'tags.sqlite')), { seedData: null, documentBlobStore: createNodeDocumentBlobStore(join(target, 'document-blobs')) });
  assert.deepEqual(Buffer.from(restored.documents.file(document.id).bytes), bytes);
  restored.close();
});
