import { valueOriginQueries } from './value-origins.mjs';
import { exactTagKey } from './tag-identity.mjs';

// SQLite does not support changing a PK collation in place. Rebuild only
// the affected project tables in the enclosing migration transaction.
export function migrateIdentity(db) {
  const tables = ['tags','tag_set_members','excel_table_rows','model_colors','tag_history','nwd_tag_matches','tag_value_choices'];
  for (const name of tables) {
    const {sql} = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (!/COLLATE\s+NOCASE/i.test(sql)) continue;
    const extras = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name=? AND type IN ('index','trigger') AND sql IS NOT NULL").all(name);
    const temp = 'exact_' + name;
    const schema = sql.replace(/^CREATE TABLE\s+\S+?(?=\s|\()/i,'CREATE TABLE '+temp)
      .replace(/COLLATE\s+NOCASE/gi,'COLLATE BINARY');
    db.exec(schema);
    db.exec('INSERT INTO '+temp+' SELECT * FROM '+name);
    db.exec('DROP TABLE '+name);
    db.exec('ALTER TABLE '+temp+' RENAME TO '+name);
    for (const item of extras) db.exec(item.sql);
  }
  db.exec('CREATE TABLE IF NOT EXISTS identity_review(table_id INTEGER,row_number INTEGER,previous_code TEXT,source_code TEXT,PRIMARY KEY(table_id,row_number)) STRICT');
  const origins = valueOriginQueries(db);
  const previous = db.prepare('SELECT row_number,cells_json,tag_code FROM excel_table_rows WHERE tag_code IS NOT NULL AND table_id=?');
  const flag = db.prepare('INSERT OR IGNORE INTO identity_review VALUES (?,?,?,?)');
  const detach = db.prepare('UPDATE excel_table_rows SET tag_code=NULL WHERE table_id=? AND row_number=?');
  for (const table of db.prepare('SELECT id,columns_json FROM excel_tables').all()) {
    const fields = JSON.parse(table.columns_json);
    const column = (fields.columns || fields).findIndex(c=>c.isTag);
    if (column < 0) continue;
    for (const row of previous.all(table.id)) {
      const raw = String(JSON.parse(row.cells_json)[column] ?? '');
      if (exactTagKey(raw) !== row.tag_code) {
        flag.run(table.id,row.row_number,row.tag_code,raw);
        origins.quarantine(table.id,row.row_number);
        detach.run(table.id,row.row_number);
      }
    }
  }
  const broken = db.prepare('PRAGMA foreign_key_check').get();
  if (broken) throw new Error('Переход отменён. Проверьте ссылки в таблице '+broken.table+'. Исходная база сохранена.');
  db.exec('PRAGMA user_version = 21');
}

export function migrateSources(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS source_import_keys(
    signature TEXT PRIMARY KEY,table_id INTEGER NOT NULL REFERENCES excel_tables(id) ON DELETE CASCADE) STRICT;
    CREATE TABLE IF NOT EXISTS document_locations(
      document_id INTEGER PRIMARY KEY REFERENCES project_documents(id) ON DELETE CASCADE,
      locations TEXT NOT NULL CHECK(json_valid(locations))) STRICT;
    PRAGMA user_version=22;`);
}
