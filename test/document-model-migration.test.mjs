import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';

test('schema 26 migrates document locations into blocks and links mentions with offsets', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tectum-document-blocks-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'tags.sqlite');
  const catalog = createCatalog(openNodeDatabase(dbPath), { seedData: null });
  catalog.importExcel({ name: 'Docs tags', source: 'tags.xlsx', sheet: 'Tags', headerRow: 1, tagColumn: 0, headers: ['Tag'], rows: [['PV-001']] });
  const doc = catalog.documents.add({
    name: 'migration.docx',
    content: Buffer.from('PK fake docx body').toString('base64'),
    locations: [
      { label: 'Абзац 1', text: 'Intro without tag.' },
      { label: 'Абзац 2', text: 'Replace PV-001 with spare.' }
    ]
  });
  assert.equal(catalog.documents.blocks(doc.id).length, 2);
  catalog.db.exec('PRAGMA foreign_keys=OFF; DROP TABLE document_links; ALTER TABLE document_tag_mentions DROP COLUMN block_id; ALTER TABLE document_tag_mentions DROP COLUMN char_start; ALTER TABLE document_tag_mentions DROP COLUMN char_end; DROP TABLE document_blocks; PRAGMA user_version=25;');
  catalog.close();

  const reopened = openCatalog(dbPath, { seedDemo: false });
  try {
    assert.equal(reopened.db.prepare('PRAGMA user_version').get().user_version, 26);
    const blocks = reopened.documents.blocks(doc.id);
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks.map(block => ({ ordinal: block.ordinal, label: block.label, text: block.text })), [
      { ordinal: 1, label: 'Абзац 1', text: 'Intro without tag.' },
      { ordinal: 2, label: 'Абзац 2', text: 'Replace PV-001 with spare.' }
    ]);
    assert.equal(blocks[0].charStart, 0);
    assert.equal(blocks[1].charStart, 'Intro without tag.'.length + 1);
    const mention = reopened.documents.mentions('PV-001').find(item => item.name === 'migration.docx');
    assert.ok(mention);
    assert.equal(mention.blockId, blocks[1].id);
    assert.equal(mention.charStart, 'Replace '.length);
    assert.equal(mention.charEnd, 'Replace PV-001'.length);
    assert.equal(reopened.documents.locations(doc.id)[1].label, 'Абзац 2');
    assert.equal(reopened.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='document_links'").get().n, 1);
  } finally { reopened.close(); }
  const backups = (await readdir(directory)).filter(name => name.includes('.pre-v25-'));
  assert.equal(backups.length, 1);
  const again = openCatalog(dbPath, { seedDemo: false });
  try {
    assert.equal(again.db.prepare('PRAGMA user_version').get().user_version, 26);
    assert.equal(again.documents.blocks(doc.id).length, 2);
    assert.equal((await readdir(directory)).filter(name => name.includes('.pre-v25-')).length, 1);
  } finally { again.close(); }
});
