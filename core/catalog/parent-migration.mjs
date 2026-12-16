import { normalizeStoredTagAttributes } from '../ifc/parent-metadata.mjs';

// Schema 25: normalize the legacy Russian parent-metadata prefix in saved IFC attributes.
// Non-conflicting keys are renamed in place; rerunning the migration is a no-op.
export function migrateParentMetadata(db) {
  const rows = db.prepare('SELECT code, attributes_json FROM tags').all();
  const update = db.prepare('UPDATE tags SET attributes_json = ? WHERE code = ?');
  let changed = 0;
  for (const row of rows) {
    const attrs = JSON.parse(row.attributes_json || '{}');
    const next = normalizeStoredTagAttributes(attrs);
    if (next !== attrs) {
      update.run(JSON.stringify(next), row.code);
      changed++;
    }
  }
  db.exec('PRAGMA user_version = 25');
  return changed;
}
