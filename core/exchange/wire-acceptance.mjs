// Minimal 3D recipient boundary for the EDWall 0.1.0 Audit wire packages (E11-E13).
// It mirrors the relevant Contracts 0.1.0 rules and adds the recipient receipt ledger.
// This is a structural/training acceptance slice, not an activation or business decision.
import { createHash } from 'node:crypto';

export const WIRE_PROTOCOL_VERSION = '0.1.0';
export const WIRE_PROFILE_VERSION = '0.1.0';
export const WIRE_RECIPIENT = '3D';
export const WIRE_PURPOSES = Object.freeze({
  E10: Object.freeze({ kind: 'model-facts', producer: 'edwall-3d' }),
  E11: Object.freeze({ kind: 'observations', producer: 'edwall-audit' }),
  E12: Object.freeze({ kind: 'validated', producer: 'edwall-audit' }),
  E13: Object.freeze({ kind: 'quality', producer: 'edwall-audit' }),
  E14: Object.freeze({ kind: 'links', producer: 'edwall-3d' }),
  E15: Object.freeze({ kind: 'finding', producer: 'edwall-3d' }),
});

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const SHA = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const PAYLOAD_PATH = 'data/payload.json';
const MANIFEST_FIELDS = ['schemaVersion', 'payloadVersion', 'kind', 'producer', 'profileVersion', 'purpose',
  'projectId', 'packageId', 'revision', 'createdAt', 'scope', 'inputs', 'files', 'completeness',
  'limitations', 'synthetic'];
const INPUT_FIELDS = ['projectId', 'packageId', 'revision', 'kind', 'manifestSha256'];
const FILE_FIELDS = ['path', 'bytes', 'sha256'];
const PAYLOAD_FIELDS = Object.freeze({
  'model-facts': ['modelRevision', 'snapshot', 'objects'],
  observations: ['sourceRevisions', 'observations'],
  validated: ['values', 'links'],
  quality: ['ruleRevision', 'coverage', 'findings'],
  links: ['snapshot', 'links'],
  finding: ['subjectId', 'actorId', 'reason', 'status'],
});
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export class WireAcceptanceError extends Error {
  constructor(code, locator, expected) {
    super(code + ' at ' + locator + ': expected ' + expected);
    this.name = 'WireAcceptanceError';
    this.code = code;
    this.locator = locator;
    this.expected = expected;
    this.retryable = code === 'REVISION_UNAVAILABLE' || code === 'STALE_REVISION';
  }
}

function assert(ok, locator, expected, code = 'INVALID_PACKAGE') {
  if (!ok) throw new WireAcceptanceError(code, locator, expected);
}
function exactObject(value, fields, at) {
  assert(isObject(value) && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)),
    at, 'required fields');
  return value;
}
function text(value) { return typeof value === 'string' && value.trim().length > 0; }

function checkInputReference(input, at) {
  exactObject(input, INPUT_FIELDS, at);
  for (const key of ['projectId', 'packageId', 'revision', 'kind']) {
    assert(typeof input[key] === 'string' && ID.test(input[key]), at + '.' + key, 'exact identifier');
  }
  assert(typeof input.manifestSha256 === 'string' && SHA.test(input.manifestSha256), at + '.manifestSha256', 'SHA-256');
  return input;
}

