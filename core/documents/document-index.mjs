import { sha256Hex } from '../sha256.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';

export const documentSchema = `
  CREATE TABLE IF NOT EXISTS project_documents (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL, checksum TEXT NOT NULL,
    bytes BLOB NOT NULL, imported_at TEXT NOT NULL, has_text INTEGER NOT NULL,
    UNIQUE(name,revision), UNIQUE(name,checksum)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS document_tag_mentions (
    document_id INTEGER NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
    code TEXT NOT NULL, location TEXT NOT NULL, page INTEGER, excerpt TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS document_mentions_by_tag ON document_tag_mentions(code,document_id);
`;

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findTagMentions(locations, codes) {
  const result = [];
  for (let start = 0; start < codes.length; start += 400) {
    const forms = codes.slice(start, start + 400).sort((a, b) => b.length - a.length).map(escape);
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][_.\\-/])(' + forms.join('|') + ')' +
      '(?![\\p{L}\\p{N}]|[_.\\-/][\\p{L}\\p{N}])', 'gu');
    for (const { label, page, text } of locations) {
      const normalized = text.normalize('NFC');
      for (const match of normalized.matchAll(pattern)) {
        const excerpt = normalized.slice(Math.max(0, match.index - 70), match.index + match[0].length + 70).trim();
        result.push({ code: match[0], location: label, page: page ?? null, excerpt });
        if (result.length > 50000) throw new TagSetError(400, 'В документе слишком много упоминаний для одного импорта.');
      }
    }
  }
  return result;
}

export function documentQueries(db) {
  const list = db.prepare(`SELECT d.id,d.name,d.revision,d.imported_at AS importedAt,d.has_text AS hasText,
    (SELECT count(*) FROM document_tag_mentions m WHERE m.document_id=d.id) AS mentions
    FROM project_documents d ORDER BY d.name,d.revision DESC`);
  const storeText=db.prepare('INSERT OR REPLACE INTO document_locations VALUES(?,?)');
  const stored=db.prepare('SELECT document_id AS id,locations FROM document_locations');
  const clear=db.prepare('DELETE FROM document_tag_mentions WHERE document_id=?');
  const find = db.prepare('SELECT name,bytes FROM project_documents WHERE id=?');
  const byHash = db.prepare('SELECT id,revision FROM project_documents WHERE name=? AND checksum=?');
  const latest = db.prepare('SELECT coalesce(max(revision),0) AS revision FROM project_documents WHERE name=?');
  const codes = db.prepare('SELECT code FROM tags');
  const insert = db.prepare(`INSERT INTO project_documents(name,revision,checksum,bytes,imported_at,has_text)
    VALUES (?,?,?,?,?,?) RETURNING id`);
  const mention = db.prepare('INSERT INTO document_tag_mentions(document_id,code,location,page,excerpt) VALUES (?,?,?,?,?)');
  const tagsInDocument = db.prepare(`SELECT code, count(*) AS occurrences FROM document_tag_mentions
    WHERE document_id=? GROUP BY code ORDER BY code`);
  const mentions = db.prepare(`SELECT d.id,d.name,d.revision,m.code,m.location,m.page,m.excerpt
    FROM document_tag_mentions m JOIN project_documents d ON d.id=m.document_id
    WHERE m.code=? AND d.revision=(SELECT max(revision) FROM project_documents WHERE name=d.name)
    ORDER BY d.name,m.page,m.rowid LIMIT 250`);
  return {
    reindex() {
      const docs=stored.all();
      if (!docs.length) return;
      const keys=codes.all().map(row=>row.code);
      for (const {id,locations} of docs) {
        clear.run(id);
        for (const item of findTagMentions(JSON.parse(locations),keys))
          mention.run(id,item.code,item.location,item.page,item.excerpt);
      }
    },
    list: () => list.all(),
    tags: id => tagsInDocument.all(id),
    file: id => find.get(id),
    mentions: code => mentions.all(code),
    add({ name, content, locations } = {}) {
      if (typeof name !== 'string' || name.length > 220 || /[/\\\u0000-\u001f]/.test(name) || !/\.(pdf|docx)$/i.test(name) ||
          typeof content !== 'string' || !content.length || content.length > 14_000_000 ||
          !Array.isArray(locations) || locations.length > 5000 ||
          locations.some(item => !item || typeof item.text !== 'string' || typeof item.label !== 'string' ||
            item.label.length > 180 || (item.page != null && (!Number.isSafeInteger(item.page) || item.page < 1))) ||
          locations.reduce((size, item) => size + item.text.length, 0) > 2_000_000) {
        throw new TagSetError(400, 'Нужен PDF или DOCX в пределах лимита индексации.');
      }
      let bytes;
      try { bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0)); }
      catch { throw new TagSetError(400, 'Файл документа не удалось прочитать.'); }
      const pdf = name.toLowerCase().endsWith('.pdf');
      const signature = String.fromCharCode(...bytes.subarray(0, 5));
      if (!(pdf ? signature === '%PDF-' : signature.startsWith('PK'))) {
        throw new TagSetError(400, 'Содержимое файла не соответствует формату документа.');
      }
      const hash = sha256Hex(content);
      const identified = findTagMentions(locations, codes.all().map(row => row.code));
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = byHash.get(name, hash);
        if (existing) {
          storeText.run(existing.id,JSON.stringify(locations));
          clear.run(existing.id);
          for (const item of identified) mention.run(existing.id,item.code,item.location,item.page,item.excerpt);
          db.exec('COMMIT'); return { ...existing, duplicate: true }; }
        const revision = latest.get(name).revision + 1;
        const hasText = locations.some(item => item.text.trim());
        const { id } = insert.get(name, revision, hash, bytes, new Date().toISOString(), Number(hasText));
        storeText.run(id,JSON.stringify(locations));
        for (const item of identified) mention.run(id, item.code, item.location, item.page, item.excerpt);
        db.exec('COMMIT');
        return { id, revision, hasText, mentions: identified.length };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}
