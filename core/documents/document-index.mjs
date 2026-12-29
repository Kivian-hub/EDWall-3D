import { exactTagKey } from '../catalog/tag-identity.mjs';
import { sha256Hex } from '../sha256.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';
import { documentLimits } from './document-limits.mjs';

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
    for (let blockIndex = 0; blockIndex < locations.length; blockIndex++) {
      const { label, page, text } = locations[blockIndex];
      const normalized = text.normalize('NFC');
      for (const match of normalized.matchAll(pattern)) {
        const excerpt = normalized.slice(Math.max(0, match.index - 70), match.index + match[0].length + 70).trim();
        result.push({ code: match[0], location: label, page: page ?? null, excerpt, blockIndex, offset: match.index, end: match.index + match[0].length });
        if (result.length > 50000) throw new TagSetError(400, 'В документе слишком много упоминаний для одного импорта.');
      }
    }
  }
  return result;
}

export function migrateDocumentBlobs(db, blobStore) {
  const rows = db.prepare('SELECT id,checksum,bytes FROM project_documents WHERE length(bytes)>0').all();
  const migrate = [];
  for (const row of rows) {
    if (!/^[0-9a-f]{64}$/.test(row.checksum || '')) continue;
    migrate.push(row);
  }
  if (!migrate.length) return 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const clear = db.prepare('UPDATE project_documents SET bytes=?, checksum=? WHERE id=?');
    for (const row of migrate) {
      const bytes = new Uint8Array(row.bytes);
      const checksum = sha256Hex(bytes);
      blobStore.put(checksum, bytes);
      clear.run(new Uint8Array(0), checksum, row.id);
    }
    db.exec('COMMIT');
    return migrate.length;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export function documentQueries(db, { blobStore = null } = {}) {
  const list = db.prepare(`SELECT d.id,d.name,d.revision,d.imported_at AS importedAt,d.has_text AS hasText,
    (SELECT count(*) FROM document_tag_mentions m WHERE m.document_id=d.id) AS mentions
    FROM project_documents d ORDER BY d.name,d.revision DESC`);
  const storeText=db.prepare('INSERT OR REPLACE INTO document_locations VALUES(?,?)');
  const stored=db.prepare('SELECT document_id AS id,locations FROM document_locations');
  const storedOne=db.prepare('SELECT locations FROM document_locations WHERE document_id=?');
  const clear=db.prepare('DELETE FROM document_tag_mentions WHERE document_id=?');
  const insertBlock=db.prepare('INSERT INTO document_blocks(document_id,ordinal,label,page,text,char_start,char_end) VALUES (?,?,?,?,?,?,?)');
  const deleteBlocks=db.prepare('DELETE FROM document_blocks WHERE document_id=?');
  const blocksByDocument=db.prepare('SELECT id,ordinal,label,page,text,char_start AS charStart,char_end AS charEnd FROM document_blocks WHERE document_id=? ORDER BY ordinal');
  const find = db.prepare('SELECT name,checksum,bytes FROM project_documents WHERE id=?');
  const byHash = db.prepare('SELECT id,revision FROM project_documents WHERE name=? AND checksum=?');
  const latest = db.prepare('SELECT coalesce(max(revision),0) AS revision FROM project_documents WHERE name=?');
  const projectBytes = db.prepare('SELECT checksum,length(bytes) AS byteLength FROM project_documents');
  const storedBytes = () => projectBytes.all().reduce((sum, row) => sum + (row.byteLength > 0 ? row.byteLength : (blobStore ? blobStore.size(row.checksum) : 0)), 0);
  const codes = db.prepare('SELECT code FROM tags');
  const insert = db.prepare(`INSERT INTO project_documents(name,revision,checksum,bytes,imported_at,has_text)
    VALUES (?,?,?,?,?,?) RETURNING id`);
  const mention = db.prepare('INSERT INTO document_tag_mentions(document_id,code,location,page,excerpt,block_id,char_start,char_end) VALUES (?,?,?,?,?,?,?,?)');
  const tagsInDocument = db.prepare(`SELECT code, count(*) AS occurrences FROM document_tag_mentions
    WHERE document_id=? GROUP BY code ORDER BY code`);
  const mentionedDocuments = db.prepare(`SELECT count(DISTINCT d.id) AS count FROM document_tag_mentions m
    JOIN project_documents d ON d.id=m.document_id
    WHERE m.code=? AND d.revision=(SELECT max(revision) FROM project_documents WHERE name=d.name)`);
  const mentions = db.prepare(`SELECT d.id,d.name,d.revision,m.code,m.location,m.page,m.excerpt,m.block_id AS blockId,m.char_start AS charStart,m.char_end AS charEnd
    FROM document_tag_mentions m JOIN project_documents d ON d.id=m.document_id
    WHERE m.code=? AND d.revision=(SELECT max(revision) FROM project_documents WHERE name=d.name)
    ORDER BY d.name,m.page,m.rowid LIMIT 250`);
  const linksForTag = db.prepare(`SELECT l.id,l.document_id AS documentId,d.name,d.revision,l.block_id AS blockId,b.label,b.page,
    l.subject_id AS code,l.note,l.author,l.created_at AS createdAt,l.origin
    FROM document_links l JOIN project_documents d ON d.id=l.document_id
    LEFT JOIN document_blocks b ON b.id=l.block_id
    WHERE l.subject_type='tag' AND l.subject_id=? ORDER BY l.created_at DESC,l.id DESC`);
  const insertLink = db.prepare(`INSERT INTO document_links(document_id,block_id,subject_type,subject_id,note,author,created_at,origin)
    VALUES (?,?,'tag',?,?,?,?,'manual') RETURNING id`);
  const documentMeta = db.prepare('SELECT id,name,revision FROM project_documents WHERE id=?');
  const blockMeta = db.prepare('SELECT id,document_id AS documentId FROM document_blocks WHERE id=?');
  const tagExists = db.prepare('SELECT 1 AS found FROM tags WHERE code=?');
  function writeBlocks(documentId, locations) {
    // A repeat import or a tag refresh may regenerate block IDs. Rebind only
    // identical text at the same source location, never a similarly named page.
    const anchors = db.prepare('SELECT l.id,b.ordinal,b.text,b.label,b.page FROM document_links l ' +
      'JOIN document_blocks b ON b.id=l.block_id WHERE l.document_id=?').all(documentId);
    deleteBlocks.run(documentId);
    const blocks = [];
    let cursor = 0;
    for (let index = 0; index < locations.length; index++) {
      const location = locations[index];
      const text = String(location.text ?? '').normalize('NFC');
      const page = Number.isSafeInteger(location.page) && location.page > 0 ? location.page : null;
      const result = insertBlock.run(documentId, index + 1, String(location.label ?? ''), page, text, cursor, cursor + text.length);
      blocks.push({ id: Number(result.lastInsertRowid) });
      cursor += text.length + 1;
    }
    const restore = db.prepare('UPDATE document_links SET block_id=? WHERE id=?');
    for (const anchor of anchors) {
      const i = anchor.ordinal - 1;
      const location = locations[i];
      if (location && location.text.normalize('NFC') === anchor.text && (location.page ?? null) === anchor.page &&
          (location.page != null || location.label === anchor.label)) restore.run(blocks[i].id,anchor.id);
    }
    return blocks;
  }
  function writeDocument(documentId, locations, identified) {
    clear.run(documentId);
    const blocks = writeBlocks(documentId, locations);
    for (const item of identified) {
      mention.run(documentId, item.code, item.location, item.page, item.excerpt,
        blocks[item.blockIndex]?.id ?? null, item.offset ?? null, item.end ?? null);
    }
  }
  function validDocumentMeta(name, locations) {
    return typeof name === 'string' && name.length <= 220 && !/[/\\\u0000-\u001f]/.test(name) && /\.(pdf|docx|xlsx)$/i.test(name) &&
      Array.isArray(locations) && locations.length <= documentLimits.locations &&
      !locations.some(item => !item || typeof item.text !== 'string' || typeof item.label !== 'string' ||
        item.label.length > 180 || (item.page != null && (!Number.isSafeInteger(item.page) || item.page < 1))) &&
      locations.reduce((size, item) => size + item.text.length, 0) <= documentLimits.textChars;
  }
  function addDocument(name, bytes, locations) {
    const pdf = name.toLowerCase().endsWith('.pdf');
    const signature = String.fromCharCode(...bytes.subarray(0, 5));
    if (!(pdf ? signature === '%PDF-' : signature.startsWith('PK'))) {
      throw new TagSetError(400, 'Содержимое файла не соответствует формату документа.');
    }
    const hash = sha256Hex(bytes);
    const identified = findTagMentions(locations, codes.all().map(row => row.code));
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = byHash.get(name, hash);
      if (existing) {
        storeText.run(existing.id,JSON.stringify(locations));
        writeDocument(existing.id, locations, identified);
        db.exec('COMMIT'); return { ...existing, duplicate: true }; }
      if (storedBytes() + bytes.byteLength > documentLimits.projectBytes) {
        throw new TagSetError(400, 'Project document storage limit (500 MB) is exceeded.');
      }
      const revision = latest.get(name).revision + 1;
      const hasText = locations.some(item => item.text.trim());
      if (blobStore) blobStore.put(hash, bytes);
      const stored = blobStore ? new Uint8Array(0) : bytes;
      const { id } = insert.get(name, revision, hash, stored, new Date().toISOString(), Number(hasText));
      storeText.run(id,JSON.stringify(locations));
      writeDocument(id, locations, identified);
      db.exec('COMMIT');
      return { id, revision, hasText, mentions: identified.length };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return {
    reindex() {
      const docs=stored.all();
      if (!docs.length) return;
      const keys=codes.all().map(row=>row.code);
      for (const {id,locations} of docs) {
        const parsed=JSON.parse(locations);
        writeDocument(id, parsed, findTagMentions(parsed, keys));
      }
    },
    list: () => list.all(),
    tags: id => tagsInDocument.all(id),
    mentionedCount: code => mentionedDocuments.get(code)?.count ?? 0,
    flush: () => blobStore?.flush?.() ?? Promise.resolve(),
    externalBlobs: () => {
      if (!blobStore) return [];
      const seen = new Set(); const blobs = [];
      for (const row of projectBytes.all()) {
        if (row.byteLength !== 0 || seen.has(row.checksum)) continue;
        seen.add(row.checksum);
        if (blobStore.has(row.checksum)) blobs.push({ checksum: row.checksum, bytes: blobStore.get(row.checksum) });
      }
      return blobs;
    },
    file: id => {
      const row = find.get(id);
      if (!row) return row;
      if (row.bytes?.byteLength || !blobStore) return { name: row.name, bytes: row.bytes };
      if (!blobStore.has(row.checksum)) throw new TagSetError(404, 'Document blob is missing.');
      return { name: row.name, bytes: blobStore.get(row.checksum) };
    },
    locations: id => {
      const blocks=blocksByDocument.all(id);
      if (blocks.length) return blocks.map(({id,label,page,text,charStart,charEnd})=>({blockId:id,label,text,charStart,charEnd,...(page == null ? {} : {page})}));
      const row=storedOne.get(id); return row ? JSON.parse(row.locations) : null;
    },
    blocks: id => blocksByDocument.all(id),
    mentions: code => mentions.all(code),
    links: code => linksForTag.all(code),
    addLink({ documentId, code, blockId = null, note = '', author = '' } = {}) {
      if (!Number.isSafeInteger(documentId) || documentId < 1) throw new TagSetError(400, 'Document id must be a positive integer.');
      const document = documentMeta.get(documentId);
      if (!document) throw new TagSetError(404, 'Document not found.');
      const normalized = typeof code === 'string' ? exactTagKey(code) : '';
      if (!normalized || normalized.length > 220) throw new TagSetError(400, 'Tag code is required.');
      if (!tagExists.get(normalized)) throw new TagSetError(400, 'Unknown tag code.');
      if (blockId != null) {
        if (!Number.isSafeInteger(blockId) || blockId < 1) throw new TagSetError(400, 'Block id must be a positive integer.');
        const block = blockMeta.get(blockId);
        if (!block || block.documentId !== documentId) throw new TagSetError(400, 'Block does not belong to the document.');
      }
      if (typeof note !== 'string' || note.length > 2000) throw new TagSetError(400, 'Link note is too long.');
      if (typeof author !== 'string' || author.length > 200) throw new TagSetError(400, 'Link author is too long.');
      const inserted = insertLink.get(documentId, blockId, normalized, note, author, new Date().toISOString());
      return { id: inserted.id, documentId, code: normalized, blockId, note, author, origin: 'manual' };
    },
    remove(id) {
      const document = documentMeta.get(id);
      if (!document) throw new TagSetError(404, 'Document not found.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const byName = 'document_id IN (SELECT id FROM project_documents WHERE name=?)';
        for (const table of ['document_links', 'document_tag_mentions', 'document_blocks', 'document_locations'])
          db.prepare('DELETE FROM ' + table + ' WHERE ' + byName).run(document.name);
        const result = db.prepare('DELETE FROM project_documents WHERE name=?').run(document.name);
        db.exec('COMMIT');
        return { name: document.name, deleted: result.changes };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    add({ name, content, locations } = {}) {
      if (typeof content !== 'string' || !content.length || content.length > documentLimits.contentChars || !validDocumentMeta(name, locations))
        throw new TagSetError(400, 'Нужен PDF, DOCX или XLSX в пределах лимита индексации.');
      let bytes;
      try { bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0)); }
      catch { throw new TagSetError(400, 'Файл документа не удалось прочитать.'); }
      return addDocument(name, bytes, locations);
    },
    addBytes({ name, bytes, locations } = {}) {
      if (!validDocumentMeta(name, locations) || !(bytes instanceof Uint8Array) || !bytes.length || bytes.byteLength > documentLimits.fileBytes)
        throw new TagSetError(400, 'Нужен PDF, DOCX или XLSX в пределах лимита индексации.');
      return addDocument(name, bytes, locations);
    }
  };
}