function checkValidatedProjection(manifest, data) {
  const parents = new Map(manifest.inputs.map(item => [item.packageId + '\u0000' + item.revision, item]));
  assert([...parents.values()].some(item => item.kind === 'standard') &&
    [...parents.values()].some(item => item.kind === 'observations'),
    'projection.inputs', 'standard and observations');
  for (const collection of ['values', 'links']) {
    assert(Array.isArray(data[collection]), 'projection.' + collection, 'array');
    const seen = new Set();
    for (let index = 0; index < data[collection].length; index++) {
      const row = data[collection][index];
      const at = 'projection.' + collection + '[' + index + ']';
      const fields = collection === 'values'
        ? ['objectId', 'classId', 'propertyId', 'raw', 'value', 'unit', 'status', 'decisionId', 'evidence']
        : ['objectId', 'classId', 'relationId', 'targetId', 'status', 'decisionId', 'evidence'];
      exactObject(row, fields, at);
      assert(typeof row.objectId === 'string' && ID.test(row.objectId) && typeof row.classId === 'string' && ID.test(row.classId),
        at, 'object and class identifiers');
      assert(row.status === 'checked' || row.status === 'agreed', at + '.status', 'checked or agreed');
      if (row.status === 'agreed') {
        assert(typeof row.decisionId === 'string' && ID.test(row.decisionId), at + '.decisionId', 'agreement decision');
      } else {
        assert(row.decisionId === null, at + '.decisionId', 'null for checked');
      }
      exactObject(row.evidence, ['inputId', 'inputRevision', 'fileSha256', 'locator'], at + '.evidence');
      const evidence = row.evidence;
      assert(typeof evidence.inputId === 'string' && typeof evidence.inputRevision === 'string' &&
        parents.has(evidence.inputId + '\u0000' + evidence.inputRevision), at + '.evidence', 'pinned input');
      assert(typeof evidence.fileSha256 === 'string' && SHA.test(evidence.fileSha256) && text(evidence.locator),
        at + '.evidence', 'source locator');
      let key;
      if (collection === 'values') {
        assert(typeof row.propertyId === 'string' && ID.test(row.propertyId) && typeof row.raw === 'string' &&
          typeof row.value === 'string' && (row.unit === null || text(row.unit)), at, 'source text and typed projection');
        key = JSON.stringify([row.objectId, row.propertyId]);
      } else {
        assert(typeof row.relationId === 'string' && ID.test(row.relationId) && typeof row.targetId === 'string' &&
          ID.test(row.targetId), at, 'link identifiers');
        key = JSON.stringify([row.objectId, row.relationId, row.targetId]);
      }
      assert(!seen.has(key), at, 'unique projection key');
      seen.add(key);
    }
  }
}

function checkQualityCoverage(data) {
  assert(typeof data.ruleRevision === 'string' && ID.test(data.ruleRevision), 'payload.ruleRevision', 'identifier');
  assert(isObject(data.coverage), 'payload.coverage', 'object');
  assert(Array.isArray(data.findings), 'payload.findings', 'array');
  if (Object.hasOwn(data.coverage, 'total')) {
    assert(data.coverage.total === data.findings.length, 'payload.coverage.total', 'matches findings length',
      'QUALITY_COVERAGE_MISMATCH');
  }
  if (Object.hasOwn(data.coverage, 'blocking')) {
    assert(data.coverage.blocking === data.findings.filter(item => item?.blocking === true).length,
      'payload.coverage.blocking', 'matches blocking findings count', 'QUALITY_COVERAGE_MISMATCH');
  }
}

function checkModelFacts(data) {
  assert(typeof data.modelRevision === 'string' && ID.test(data.modelRevision), 'payload.modelRevision', 'identifier');
  assert(isObject(data.snapshot), 'payload.snapshot', 'object');
  assert(Array.isArray(data.objects), 'payload.objects', 'array');
  if (Object.hasOwn(data.snapshot, 'modelRevision')) {
    assert(data.snapshot.modelRevision === data.modelRevision, 'payload.snapshot.modelRevision', 'matches modelRevision', 'SNAPSHOT_MISMATCH');
  }
  if (Object.hasOwn(data.snapshot, 'elementCount')) {
    assert(data.snapshot.elementCount === data.objects.length, 'payload.snapshot.elementCount', 'matches objects length', 'SNAPSHOT_COUNT_MISMATCH');
  }
}

const LINK_STATUSES = new Set(['candidate', 'confirmed', 'rejected']);

function checkLinksPayload(data) {
  assert(isObject(data.snapshot), 'payload.snapshot', 'object');
  assert(Array.isArray(data.links), 'payload.links', 'array');
  assert(typeof data.snapshot.snapshotSha256 === 'string' && SHA.test(data.snapshot.snapshotSha256),
    'payload.snapshot.snapshotSha256', 'SHA-256 of an accepted model-facts manifest');
  assert(typeof data.snapshot.modelRevision === 'string' && ID.test(data.snapshot.modelRevision),
    'payload.snapshot.modelRevision', 'identifier');
  for (let index = 0; index < data.links.length; index++) {
    const row = data.links[index];
    const at = 'payload.links[' + index + ']';
    assert(isObject(row), at, 'object');
    assert(typeof row.objectId === 'string' && ID.test(row.objectId), at + '.objectId', 'identifier');
    assert(typeof row.elementId === 'string' && ID.test(row.elementId), at + '.elementId', 'identifier');
    assert(LINK_STATUSES.has(row.status), at + '.status', 'candidate, confirmed, or rejected');
    assert(typeof row.actorId === 'string' && ID.test(row.actorId), at + '.actorId', 'identifier');
    assert(text(row.reason), at + '.reason', 'non-empty text');
  }
}

