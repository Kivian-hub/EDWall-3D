import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SnapshotAccessPolicyError,
  authorizeSnapshotAccess,
  parseSnapshotAccessPolicy,
  resolveSnapshotProject
} from '../core/snapshot/access.mjs';

const snapshotId = 'pump-a1b2c3';
const now = Date.parse('2026-12-21T12:00:00.000Z');

function policy(overrides = {}) {
  return {
    version: 1,
    localOwner: 'deny',
    projects: { 'pump-station': [snapshotId], 'other-project': ['other-b2c3d4'] },
    users: {
      'owner@example.invalid': {
        grants: [{ project: 'pump-station', snapshotId, revisions: [1], expiresAt: '2026-12-22T00:00:00.000Z' }]
      },
      'local-owner': {
        grants: [{ project: 'pump-station', snapshotId, revisions: [1, 2], expiresAt: null }]
      },
      'guest@example.invalid': { grants: [] }
    },
    ...overrides
  };
}

test('snapshot access policy validates projects, grants, revisions and expiry', () => {
  const parsed = parseSnapshotAccessPolicy(policy());
  assert.equal(parsed.localOwner, 'deny');
  assert.deepEqual(parsed.projects['pump-station'], [snapshotId]);
  assert.deepEqual(parsed.users['owner@example.invalid'].grants[0], {
    project: 'pump-station',
    snapshotId,
    revisions: [1],
    expiresAt: '2026-12-22T00:00:00.000Z'
  });
  assert.equal(parseSnapshotAccessPolicy(policy({ localOwner: undefined })).localOwner, 'deny');
  assert.equal(resolveSnapshotProject(parsed, snapshotId), 'pump-station');
  assert.equal(resolveSnapshotProject(parsed, 'missing-a1b2c3'), null);

  const invalid = [
    [null, /object/],
    [{ ...policy(), version: 2 }, /version/],
    [policy({ localOwner: 'sometimes' }), /localOwner/],
    [policy({ projects: { 'Bad Project': [snapshotId] } }), /project id/],
    [policy({ projects: { 'pump-station': ['Invalid ID'] } }), /snapshot id/],
    [policy({ projects: { 'pump-station': [snapshotId], 'other-project': [snapshotId] } }), /more than one/],
    [policy({ projects: { 'pump-station': [snapshotId, snapshotId] } }), /twice/],
    [policy({ users: { 'Bad Principal': { grants: [] } } }), /principal/],
    [policy({ users: { 'a@example.invalid': { grants: [] }, 'A@example.invalid': { grants: [] } } }), /duplicated/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'unknown', snapshotId, revisions: [1], expiresAt: null }] } } }), /unknown project/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'pump-station', snapshotId, revisions: [], expiresAt: null }] } } }), /must list revisions/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'pump-station', snapshotId, revisions: [0], expiresAt: null }] } } }), /invalid revision/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'pump-station', snapshotId, revisions: [1, 1], expiresAt: null }] } } }), /twice/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'pump-station', snapshotId, revisions: [1], expiresAt: 'soon' }] } } }), /expiresAt/],
    [policy({ users: { 'a@example.invalid': { grants: [{ project: 'pump-station', snapshotId: 'other-b2c3d4', revisions: [1], expiresAt: null }] } } }), /not registered/],
    [policy({ users: { 'a@example.invalid': {} } }), /grants array/]
  ];
  for (const [value, pattern] of invalid) {
    assert.throws(() => parseSnapshotAccessPolicy(value), (error) =>
      error instanceof SnapshotAccessPolicyError && error.code === 'SNAPSHOT_ACCESS_POLICY_INVALID' && pattern.test(error.message),
    'expected policy rejection: ' + pattern);
  }
});

test('snapshot access authorization checks user, project, revision and expiry', () => {
  const parsed = parseSnapshotAccessPolicy(policy());
  const allowed = authorizeSnapshotAccess(parsed, { user: 'OWNER@example.invalid', snapshotId, revision: 1, now });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.project, 'pump-station');
  assert.equal(allowed.principal, 'owner@example.invalid');

  assert.equal(authorizeSnapshotAccess(parsed, { user: 'guest@example.invalid', snapshotId, revision: 1, now }).reason, 'grant');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'nobody@example.invalid', snapshotId, revision: 1, now }).reason, 'user');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId, revision: 2, now }).reason, 'grant');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId: 'missing-a1b2c3', revision: 1, now }).reason, 'project');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId, revision: 1, now: Date.parse('2026-12-22T00:00:00.000Z') }).reason, 'expired');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'local-owner', snapshotId, revision: 2, now }).allowed, true);
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId, revision: 1, now: Date.parse('2026-12-21T23:59:59.999Z') }).allowed, true);
  assert.equal(authorizeSnapshotAccess(parsed, { user: '', snapshotId, revision: 1, now }).reason, 'user');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId: 'BAD', revision: 1, now }).reason, 'snapshot');
  assert.equal(authorizeSnapshotAccess(parsed, { user: 'owner@example.invalid', snapshotId, revision: 0, now }).reason, 'revision');
});

test('Metabase integration compose pins exact offline images and documents the hosted guard', () => {
  const compose = readFileSync('metabase/docker-compose.example.yml', 'utf8');
  const contract = readFileSync('docs/SNAPSHOT-CONTRACT.md', 'utf8');
  assert.match(compose, /image: metabase\/metabase@sha256:faf37c9998231c5e2d1ec54aa8ecfb7f59c3c432443e248f2a30b7800723d6ba/);
  assert.match(compose, /image: node:24-alpine@sha256:[0-9a-f]{64}/);
  assert.match(compose, /image: caddy:2-alpine@sha256:[0-9a-f]{64}/);
  assert.doesNotMatch(compose, /image: [^\s]+:latest/);
  assert.match(contract, /TECTUM_SNAPSHOT_ACCESS_FILE/);
  assert.match(contract, /SNAPSHOT_ACCESS_DENIED/);
});

test('Superset contract and link template use the pinned common snapshot link without tokens', () => {
  const doc = readFileSync('docs/SUPERSET.md', 'utf8');
  const template = readFileSync('superset/td03-scene-links.sql', 'utf8');
  assert.match(doc, /Superset 6\.0\.0 displayed two revision-pinned scenes/i);
  assert.match(doc, /single trusted user/i);
  assert.match(doc, /Superset identity adapter is not included/i);
  assert.doesNotMatch(doc, /prepared templates and contract only/i);
  assert.match(doc, /TECTUM_VIEWER_PARENT_ORIGINS/);
  assert.match(doc, /TECTUM_SNAPSHOT_ACCESS_FILE/);
  assert.match(template, /\/r\/<SNAPSHOT_ID>\/<REVISION>\/viewer\.html#tag=/);
  assert.doesNotMatch(template, /\blatest\b|access_token/i);
});
