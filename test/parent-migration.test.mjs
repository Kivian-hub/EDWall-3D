import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNodeDatabase } from '../core/db/node-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { normalizeElementMeta, normalizeElementMetaMap } from '../core/ifc/parent-metadata.mjs';

test('schema 25 migrates legacy Parent.* metadata on a backup copy and is idempotent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kladis-parent-migration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'project.sqlite');
  let db = openNodeDatabase(dbPath);
  let catalog = createCatalog(db, { seedData: null });
  catalog.importIfc([{ code: 'MIG-1', ifcClass: 'IfcValve', ifcName: 'Valve', globalIds: ['2Demo00000000000000003'], attributes: { 'Parent.Name': 'Parent A', 'Parent.ATT.Weight': '42', Other: 'kept' } }]);
  const row = catalog.db.prepare('SELECT attributes_json FROM tags WHERE code=?').get('MIG-1');
  const attrs = JSON.parse(row.attributes_json);
  attrs.IFC['Родитель.Name'] = attrs.IFC['Parent.Name'];
  attrs.IFC['Родитель.ATT.Weight'] = attrs.IFC['Parent.ATT.Weight'];
  delete attrs.IFC['Parent.Name'];
  delete attrs.IFC['Parent.ATT.Weight'];
  catalog.db.prepare('UPDATE tags SET attributes_json=? WHERE code=?').run(JSON.stringify(attrs), 'MIG-1');
  catalog.db.exec('PRAGMA user_version=24');
  catalog.close();

  const reopened = openCatalog(dbPath, { seedDemo: false });
  const migrated = reopened.tag('MIG-1');
  assert.equal(migrated.attributes.IFC['Parent.Name'], 'Parent A');
  assert.equal(migrated.attributes.IFC['Parent.ATT.Weight'], '42');
  assert.equal(migrated.attributes.IFC['Родитель.Name'], undefined);
  assert.equal(migrated.attributes.IFC.Other, 'kept');
  assert.equal(reopened.db.prepare('PRAGMA user_version').get().user_version, 25);
  const once = JSON.stringify(migrated.attributes);
  reopened.close();

  const backups = (await readdir(dir)).filter(name => name.includes('.pre-v24-'));
  assert.equal(backups.length, 1);
  const backup = openNodeDatabase(join(dir, backups[0]));
  try {
    assert.equal(backup.prepare('PRAGMA user_version').get().user_version, 24);
    const old = JSON.parse(backup.prepare('SELECT attributes_json FROM tags WHERE code=?').get('MIG-1').attributes_json);
    assert.equal(old.IFC['Родитель.Name'], 'Parent A');
  } finally { backup.close(); }

  const again = openCatalog(dbPath, { seedDemo: false });
  assert.equal(JSON.stringify(again.tag('MIG-1').attributes), once);
  assert.equal(again.db.prepare('PRAGMA user_version').get().user_version, 25);
  assert.equal((await readdir(dir)).filter(name => name.includes('.pre-v24-')).length, 1);
  again.close();
});

test('legacy Parent metadata is normalized in cached element metadata', () => {
  const meta = { psets: { 'Родитель.Name': 'Parent A', 'Родитель.ATT.Weight': '42', 'RVM.Path': 'root' } };
  const next = normalizeElementMeta(meta);
  assert.deepEqual(next.psets, { 'Parent.Name': 'Parent A', 'Parent.ATT.Weight': '42', 'RVM.Path': 'root' });
  assert.equal(normalizeElementMeta(next), next);
  const map = { guid: meta, clean: { psets: { 'Parent.Name': 'ok' } } };
  const normalized = normalizeElementMetaMap(map);
  assert.equal(normalized.clean, map.clean);
  assert.equal(normalized.guid.psets['Parent.Name'], 'Parent A');
});