function checkFindingPayload(data) {
  assert(typeof data.subjectId === 'string' && ID.test(data.subjectId), 'payload.subjectId', 'identifier');
  assert(typeof data.actorId === 'string' && ID.test(data.actorId), 'payload.actorId', 'identifier');
  assert(text(data.reason), 'payload.reason', 'non-empty text');
  assert(text(data.status), 'payload.status', 'non-empty text');
}

export function summarizeWirePayload(purpose, payload) {
  if (purpose === 'E11') {
    const statuses = {};
    for (const item of payload.observations) {
      const status = typeof item?.status === 'string' ? item.status : 'unspecified';
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
    return { sourceRevisions: payload.sourceRevisions.length, observations: payload.observations.length, statuses };
  }
  if (purpose === 'E12') {
    const count = rows => rows.reduce((result, row) => { result[row.status] = (result[row.status] ?? 0) + 1; return result; }, {});
    return { values: payload.values.length, links: payload.links.length, valueStatuses: count(payload.values), linkStatuses: count(payload.links) };
  }
  if (purpose === 'E13') {
    return { ruleRevision: payload.ruleRevision, coverage: payload.coverage, findings: payload.findings.length };
  }
  if (purpose === 'E10') {
    return { modelRevision: payload.modelRevision, elements: payload.objects.length, snapshot: payload.snapshot };
  }
  if (purpose === 'E14') {
    const statuses = {};
    for (const row of payload.links) {
      const status = typeof row?.status === 'string' ? row.status : 'unspecified';
      statuses[status] = (statuses[status] ?? 0) + 1;
    }
    return { links: payload.links.length, statuses, modelRevision: payload.snapshot.modelRevision,
      snapshotSha256: payload.snapshot.snapshotSha256 };
  }
  if (purpose === 'E15') {
    return { subjectId: payload.subjectId, actorId: payload.actorId, status: payload.status };
  }
  return null;
}

export function inspectWirePackage(manifestBytes, providedFiles, { projectId, purpose, training = false } = {}) {
  assert(manifestBytes instanceof Uint8Array, 'manifest', 'raw bytes');
  const profile = WIRE_PURPOSES[purpose];
  assert(profile !== undefined, 'manifest.purpose', 'registered 3D purpose (E10-E15)', 'UNSUPPORTED_SCHEMA');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)); }
  catch { assert(false, 'manifest', 'UTF-8 JSON'); }
  exactObject(manifest, MANIFEST_FIELDS, 'manifest');
  assert(manifest.schemaVersion === WIRE_PROTOCOL_VERSION, 'manifest.schemaVersion', 'supported EDWall envelope', 'UNSUPPORTED_SCHEMA');
  assert(manifest.payloadVersion === WIRE_PROTOCOL_VERSION, 'manifest.payloadVersion', 'supported payload', 'UNSUPPORTED_SCHEMA');
  for (const key of ['kind', 'producer', 'profileVersion', 'purpose', 'projectId', 'packageId', 'revision']) {
    assert(typeof manifest[key] === 'string' && ID.test(manifest[key]), 'manifest.' + key, 'exact identifier');
  }
  assert(manifest.purpose === purpose, 'manifest.purpose', 'recipient selected purpose', 'PROFILE_MISMATCH');
  assert(manifest.kind === profile.kind, 'manifest.kind', 'registered profile kind for ' + purpose, 'PROFILE_MISMATCH');
  assert(manifest.producer === profile.producer, 'manifest.producer', 'registered profile producer', 'PROFILE_MISMATCH');
  assert(manifest.profileVersion === WIRE_PROFILE_VERSION, 'manifest.profileVersion', 'recipient selected profile version', 'PROFILE_MISMATCH');
  assert(manifest.projectId === projectId, 'manifest.projectId', 'same project', 'PROJECT_MISMATCH');
  assert(typeof manifest.synthetic === 'boolean', 'manifest.synthetic', 'boolean');
  assert(!manifest.synthetic || training, 'manifest.synthetic', 'explicit test mode', 'ACCESS_DENIED');
  assert(text(manifest.scope), 'manifest.scope', 'non-empty text');
  assert(typeof manifest.createdAt === 'string' && UTC.test(manifest.createdAt) &&
    !Number.isNaN(Date.parse(manifest.createdAt)), 'manifest.createdAt', 'UTC seconds');
  assert(manifest.completeness === 'complete', 'manifest.completeness', 'complete for this minimal receiving slice', 'INCOMPLETE_PACKAGE');
  assert(Array.isArray(manifest.limitations) && manifest.limitations.every(text) &&
    new Set(manifest.limitations).size === manifest.limitations.length, 'manifest.limitations', 'unique text list');
  assert(Array.isArray(manifest.inputs), 'manifest.inputs', 'array');
  const inputIds = new Set();
  for (let index = 0; index < manifest.inputs.length; index++) {
    const input = checkInputReference(manifest.inputs[index], 'manifest.inputs[' + index + ']');
    assert(input.projectId === manifest.projectId, 'manifest.inputs', 'same project', 'PROJECT_MISMATCH');
    const inputId = input.packageId + '\u0000' + input.revision;
    assert(!inputIds.has(inputId), 'manifest.inputs', 'unique parent identity');
    inputIds.add(inputId);
  }
  const files = providedFiles instanceof Map ? providedFiles : new Map(Object.entries(providedFiles ?? {}));
  assert(Array.isArray(manifest.files) && manifest.files.length > 0, 'manifest.files', 'listed files');
  const listed = new Set();
  for (let index = 0; index < manifest.files.length; index++) {
    const entry = manifest.files[index];
    const at = 'manifest.files[' + index + ']';
    exactObject(entry, FILE_FIELDS, at);
    assert(typeof entry.path === 'string' && entry.path.startsWith('data/') && !entry.path.split('/').includes('..') &&
      !entry.path.includes('\\'), at + '.path', 'safe data/ path');
    assert(!listed.has(entry.path.toLowerCase()), 'manifest.files', 'unique paths');
    listed.add(entry.path.toLowerCase());
    assert(Number.isSafeInteger(entry.bytes) && entry.bytes >= 0, at + '.bytes', 'byte length');
    assert(typeof entry.sha256 === 'string' && SHA.test(entry.sha256), at + '.sha256', 'SHA-256');
    const content = files.get(entry.path);
    assert(content instanceof Uint8Array, at + '.path', 'provided attachment');
    assert(content.byteLength === entry.bytes && sha256(content) === entry.sha256, 'manifest.files',
      'matching byte count and SHA-256', 'DIGEST_MISMATCH');
  }
  assert(files.size === listed.size && [...files.keys()].every(path => listed.has(path.toLowerCase())),
    'manifest.files', 'exact inventory');
  assert(listed.has(PAYLOAD_PATH.toLowerCase()), 'manifest.files', 'data/payload.json is listed');
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get(PAYLOAD_PATH))); }
  catch { assert(false, 'payload', 'UTF-8 JSON'); }
  exactObject(payload, PAYLOAD_FIELDS[profile.kind], 'payload');
  if (profile.kind === 'observations') {
    assert(Array.isArray(payload.sourceRevisions) && payload.sourceRevisions.length > 0, 'payload.sourceRevisions', 'non-empty array');
    assert(Array.isArray(payload.observations), 'payload.observations', 'array');
  } else if (profile.kind === 'validated') {
    checkValidatedProjection(manifest, payload);
  } else if (profile.kind === 'quality') {
    checkQualityCoverage(payload);
  } else if (profile.kind === 'model-facts') {
    checkModelFacts(payload);
  } else if (profile.kind === 'links') {
    checkLinksPayload(payload);
  } else if (profile.kind === 'finding') {
    checkFindingPayload(payload);
  }
  const manifestSha256 = sha256(manifestBytes);
  return {
    projectId: manifest.projectId, packageId: manifest.packageId, revision: manifest.revision,
    kind: manifest.kind, purpose: manifest.purpose, profileVersion: manifest.profileVersion,
    manifestSha256, payloadSha256: sha256(files.get(PAYLOAD_PATH)), synthetic: manifest.synthetic,
    inputs: manifest.inputs.map(item => ({ ...item })), limitations: [...manifest.limitations],
    summary: summarizeWirePayload(purpose, payload),
  };
}

