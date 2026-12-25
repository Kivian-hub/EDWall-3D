import { createHash } from 'node:crypto';

/** Stable optimistic-concurrency token for an editable JSON resource. */
export function editVersion(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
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
