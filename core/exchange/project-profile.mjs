// E04 attachments at the 3D release boundary. The host still has to match the
// entire manifest against the trusted project binding and the Audit decision.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';

const profilePath = 'data/project-profile.json';
const id = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(v);
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const text = v => typeof v === 'string' && Boolean(v.trim());
const assessment = {
  unknownMandatory: 'requires-clarification', zeroApplicable: 'not-applicable', pinProfileInBaseline: true
};

function check(condition) {
  if (!condition) throw Error('MODEL_RELEASE_REFUSED');
}

function shape(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)));
}

function json(bytes) {
  check(bytes instanceof Uint8Array && bytes.length <= 16 * 1024 * 1024);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function pinned(files, path, ref) {
  shape(ref, ['id', 'version', 'sha256']);
  check(id(ref.id) && id(ref.version) && digest(ref.sha256) && Object.hasOwn(files, path));
  const bytes = files[path];
  check(createHash('sha256').update(bytes).digest('hex') === ref.sha256);
  return json(bytes);
}

function expectedPairs(files, paths, rule, profile) {
  const ref = rule.counting.expectedSetRef;
  check(id(ref?.id));
  const path = 'data/expected-pairs/' + ref.id + '.json';
  const data = pinned(files, path, ref);
  shape(data, ['id', 'version', 'projectId', 'scopeId', 'ruleId', 'pairs']);
  check(data.id === ref.id && data.version === ref.version && data.ruleId === rule.id &&
    data.projectId === profile.projectId && data.scopeId === profile.scopeId && Array.isArray(data.pairs));
  const seen = new Set();
  const keys = ['sourceId', 'sourceRevision', 'targetId', 'targetRevision'];
  for (const pair of data.pairs) {
    shape(pair, keys);
    check(keys.every(k => id(pair[k])));
    const key = JSON.stringify(keys.map(k => pair[k]));
    check(!seen.has(key));
    seen.add(key);
  }
  paths.add(path);
}

function validateRule(rule) {
  const endpoints = ['source', 'target'].map(side =>
    Object.hasOwn(rule, side + 'Role') ? side + 'Role' : side + 'ClassId');
  shape(rule, ['id', 'typeId', 'direction', 'mandatory', 'counting', 'applicability', 'requirementRef', ...endpoints]);
  check(id(rule.id) && id(rule.typeId) && endpoints.every(k => id(rule[k])) &&
    rule.direction === 'source-to-target' && typeof rule.mandatory === 'boolean' &&
    (rule.requirementRef === null || text(rule.requirementRef)));
  const a = rule.applicability;
  shape(a, ['state', 'basisRef']);
  // A profile requiring clarification cannot authorize a release.
  check(['applicable', 'not-applicable'].includes(a.state) && text(a.basisRef));
  const c = rule.counting;
  if (c?.mode === 'per-source-object') {
    shape(c, ['mode', 'minimumConfirmed']);
    check(Number.isSafeInteger(c.minimumConfirmed) && c.minimumConfirmed > 0);
  } else {
    shape(c, ['mode', 'expectedSetRef']);
    check(c.mode === 'per-expected-link');
  }
}

export function checkStandardProfile(manifest, files) {
  const data = json(files['data/payload.json']);
  const extended = manifest.profileVersion === '0.3.0';
  check(extended || manifest.profileVersion === '0.2.0');
  shape(data, ['recipient', 'stageId', 'sourcePackageId', 'nativeVersion', 'format', 'publicationSha256',
    'classes', 'documents', 'relations', 'completeness', 'geometry', ...(extended ? ['projectProfile'] : [])]);
  check(data.recipient === 'Handover' && id(data.stageId) && digest(data.sourcePackageId) &&
    digest(data.publicationSha256) && data.nativeVersion === '1.1.0' && ['csv', 'xlsx'].includes(data.format));
  check(['classes','documents','relations','completeness','geometry'].every(key => Array.isArray(data[key])));
  const native = data.format === 'csv' ? 'data/native.zip' : 'data/native.xlsx';
  const paths = new Set(['data/payload.json', native]);
  check(files[native]?.length > 0);
  if (extended) {
    paths.add(profilePath);
    const ref = data.projectProfile;
    const body = pinned(files, profilePath, ref);
    shape(body, ['templateVersion', 'profile', 'relationRules', 'criteria', 'assessment']);
    check(body.templateVersion === '1.0.0' && same(body.assessment, assessment));
    const p = body.profile;
    shape(p, ['id', 'version', 'state', 'projectId', 'stage', 'recipientId', 'scopeId',
      'standardPublicationRef', 'approvedBy', 'decisionRef']);
    check(p.id === ref.id && p.version === ref.version && p.state === 'approved' &&
      text(p.approvedBy) && text(p.decisionRef) && p.projectId === manifest.projectId &&
      p.scopeId === manifest.scope && p.stage === data.stageId && p.recipientId === data.recipient &&
      same(p.standardPublicationRef, { packageId: data.sourcePackageId, revision: manifest.revision,
        sha256: data.publicationSha256 }));
    const remaining = new Set(['data', 'documents', 'relations', 'geometry', 'critical-findings']);
    check(Array.isArray(body.criteria) && Array.isArray(body.relationRules));
    for (const item of body.criteria) {
      shape(item, ['category', 'mandatory', 'criterionRef', 'evidenceRef']);
      check(remaining.delete(item.category) && typeof item.mandatory === 'boolean' &&
        [item.criterionRef, item.evidenceRef].every(v => v === null || text(v)));
    }
    check(remaining.size === 0);
    const rules = new Set();
    for (const rule of body.relationRules) {
      validateRule(rule);
      check(!rules.has(rule.id));
      rules.add(rule.id);
      if (rule.counting.mode === 'per-expected-link') expectedPairs(files, paths, rule, p);
    }
  }
  check(same(paths, new Set(Object.keys(files))));
}