const receiptIdentity = reference => reference.projectId + '/' + reference.packageId + '/' + reference.revision;

export class WireReceiptLedger {
  constructor(state = null) {
    const initial = state ? structuredClone(state) : { schemaVersion: WIRE_PROTOCOL_VERSION, recipient: WIRE_RECIPIENT, receipts: {}, conflicts: [] };
    this.state = { schemaVersion: initial.schemaVersion ?? WIRE_PROTOCOL_VERSION, recipient: WIRE_RECIPIENT,
      receipts: initial.receipts ?? {}, conflicts: initial.conflicts ?? [], superseded: initial.superseded ?? [] };
  }
  static fromJSON(textValue) { return new WireReceiptLedger(JSON.parse(textValue)); }
  toJSON() { return this.state; }
  entries() { return Object.values(this.state.receipts); }
  get(projectId, packageId, revision) { return this.state.receipts[projectId + '/' + packageId + '/' + revision] ?? null; }
  accept(manifestBytes, files, { purpose, projectId, training = false, now = new Date().toISOString(), resolvedReferences = [] } = {}) {
    const checked = inspectWirePackage(manifestBytes, files, { projectId, purpose, training });
    const key = receiptIdentity(checked);
    const known = this.state.receipts[key];
    if (known) {
      if (known.sha256 === checked.manifestSha256) return { outcome: 'replayed', receipt: known };
      const rejected = {
        receiptId: '3d-wire-conflict-' + sha256(Buffer.from(key + '\u0000' + checked.manifestSha256)).slice(0, 20),
        protocolVersion: WIRE_PROTOCOL_VERSION, recipient: WIRE_RECIPIENT, recipientId: 'EDWall-3D',
        projectId: checked.projectId, packageId: checked.packageId, revision: checked.revision,
        sha: checked.manifestSha256, sha256: checked.manifestSha256, manifestSha256: checked.manifestSha256,
        result: 'rejected', code: 'IDENTITY_CONFLICT', locator: 'identity',
        expected: { manifestSha256: known.sha256, receiptId: known.receiptId },
        acceptedReceiptId: known.receiptId, retryable: false,
        reason: 'same projectId/packageId/revision already accepted with different manifest bytes',
        recordedAt: now,
      };
      this.state.conflicts.push({ ...rejected });
      return { outcome: 'conflict', receipt: rejected };
    }
    if (checked.purpose === 'E14') {
      const source = Object.values(this.state.receipts).find(receipt =>
        receipt.purpose === 'E10' && receipt.sha256 === checked.summary.snapshotSha256);
      if (!source) throw new WireAcceptanceError('REVISION_UNAVAILABLE', 'payload.snapshot.snapshotSha256',
        'accepted E10 model-facts manifest in the recipient ledger');
    }
    const unresolvedInputs = [];
    const matchedInputs = [];
    const externallyResolvedInputs = [];
    for (const input of checked.inputs) {
      const prior = this.state.receipts[receiptIdentity(input)];
      if (prior && prior.sha256 === input.manifestSha256) { matchedInputs.push({ ...input }); continue; }
      if (prior) throw new WireAcceptanceError('STALE_REVISION', 'package.inputs', 'accepted parent with pinned manifest SHA-256');
      const externallyResolved = resolvedReferences.some(reference =>
        reference.projectId === input.projectId && reference.packageId === input.packageId &&
        reference.revision === input.revision && reference.kind === input.kind &&
        reference.manifestSha256 === input.manifestSha256);
      if (externallyResolved) { matchedInputs.push({ ...input }); externallyResolvedInputs.push({ ...input }); continue; }
      if (input.kind === 'observations') {
        throw new WireAcceptanceError('REVISION_UNAVAILABLE', 'package.inputs', 'available pinned observations parent');
      }
      unresolvedInputs.push({ ...input });
    }
    const receipt = {
      receiptId: '3d-wire-' + sha256(Buffer.from(key + '\u0000' + checked.manifestSha256)).slice(0, 24),
      protocolVersion: WIRE_PROTOCOL_VERSION, recipient: WIRE_RECIPIENT, recipientId: 'EDWall-3D',
      projectId: checked.projectId, packageId: checked.packageId, revision: checked.revision,
      kind: checked.kind, purpose: checked.purpose, profileVersion: checked.profileVersion, profileState: 'draft',
      sha: checked.manifestSha256, sha256: checked.manifestSha256, manifestSha256: checked.manifestSha256,
      payloadSha256: checked.payloadSha256, result: 'accepted',
      acceptance: training ? 'training-structural' : 'structural', training, synthetic: checked.synthetic,
      closure: unresolvedInputs.length ? 'open' : 'complete',
      limitations: [...checked.limitations, ...(unresolvedInputs.length ? ['unresolved pinned inputs: ' +
        unresolvedInputs.map(item => item.packageId + '/' + item.revision).join(', ')] : [])],
      inputs: checked.inputs, matchedInputs, externallyResolvedInputs, unresolvedInputs, summary: checked.summary, recordedAt: now,
    };
    this.state.receipts[key] = receipt;
    return { outcome: 'accepted', receipt };
  }
  supersede(manifestBytes, files, { purpose, projectId, training = false, now = new Date().toISOString(),
    resolvedReferences = [], reason = 'producer reissue' } = {}) {
    const checked = inspectWirePackage(manifestBytes, files, { projectId, purpose, training });
    const key = receiptIdentity(checked);
    const known = this.state.receipts[key];
    if (!known) throw new WireAcceptanceError('REVISION_UNAVAILABLE', 'identity', 'accepted predecessor receipt');
    if (known.sha256 === checked.manifestSha256) return { outcome: 'replayed', receipt: known };
    if (checked.purpose === 'E14') {
      const source = Object.values(this.state.receipts).find(receipt =>
        receipt.purpose === 'E10' && receipt.sha256 === checked.summary.snapshotSha256);
      if (!source) throw new WireAcceptanceError('REVISION_UNAVAILABLE', 'payload.snapshot.snapshotSha256',
        'accepted E10 model-facts manifest in the recipient ledger');
    }
    const unresolvedInputs = [];
    const matchedInputs = [];
    const externallyResolvedInputs = [];
    for (const input of checked.inputs) {
      const prior = this.state.receipts[receiptIdentity(input)];
      if (prior && prior.sha256 === input.manifestSha256) { matchedInputs.push({ ...input }); continue; }
      if (prior) throw new WireAcceptanceError('STALE_REVISION', 'package.inputs', 'accepted parent with pinned manifest SHA-256');
      const externallyResolved = resolvedReferences.some(reference =>
        reference.projectId === input.projectId && reference.packageId === input.packageId &&
        reference.revision === input.revision && reference.kind === input.kind &&
        reference.manifestSha256 === input.manifestSha256);
      if (externallyResolved) { matchedInputs.push({ ...input }); externallyResolvedInputs.push({ ...input }); continue; }
      if (input.kind === 'observations') {
        throw new WireAcceptanceError('REVISION_UNAVAILABLE', 'package.inputs', 'available pinned observations parent');
      }
      unresolvedInputs.push({ ...input });
    }
    const receipt = {
      receiptId: '3d-wire-' + sha256(Buffer.from(key + '\u0000' + checked.manifestSha256)).slice(0, 24),
      protocolVersion: WIRE_PROTOCOL_VERSION, recipient: WIRE_RECIPIENT, recipientId: 'EDWall-3D',
      projectId: checked.projectId, packageId: checked.packageId, revision: checked.revision,
      kind: checked.kind, purpose: checked.purpose, profileVersion: checked.profileVersion, profileState: 'draft',
      sha: checked.manifestSha256, sha256: checked.manifestSha256, manifestSha256: checked.manifestSha256,
      payloadSha256: checked.payloadSha256, result: 'accepted',
      acceptance: training ? 'training-structural' : 'structural', training, synthetic: checked.synthetic,
      closure: unresolvedInputs.length ? 'open' : 'complete',
      supersedes: { receiptId: known.receiptId, manifestSha256: known.sha256, payloadSha256: known.payloadSha256 },
      limitations: [...checked.limitations, ...(unresolvedInputs.length ? ['unresolved pinned inputs: ' +
        unresolvedInputs.map(item => item.packageId + '/' + item.revision).join(', ')] : [])],
      inputs: checked.inputs, matchedInputs, externallyResolvedInputs, unresolvedInputs, summary: checked.summary, recordedAt: now,
    };
    this.state.superseded.push({ receiptId: known.receiptId, manifestSha256: known.sha256,
      payloadSha256: known.payloadSha256, supersededBy: receipt.receiptId, supersededAt: now, reason });
    this.state.receipts[key] = receipt;
    return { outcome: 'superseded', receipt };
  }
}

