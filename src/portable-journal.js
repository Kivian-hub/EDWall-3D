import { inspectTransfer, parseTransferFile } from '../core/exchange/packet-review.mjs';

// Local notes and file receipts belong to the project, never to a server
// session. Old projects stay unchanged until the first explicit write.
const statements = new WeakMap();
function query(db, sql) {
  if (!statements.has(db)) statements.set(db, new Map());
  const cache = statements.get(db);
  if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
  return cache.get(sql);
}

function exists(db) {
  return !!query(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='portable_journal'").get();
}

function append(db, kind, record, packet = null) {
  if (!exists(db)) db.exec('CREATE TABLE portable_journal (' +
    'seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, record TEXT NOT NULL, packet TEXT)');
  query(db, 'INSERT INTO portable_journal(kind, record, packet) VALUES(?,?,?)')
    .run(kind, JSON.stringify(record), packet);
}

function ensure(condition, code = 'INVALID_INPUT') {
  if (!condition) throw Object.assign(new Error(code), { code });
}

function required(value, max) {
  ensure(typeof value === 'string' && value.trim().length && value.length <= max);
  return value.trim();
}

export function listEntries(db) {
  if (!exists(db)) return [];
  return query(db, 'SELECT seq, kind, record FROM portable_journal ORDER BY seq DESC').all()
    .map(({ seq, kind, record }) => ({ ...JSON.parse(record), seq, entry: kind }));
}

export function propose(db, { title, author }) {
  append(db, 'proposal', {
    title: required(title, 240), createdBy: required(author, 100),
    createdAt: new Date().toISOString(), status: 'pending'
  });
}

export function decide(db, seq, { status, author, reason }) {
  ensure(status === 'approved' || status === 'rejected');
  const row = query(db, "SELECT record FROM portable_journal WHERE seq=? AND kind='proposal'").get(seq);
  ensure(row, 'STALE_REVISION');
  const previous = JSON.parse(row.record);
  ensure(previous.status === 'pending', 'STALE_REVISION');
  const result = {
    ...previous, status, decidedBy: required(author, 100),
    decidedAt: new Date().toISOString(), decisionReason: required(reason, 1000)
  };
  const change = query(db, 'UPDATE portable_journal SET record=? WHERE seq=? AND record=?')
    .run(JSON.stringify(result), seq, row.record);
  ensure(change.changes === 1, 'STALE_REVISION');
}

export function recordHandoff(db, { direction, sha256, count, standard }) {
  ensure(['inbound', 'outbound'].includes(direction) && /^[a-f0-9]{64}$/.test(sha256) &&
    Number.isSafeInteger(count) && count > 0 && count <= 100000);
  append(db, 'handoff', {
    direction, sha256, count, recordedAt: new Date().toISOString(),
    standard: standard ? { project: required(standard.project, 240), revision: required(standard.revision, 240) } : null
  });
}

// The preview retains the original packet privately. A stale review or an
// attempt to apply it to another open project cannot insert a receipt.
export function previewTransfer(db, projectId, bytes) {
  const packet = parseTransferFile(bytes);
  const prior = listEntries(db).filter(r => r.entry === 'packet');
  const { candidate, known, m, direction } = inspectTransfer(packet, projectId, {
    byId: (id, rev) => prior.find(r => r.packageId === id && r.revision === rev),
    snapshot: sha => prior.find(r => r.purpose === 'E10' && r.sha256 === sha)
  });
  ensure(!prior.length || prior[0].scope === m.scope, 'PROJECT_MISMATCH');
  const record = { ...candidate, scope: m.scope, direction, training: true, synthetic: true, activated: false };
  const expires = Date.now() + 15 * 60 * 1000;
  return {
    preview: structuredClone(record), duplicate: !!known,
    register(current) {
      ensure(db === current && Date.now() < expires, 'STALE_REVISION');
      if (known) return false;
      const latest = listEntries(db).find(r => r.entry === 'packet');
      ensure(latest?.seq === prior[0]?.seq, 'STALE_REVISION');
      append(db, 'packet', { ...record, receiptId: crypto.randomUUID(), recordedAt: new Date().toISOString() },
        JSON.stringify(packet));
      return true;
    }
  };
}

export function readPacket(db, seq) {
  const row = query(db, "SELECT packet FROM portable_journal WHERE seq=? AND kind='packet'").get(seq);
  ensure(row?.packet, 'STALE_REVISION');
  return new TextEncoder().encode(row.packet);
}
