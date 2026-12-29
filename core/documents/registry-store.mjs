import './document-register.mjs';
import './pdf-review.mjs';
import { sha256Hex } from '../sha256.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';

const L = globalThis.EDWallLinks;
const digest = data => sha256Hex(JSON.stringify(data));
const printable = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF]/gu, ' ');
const label = value => printable(value).replace(/[\r\n\t]/g, ' ');
const projectChanged = () => new TagSetError(409, 'Document register changed. Reopen the register before saving.');

// Source identities do not depend on block rowids, which can change during reindexing.
export function occurrence(doc, code, block, offset, fragment, source = '') {
  return {
    id: '3D:mention:' + digest([doc.name,doc.checksum,doc.revision,code,block.ordinal,offset,source]),
    module:'3D', origin:'mention', tag:code, document:doc.name, revision:String(doc.revision),
    sha256:doc.checksum, page:block.page, locator:block.page ? String(block.page) : label(block.label), fragment:printable(fragment),
    at:doc.imported_at, note:source
  };
}

function nativeEvents(db) {
  const mentions = db.prepare(
    'SELECT d.name,d.revision,d.checksum,d.imported_at,m.code,m.excerpt,m.page,m.location AS label,' +
    'b.ordinal,m.char_start AS offset FROM document_tag_mentions m ' +
    'JOIN project_documents d ON m.document_id=d.id LEFT JOIN document_blocks b ON m.block_id=b.id ' +
    'ORDER BY m.document_id,m.rowid LIMIT 150001').all();
  if (mentions.length > 150000) throw new TagSetError(413, 'The document register exceeds 150,000 events.');
  const links = db.prepare(
    'SELECT d.name,d.revision,d.checksum,l.id,l.subject_id AS tag,b.label,b.page,' +
    'l.created_at AS at,l.note,l.author FROM document_links l ' +
    'JOIN project_documents d ON d.id=l.document_id LEFT JOIN document_blocks b ON b.id=l.block_id ' +
    "WHERE l.subject_type='tag' ORDER BY l.id LIMIT 150001").all();
  return [
    ...mentions.map(m => occurrence(m,m.code,m,m.offset,m.excerpt)),
    ...links.map(m => ({
      id:'3D:manual:' + digest([m.name,m.checksum,m.tag,m.id,m.at]),
      module:'3D', origin:'manual', tag:m.tag, document:m.name, revision:String(m.revision),
      sha256:m.checksum, page:m.page, locator:m.page ? String(m.page) : label(m.label), at:m.at,
      note:printable(m.note), author:label(m.author)
    }))
  ];
}

// The project database owns the append-only register. Native links remain available
// in their original tables, including those from earlier versions of EDWall.
function projectKey(db, fallback) {
  return db.prepare("SELECT json_extract(payload,'$.project') AS name FROM document_link_register " +
    "UNION ALL SELECT json_extract(payload,'$.project') FROM document_pdf_review LIMIT 1").get()?.name || fallback;
}

export function readReview(db, projectName) {
  const project = projectKey(db, projectName);
  const saved = db.prepare('SELECT payload FROM document_pdf_review WHERE id=1').get();
  const report = saved ? JSON.parse(saved.payload) : null;
  if (report) globalThis.EDWallPDF.validate(report);
  return {project, report, version:digest([project,report])};
}

export function writeReview(db, projectName, body) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = readReview(db,projectName);
    if (body?.version !== current.version) throw projectChanged();
    try {
      globalThis.EDWallPDF.validate(body.report);
      if (body.report.project !== current.project) throw new Error();
    } catch {
      throw new TagSetError(400, 'Verify the project and PDF review.');
    }
    db.prepare('INSERT INTO document_pdf_review(id,payload) VALUES (1,?) ' +
      'ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(JSON.stringify(body.report));
    db.exec('COMMIT');
    return {project:current.project,report:body.report,version:digest([current.project,body.report])};
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function readRegister(db, projectName) {
  const existing = db.prepare('SELECT payload FROM document_link_register WHERE id=1').get();
  const saved = existing ? L.validate(JSON.parse(existing.payload)) : L.empty(projectKey(db,projectName));
  const documents = db.prepare('SELECT id,name,revision,checksum FROM project_documents ORDER BY id').all();
  const registry = L.addMany(saved, nativeEvents(db));
  return {registry, documents, version:digest([registry, documents])};
}

export function writeRegister(db, projectName, body) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = readRegister(db, projectName);
    if (body?.version !== current.version) throw projectChanged();
    let merged;
    try {
      merged = L.merge(current.registry, body.registry);
    } catch {
      throw new TagSetError(400, 'Verify the register project, links and history.');
    }
    db.prepare('INSERT INTO document_link_register(id,payload) VALUES (1,?) ' +
      'ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(JSON.stringify(merged));
    db.exec('COMMIT');
    return {registry:merged, documents:current.documents, version:digest([merged,current.documents])};
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
