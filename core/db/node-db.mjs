import { DatabaseSync } from 'node:sqlite';

export function openNodeDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  db.isNode = true;
  return db;
}
