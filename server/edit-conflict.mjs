import { sha256Hex } from '../core/sha256.mjs';

/** Stable optimistic-concurrency token for an editable JSON resource. */
export function editVersion(value) {
  return sha256Hex(JSON.stringify(value));
}

function ifMatchTokens(value) {
  return String(value || '').split(',').map(part => part.trim().replace(/^W\//, '').replace(/^"|"$/g, '')).filter(Boolean);
}

/** Returns null when allowed, otherwise an HTTP error result for the API layer. */
export function checkEditPrecondition({ ifMatch, version, required = false }) {
  const tokens = ifMatchTokens(ifMatch);
  if (!tokens.length) {
    return required ? { status: 428, json: { code: 'PRECONDITION_REQUIRED', error: 'Send If-Match with the current resource version.', version } } : null;
  }
  if (tokens.includes('*') || tokens.includes(version)) return null;
  return { status: 409, json: { code: 'EDIT_CONFLICT', error: 'The resource changed since it was read. Reload and retry with the current version.', version } };
}

// Take the SQLite writer lock before reading a version or allocating a number.
// The callback is synchronous. A nested request receipt uses its own savepoint.
export function writeCurrent(db, change) {
  if (db.isTransaction) return change();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = change();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