export function buildE17ModelReleasePayload({
  modelRevision,
  snapshotSha256,
  bindings = [],
  geometrySummary,
  discrepancies = [],
} = {}) {
  assert(typeof modelRevision === 'string' && ID.test(modelRevision), 'modelRelease.modelRevision', 'identifier');
  assert(typeof snapshotSha256 === 'string' && SHA.test(snapshotSha256), 'modelRelease.snapshotSha256', 'SHA-256');
  assert(Array.isArray(bindings), 'modelRelease.bindings', 'array');
  assert(geometrySummary === undefined || isObject(geometrySummary), 'modelRelease.geometrySummary', 'object');
  assert(Array.isArray(discrepancies), 'modelRelease.discrepancies', 'array');

  const objects = [];
  for (let index = 0; index < bindings.length; index++) {
    const row = bindings[index];
    if (!isObject(row) || row.status !== 'confirmed') continue;
    const at = 'modelRelease.bindings[' + index + ']';
    assert(typeof row.objectId === 'string' && ID.test(row.objectId), at + '.objectId', 'identifier');
    assert(typeof row.elementId === 'string' && ID.test(row.elementId), at + '.elementId', 'identifier');
    const entry = { objectId: row.objectId, elementId: row.elementId, status: 'confirmed' };
    if (typeof row.actorId === 'string' && ID.test(row.actorId)) entry.actorId = row.actorId;
    if (text(row.reason)) entry.reason = row.reason;
    objects.push(entry);
  }

  const snapshot = {
    modelRevision,
    snapshotSha256,
    elementCount: objects.length,
    ...(geometrySummary !== undefined ? { geometrySummary: structuredClone(geometrySummary) } : {}),
  };
  const checks = discrepancies.map(item => (isObject(item) ? structuredClone(item) : item));

  return { snapshot, modelRevision, objects, checks };
}

