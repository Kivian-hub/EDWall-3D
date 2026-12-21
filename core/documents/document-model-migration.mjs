const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function mentionOffset(text, code, excerpt) {
  const normalized = text.normalize('NFC');
  if (typeof excerpt === 'string' && excerpt) {
    const at = normalized.indexOf(excerpt);
    const inExcerpt = excerpt.indexOf(code);
    if (at >= 0 && inExcerpt >= 0) return at + inExcerpt;
  }
  const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][_.\\-/])(' + escape(code) + ')(?![\\p{L}\\p{N}]|[_.\\-/][\\p{L}\\p{N}])', 'u');
  const match = pattern.exec(normalized);
  return match ? match.index : null;
}

// WP4 O1: normalized block rows plus the first link table. Existing JSON locations are the migration source.
export function migrateDocumentModel(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS document_blocks (
      id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL, label TEXT NOT NULL, page INTEGER, text TEXT NOT NULL,
      char_start INTEGER NOT NULL, char_end INTEGER NOT NULL, UNIQUE(document_id, ordinal)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS document_blocks_by_document ON document_blocks(document_id, ordinal);
    CREATE TABLE IF NOT EXISTS document_links (
      id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
      block_id INTEGER REFERENCES document_blocks(id) ON DELETE SET NULL,
      subject_type TEXT NOT NULL DEFAULT 'tag' CHECK(subject_type IN ('tag','object')), subject_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','mention'))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS document_links_by_subject ON document_links(subject_type, subject_id);
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(document_tag_mentions)').all().map(column => column.name));
  for (const [name, type] of [['block_id', 'INTEGER'], ['char_start', 'INTEGER'], ['char_end', 'INTEGER']]) {
    if (!columns.has(name)) db.exec('ALTER TABLE document_tag_mentions ADD COLUMN ' + name + ' ' + type);
  }
  const insertBlock = db.prepare('INSERT INTO document_blocks(document_id,ordinal,label,page,text,char_start,char_end) VALUES (?,?,?,?,?,?,?)');
  const existingBlocks = db.prepare('SELECT count(*) AS n FROM document_blocks WHERE document_id=?');
  for (const { document_id: documentId, locations } of db.prepare('SELECT document_id, locations FROM document_locations ORDER BY document_id').all()) {
    if (existingBlocks.get(documentId).n) continue;
    let parsed;
    try { parsed = JSON.parse(locations); } catch { continue; }
    if (!Array.isArray(parsed)) continue;
    let cursor = 0;
    for (let index = 0; index < parsed.length; index++) {
      const location = parsed[index] || {};
      const text = String(location.text ?? '').normalize('NFC');
      const page = Number.isSafeInteger(location.page) && location.page > 0 ? location.page : null;
      insertBlock.run(documentId, index + 1, String(location.label ?? ''), page, text, cursor, cursor + text.length);
      cursor += text.length + 1;
    }
  }
  const blocksFor = db.prepare('SELECT id, label, page, text FROM document_blocks WHERE document_id=? ORDER BY ordinal');
  const updateMention = db.prepare('UPDATE document_tag_mentions SET block_id=?, char_start=?, char_end=? WHERE rowid=?');
  for (const mention of db.prepare('SELECT rowid AS rid, document_id, code, location, page, excerpt FROM document_tag_mentions WHERE block_id IS NULL').all()) {
    const blocks = blocksFor.all(mention.document_id);
    const block = blocks.find(item => item.label === mention.location) ||
      (mention.page != null ? blocks.find(item => item.page === mention.page) : null) ||
      blocks.find(item => item.text.includes(mention.code)) || null;
    if (!block) continue;
    const start = mentionOffset(block.text, mention.code, mention.excerpt);
    updateMention.run(block.id, start, start == null ? null : start + mention.code.length, mention.rid);
  }
  db.exec('PRAGMA user_version = 26');
}
