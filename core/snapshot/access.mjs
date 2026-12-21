// Shared snapshot access policy for hosted /r/<snapshotId>/<revision>/ resources.
// Pure module: no Node or DOM APIs. The server resolves the authenticated
// principal and passes it to authorizeSnapshotAccess together with the exact
// snapshot id and revision addressed by the request.
import { validateSnapshotId } from './manifest.mjs';

export const SNAPSHOT_ACCESS_SCHEMA = 1;

const PROJECT_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PRINCIPAL_PATTERN = /^[a-z0-9][a-z0-9._@+-]{0,127}$/;

export class SnapshotAccessPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SnapshotAccessPolicyError';
    this.code = 'SNAPSHOT_ACCESS_POLICY_INVALID';
  }
}

function invalid(message) {
  throw new SnapshotAccessPolicyError(message);
}

function validateExpiry(value, label) {
  if (value === null) return null;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    invalid('Snapshot access grant ' + label + ' must have an ISO expiresAt timestamp or null.');
  }
  return new Date(Date.parse(value)).toISOString();
}

// Parse and validate the policy until first error; any malformed policy must
// fail closed and never fall back to anonymous access.
export function parseSnapshotAccessPolicy(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Snapshot access policy must be a JSON object.');
  if (value.version !== SNAPSHOT_ACCESS_SCHEMA) invalid('Unsupported snapshot access policy version.');
  const localOwner = value.localOwner ?? 'deny';
  if (localOwner !== 'allow' && localOwner !== 'deny') invalid('Snapshot access localOwner must be "allow" or "deny".');
  if (!value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects)) {
    invalid('Snapshot access policy projects must be an object.');
  }
  const projects = {};
  const snapshotProjects = new Map();
  for (const [projectId, snapshotIds] of Object.entries(value.projects)) {
    if (!PROJECT_PATTERN.test(projectId)) invalid('Invalid snapshot access project id: ' + projectId);
    if (!Array.isArray(snapshotIds)) invalid('Snapshot access project ' + projectId + ' must list snapshot ids.');
    const ids = [];
    for (const item of snapshotIds) {
      let snapshotId;
      try { snapshotId = validateSnapshotId(item); }
      catch { invalid('Snapshot access project ' + projectId + ' contains an invalid snapshot id.'); }
      if (ids.includes(snapshotId)) invalid('Snapshot access project ' + projectId + ' lists snapshot ' + snapshotId + ' twice.');
      if (snapshotProjects.has(snapshotId)) invalid('Snapshot ' + snapshotId + ' belongs to more than one snapshot access project.');
      ids.push(snapshotId);
      snapshotProjects.set(snapshotId, projectId);
    }
    projects[projectId] = ids;
  }
  if (!value.users || typeof value.users !== 'object' || Array.isArray(value.users)) {
    invalid('Snapshot access policy users must be an object.');
  }
  const users = {};
  for (const [rawPrincipal, entry] of Object.entries(value.users)) {
    const principal = rawPrincipal.toLowerCase();
    if (!PRINCIPAL_PATTERN.test(principal)) invalid('Invalid snapshot access principal: ' + rawPrincipal);
    if (users[principal]) invalid('Snapshot access principal is duplicated: ' + rawPrincipal);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Array.isArray(entry.grants)) {
      invalid('Snapshot access user ' + rawPrincipal + ' must have a grants array.');
    }
    const grants = entry.grants.map((grant, index) => {
      const label = rawPrincipal + '[' + index + ']';
      if (!grant || typeof grant !== 'object' || Array.isArray(grant)) invalid('Snapshot access grant ' + label + ' must be an object.');
      if (!Object.hasOwn(projects, grant.project)) invalid('Snapshot access grant ' + label + ' references an unknown project.');
      let snapshotId;
      try { snapshotId = validateSnapshotId(grant.snapshotId); }
      catch { invalid('Snapshot access grant ' + label + ' has an invalid snapshot id.'); }
      if (!projects[grant.project].includes(snapshotId)) {
        invalid('Snapshot access grant ' + label + ' snapshot is not registered under its project.');
      }
      if (!Array.isArray(grant.revisions) || !grant.revisions.length) invalid('Snapshot access grant ' + label + ' must list revisions.');
      const revisions = [];
      for (const revision of grant.revisions) {
        if (!Number.isSafeInteger(revision) || revision < 1) invalid('Snapshot access grant ' + label + ' has an invalid revision.');
        if (revisions.includes(revision)) invalid('Snapshot access grant ' + label + ' lists revision ' + revision + ' twice.');
        revisions.push(revision);
      }
      return {
        project: grant.project,
        snapshotId,
        revisions: revisions.sort((a, b) => a - b),
        expiresAt: validateExpiry(grant.expiresAt ?? null, label)
      };
    });
    users[principal] = { grants };
  }
  return { version: SNAPSHOT_ACCESS_SCHEMA, localOwner, projects, users };
}

export function resolveSnapshotProject(policy, snapshotId) {
  for (const [projectId, snapshotIds] of Object.entries(policy.projects)) {
    if (snapshotIds.includes(snapshotId)) return projectId;
  }
  return null;
}

// Authorize one exact snapshot resource. Every condition is checked:
// principal, project membership, snapshot id, revision and expiry.
export function authorizeSnapshotAccess(policy, { user, snapshotId, revision, now = Date.now() } = {}) {
  if (!policy || typeof policy !== 'object') return { allowed: false, reason: 'policy' };
  if (typeof user !== 'string' || !user.trim()) return { allowed: false, reason: 'user' };
  let validSnapshot;
  try { validSnapshot = validateSnapshotId(snapshotId); }
  catch { return { allowed: false, reason: 'snapshot' }; }
  if (!Number.isSafeInteger(revision) || revision < 1) return { allowed: false, reason: 'revision' };
  const project = resolveSnapshotProject(policy, validSnapshot);
  if (!project) return { allowed: false, reason: 'project' };
  const principal = user.trim().toLowerCase();
  const entry = policy.users[principal];
  if (!entry) return { allowed: false, reason: 'user', project };
  const matches = entry.grants.filter(grant =>
    grant.project === project && grant.snapshotId === validSnapshot && grant.revisions.includes(revision));
  if (!matches.length) return { allowed: false, reason: 'grant', project, principal };
  let expired = false;
  for (const grant of matches) {
    if (grant.expiresAt === null) return { allowed: true, project, principal, grant };
    if (now < Date.parse(grant.expiresAt)) return { allowed: true, project, principal, grant };
    expired = true;
  }
  return { allowed: false, reason: expired ? 'expired' : 'grant', project, principal };
}