export function buildE31ConflictReviewPayload({
  reviewedInputs,
  observations = [],
  checks = [],
  unreturned = [],
  limitations = [],
  synthetic = true,
  roleSimulated = true,
} = {}) {
  assert(synthetic === true, 'conflictReview.synthetic', 'true (E31 is draft/training-only)', 'ACCESS_DENIED');
  assert(roleSimulated === true, 'conflictReview.roleSimulated', 'true (E31 is draft/training-only)', 'ACCESS_DENIED');
  assert(Array.isArray(reviewedInputs) && reviewedInputs.length > 0, 'conflictReview.reviewedInputs', 'non-empty array');
  assert(Array.isArray(observations), 'conflictReview.observations', 'array');
  assert(Array.isArray(checks), 'conflictReview.checks', 'array');
  assert(Array.isArray(unreturned), 'conflictReview.unreturned', 'array');
  assert(Array.isArray(limitations), 'conflictReview.limitations', 'array');

  const normalizedObservations = observations.map((obs, index) => {
    const at = 'conflictReview.observations[' + index + ']';
    assert(isObject(obs), at, 'object');
    assert(text(obs.originRoot), at + '.originRoot', 'non-empty text');
    assert(typeof obs.derivedFromAudit === 'boolean', at + '.derivedFromAudit', 'boolean');
    assert(typeof obs.countedIndependent === 'boolean', at + '.countedIndependent', 'boolean');
    assert(!(obs.derivedFromAudit === true && obs.countedIndependent === true),
      at + '.countedIndependent', 'false when derivedFromAudit is true');
    return {
      ...structuredClone(obs),
      originRoot: obs.originRoot,
      derivedFromAudit: obs.derivedFromAudit,
      countedIndependent: obs.countedIndependent,
    };
  });

  const normalizedChecks = checks.map((check, index) => {
    const at = 'conflictReview.checks[' + index + ']';
    assert(isObject(check), at, 'object');
    assert(check.adjudicated === false, at + '.adjudicated', 'false (E31 cannot adjudicate conflicts)');
    assert(check.state === 'unresolved', at + '.state', "unresolved (E31 cannot mark conflicts agreed)");
    return {
      ...structuredClone(check),
      adjudicated: false,
      state: 'unresolved',
    };
  });

  return {
    purpose: 'E31',
    synthetic: true,
    roleSimulated: true,
    reviewedInputs: reviewedInputs.map(item => (isObject(item) ? structuredClone(item) : item)),
    observations: normalizedObservations,
    checks: normalizedChecks,
    unreturned: unreturned.map(item => (isObject(item) ? structuredClone(item) : item)),
    limitations: limitations.map(item => (isObject(item) ? structuredClone(item) : item)),
  };
}
