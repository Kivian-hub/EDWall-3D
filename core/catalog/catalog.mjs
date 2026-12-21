import { schemaVersion } from './schema-version.mjs';
import { randomUUID } from 'node:crypto';
import { openNodeDatabase } from '../db/node-db.mjs';
import { loadDemoSeedData } from './seed-demo.mjs';
import { createCatalog } from './catalog-core.mjs';

export { createCatalog };

export function openCatalog(dbPath, { seedDemo = true, documentBlobStore = null } = {}) {
  const db = openNodeDatabase(dbPath);
  try {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version > 0 && version < schemaVersion && dbPath !== ':memory:') {
      const file = db.prepare('PRAGMA database_list').get().file;
      if (file) {
        const copyPath = file + '.pre-v' + version + '-' + randomUUID() + '.sqlite';
        db.prepare('VACUUM INTO ?').run(copyPath);
        const saved = openNodeDatabase(copyPath);
        try {
          if (saved.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
              saved.prepare('PRAGMA user_version').get().user_version !== version)
            throw new Error('Копия базы не прошла проверку. Обновление отменено.');
        } finally { saved.close(); }
      }
    }
    const seedData = seedDemo ? loadDemoSeedData() : null;
    return createCatalog(db, { seedData, documentBlobStore });
  } catch (error) { db.close(); throw error; }
}
