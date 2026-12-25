import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildE17ModelReleasePayload, buildE31ConflictReviewPayload, inspectWirePackage, summarizeWirePayload, WireAcceptanceError, WireReceiptLedger } from '../core/exchange/wire-acceptance.mjs';

const base = resolve(import.meta.dirname, 'fixtures/au8-wire');
const PACKAGES = [
  ['AU8-E11-01', 'E11', '3817365f7dfbd635cff51ca3d56b2389817a4682095e17a0e49d4f4096851c71'],
  ['AU8-E12-01', 'E12', 'b0c44e71877220369efe65391ae6fe2c5ebfec1e11a465578cba3e57b09fb4fa'],
  ['AU8-E13-01', 'E13', 'd70bea65c467c2136f98b9331e1f50d2f2fc1d3787023ca46df92ffbdfc5172b'],
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function load(code, root = base) {
  const dir = resolve(root, code);
  const manifestBytes = readFileSync(resolve(dir, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const files = new Map(manifest.files.map(entry => [entry.path, readFileSync(resolve(dir, 'files', entry.path))]));
  return { manifestBytes, manifest, files };
}
function changedPayload(code, mutate) {
  const { manifestBytes, manifest, files } = load(code);
  const payload = JSON.parse(files.get('data/payload.json').toString('utf8'));
  mutate(payload);
  const payloadBytes = Buffer.from(JSON.stringify(payload));
  const changed = structuredClone(manifest);
  changed.files[0].bytes = payloadBytes.length;
  changed.files[0].sha256 = sha(payloadBytes);
  return { manifestBytes: Buffer.from(JSON.stringify(changed)), files: new Map([['data/payload.json', payloadBytes]]) };
}

test('E11-E13 wire fixtures pass the 3D recipient boundary with exact manifest and payload hashes', () => {
  for (const [code, purpose, expected] of PACKAGES) {
    const { manifestBytes, manifest, files } = load(code);
    const inspected = inspectWirePackage(manifestBytes, files, { projectId: 'PS-01', purpose, training: true });
    assert.equal(inspected.manifestSha256, expected);
    assert.equal(inspected.manifestSha256, sha(manifestBytes));
    assert.equal(inspected.payloadSha256, manifest.files[0].sha256);
    assert.equal(inspected.synthetic, true);
    assert.equal(inspected.purpose, purpose);
    assert.equal(inspected.packageId, code);
    assert.equal(inspected.revision, 'R1');
  }
  assert.throws(() => inspectWirePackage(load('AU8-E11-01').manifestBytes, load('AU8-E11-01').files,
    { projectId: 'PS-01', purpose: 'E11' }), error => error instanceof WireAcceptanceError && error.code === 'ACCESS_DENIED');
});

test('E11 observations keep both disputed alternatives and all source statuses', () => {
  const { manifestBytes, files } = load('AU8-E11-01');
  const summary = inspectWirePackage(manifestBytes, files, { projectId: 'PS-01', purpose: 'E11', training: true }).summary;
  assert.deepEqual(summary.statuses, { disputed: 2, agreed: 2, checked: 1, observed: 1, rejected: 1, candidate: 1 });
  assert.equal(summary.observations, 8);
  assert.equal(summary.sourceRevisions, 2);
  assert.deepEqual(summarizeWirePayload('E11', JSON.parse(files.get('data/payload.json'))).statuses, summary.statuses);
});

test('the receipt ledger accepts E11, then E12 and E13 with closure PASS after the Standard pin is resolved', () => {
  const ledger = new WireReceiptLedger();
  const e11 = ledger.accept(load('AU8-E11-01').manifestBytes, load('AU8-E11-01').files,
    { projectId: 'PS-01', purpose: 'E11', training: true, now: '2026-12-23T20:10:00Z' });
  assert.equal(e11.outcome, 'accepted');
  assert.equal(e11.receipt.result, 'accepted');
  assert.equal(e11.receipt.recipient, '3D');
  assert.equal(e11.receipt.revision, 'R1');
  assert.equal(e11.receipt.sha, PACKAGES[0][2]);
  assert.equal(e11.receipt.closure, 'complete');

  const e12Input = load('AU8-E12-01');
  const standardRef = e12Input.manifest.inputs.find(item => item.kind === 'standard');
  const e12 = ledger.accept(e12Input.manifestBytes, e12Input.files,
    { projectId: 'PS-01', purpose: 'E12', training: true, now: '2026-12-23T20:10:00Z', resolvedReferences: [standardRef] });
  assert.equal(e12.outcome, 'accepted');
  assert.equal(e12.receipt.closure, 'complete');
  assert.deepEqual(e12.receipt.unresolvedInputs, []);
  assert.deepEqual(e12.receipt.externallyResolvedInputs.map(item => item.packageId), ['STD-2-L03-fixture']);
  assert.deepEqual(e12.receipt.matchedInputs.map(item => item.packageId), ['STD-2-L03-fixture', 'AU8-E11-01']);
  assert.deepEqual(e12.receipt.summary, { values: 2, links: 1, valueStatuses: { agreed: 1, checked: 1 }, linkStatuses: { agreed: 1 } });

  const e13Input = load('AU8-E13-01');
  const e13 = ledger.accept(e13Input.manifestBytes, e13Input.files,
    { projectId: 'PS-01', purpose: 'E13', training: true, now: '2026-12-23T20:10:00Z', resolvedReferences: [standardRef] });
  assert.equal(e13.outcome, 'accepted');
  assert.equal(e13.receipt.closure, 'complete');
  assert.equal(e13.receipt.summary.ruleRevision, 'STD-1');
  assert.deepEqual(e13.receipt.summary.coverage, { total: 3, blocking: 2 });
  assert.equal(e13.receipt.summary.findings, 3);
  assert.equal(Object.keys(ledger.state.receipts).length, 3);
});

test('without a Contracts closure reference the Standard pin stays exposed as a limitation', () => {
  const ledger = new WireReceiptLedger();
  const e11 = load('AU8-E11-01');
  ledger.accept(e11.manifestBytes, e11.files, { projectId: 'PS-01', purpose: 'E11', training: true });
  const e12 = load('AU8-E12-01');
  const result = ledger.accept(e12.manifestBytes, e12.files, { projectId: 'PS-01', purpose: 'E12', training: true });
  assert.equal(result.receipt.closure, 'open');
  assert.deepEqual(result.receipt.unresolvedInputs.map(item => [item.packageId, item.kind]), [['STD-2-L03-fixture', 'standard']]);
  assert.deepEqual(result.receipt.matchedInputs.map(item => item.packageId), ['AU8-E11-01']);
});

test('supersede replaces v2 receipts for the final E11 placeholder-fix rebuild', () => {
  const v2 = resolve(import.meta.dirname, 'fixtures/au8-wire-v2');
  const ledger = new WireReceiptLedger();
  const old11 = load('AU8-E11-01', v2);
  const old11Result = ledger.accept(old11.manifestBytes, old11.files, { projectId: 'PS-01', purpose: 'E11', training: true });
  assert.equal(old11Result.receipt.sha, '323da90a461885de74c41b662a25db0e917f9545178cb8bc0743c10740ce392c');
  const old12 = load('AU8-E12-01', v2);
  const old12Result = ledger.accept(old12.manifestBytes, old12.files, { projectId: 'PS-01', purpose: 'E12', training: true });
  assert.equal(old12Result.receipt.sha, '06b61456088041e737b5756cfe75cca8016624e3b5cc8172b7f106fa1fe87ce9');
  assert.equal(old12Result.receipt.closure, 'open');
  const old13 = load('AU8-E13-01', v2);
  const old13Result = ledger.accept(old13.manifestBytes, old13.files, { projectId: 'PS-01', purpose: 'E13', training: true });
  assert.equal(old13Result.receipt.sha, 'e88caaa86dcfda2eff6ea50da876d7c932b09242995704dedfed5c90c4b5f8d3');
  assert.equal(old13Result.receipt.closure, 'open');

  const new11 = load('AU8-E11-01');
  const s11 = ledger.supersede(new11.manifestBytes, new11.files, { projectId: 'PS-01', purpose: 'E11', training: true,
    now: '2026-12-23T20:40:00Z', reason: 'final E11 placeholder evidence fix' });
  assert.equal(s11.outcome, 'superseded');
  assert.equal(s11.receipt.sha, PACKAGES[0][2]);
  assert.equal(s11.receipt.closure, 'complete');
  assert.equal(s11.receipt.supersedes.receiptId, old11Result.receipt.receiptId);

  const next12 = load('AU8-E12-01');
  const standardRef = next12.manifest.inputs.find(item => item.kind === 'standard');
  const next = ledger.supersede(next12.manifestBytes, next12.files,
    { projectId: 'PS-01', purpose: 'E12', training: true, resolvedReferences: [standardRef],
      now: '2026-12-23T20:40:00Z', reason: 're-pinned after final E11 rebuild' });
  assert.equal(next.outcome, 'superseded');
  assert.notEqual(next.receipt.receiptId, old12Result.receipt.receiptId);
  assert.equal(next.receipt.sha, PACKAGES[1][2]);
  assert.equal(next.receipt.closure, 'complete');
  assert.deepEqual(next.receipt.supersedes, { receiptId: old12Result.receipt.receiptId,
    manifestSha256: old12Result.receipt.sha, payloadSha256: old12Result.receipt.payloadSha256 });
  assert.equal(ledger.state.receipts['PS-01/AU8-E12-01/R1'].sha, PACKAGES[1][2]);

  const next13 = load('AU8-E13-01');
  const e13 = ledger.supersede(next13.manifestBytes, next13.files,
    { projectId: 'PS-01', purpose: 'E13', training: true, resolvedReferences: [standardRef],
      now: '2026-12-23T20:40:00Z', reason: 're-pinned after final E11 rebuild' });
  assert.equal(e13.outcome, 'superseded');
  assert.equal(e13.receipt.closure, 'complete');
  assert.equal(e13.receipt.sha, PACKAGES[2][2]);
  assert.equal(ledger.state.superseded.length, 3);
  assert.equal(ledger.state.superseded[0].receiptId, old11Result.receipt.receiptId);
  assert.equal(ledger.state.superseded[0].supersededBy, s11.receipt.receiptId);
});

test('a replay returns the same receipt and adds no new entry', () => {
  const ledger = new WireReceiptLedger();
  const input = load('AU8-E11-01');
  const first = ledger.accept(input.manifestBytes, input.files, { projectId: 'PS-01', purpose: 'E11', training: true, now: '2026-12-23T20:10:00Z' });
  const again = ledger.accept(input.manifestBytes, input.files, { projectId: 'PS-01', purpose: 'E11', training: true, now: '2026-12-23T20:11:00Z' });
  assert.equal(again.outcome, 'replayed');
  assert.equal(again.receipt.receiptId, first.receipt.receiptId);
  assert.equal(again.receipt.recordedAt, '2026-12-23T20:10:00Z');
  assert.equal(Object.keys(ledger.state.receipts).length, 1);
  assert.equal(ledger.state.conflicts.length, 0);
});

test('another manifest for an accepted packageId and revision is rejected as IDENTITY_CONFLICT', () => {
  const ledger = new WireReceiptLedger();
  const input = load('AU8-E11-01');
  const first = ledger.accept(input.manifestBytes, input.files, { projectId: 'PS-01', purpose: 'E11', training: true, now: '2026-12-23T20:10:00Z' });
  const changed = structuredClone(input.manifest);
  changed.scope = 'equipment-loads-conflict-probe';
  const conflict = ledger.accept(Buffer.from(JSON.stringify(changed)), input.files,
    { projectId: 'PS-01', purpose: 'E11', training: true, now: '2026-12-23T20:12:00Z' });
  assert.equal(conflict.outcome, 'conflict');
  assert.equal(conflict.receipt.result, 'rejected');
  assert.equal(conflict.receipt.code, 'IDENTITY_CONFLICT');
  assert.equal(conflict.receipt.recipient, '3D');
  assert.equal(conflict.receipt.sha, sha(Buffer.from(JSON.stringify(changed))));
  assert.equal(conflict.receipt.sha === first.receipt.sha, false);
  assert.equal(conflict.receipt.acceptedReceiptId, first.receipt.receiptId);
  assert.equal(ledger.state.receipts['PS-01/AU8-E11-01/R1'].sha, first.receipt.sha);
  assert.equal(ledger.state.conflicts.length, 1);
  assert.equal(ledger.accept(input.manifestBytes, input.files, { projectId: 'PS-01', purpose: 'E11', training: true }).outcome, 'replayed');
});

test('E12 is unavailable before the pinned E11 observation has been accepted', () => {
  const ledger = new WireReceiptLedger();
  const e12 = load('AU8-E12-01');
  assert.throws(() => ledger.accept(e12.manifestBytes, e12.files, { projectId: 'PS-01', purpose: 'E12', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'REVISION_UNAVAILABLE' && error.retryable);
  assert.equal(Object.keys(ledger.state.receipts).length, 0);
});

test('a tampered payload is refused with DIGEST_MISMATCH before any receipt is written', () => {
  const input = load('AU8-E11-01');
  const files = new Map(input.files);
  const payload = Buffer.from(files.get('data/payload.json'));
  payload[payload.length - 1] ^= 1;
  files.set('data/payload.json', payload);
  assert.throws(() => inspectWirePackage(input.manifestBytes, files, { projectId: 'PS-01', purpose: 'E11', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'DIGEST_MISMATCH');
});

test('the recipient refuses E12 with an evidence locator outside the pinned inputs', () => {
  const changed = changedPayload('AU8-E12-01', payload => { payload.values[0].evidence.inputId = 'AU8-NOT-PINNED'; });
  assert.throws(() => inspectWirePackage(changed.manifestBytes, changed.files, { projectId: 'PS-01', purpose: 'E12', training: true }),
    error => error instanceof WireAcceptanceError && error.message.includes('projection.values[0].evidence'));
});

test('the recipient refuses E13 when coverage totals do not match findings', () => {
  const changed = changedPayload('AU8-E13-01', payload => { payload.coverage.total = 99; });
  assert.throws(() => inspectWirePackage(changed.manifestBytes, changed.files, { projectId: 'PS-01', purpose: 'E13', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'QUALITY_COVERAGE_MISMATCH');
});

test('E10/E14/E15 final wire packages match their 3D recipient profiles and hashes', () => {
  const expected = {
    E10: ['AU8-E10-01', 'model-facts', '9d3a2ec04cad1b35b25e2ecff6c620f7ba8e3746466602768e6afbccfb937563'],
    E14: ['AU8-E14-01', 'links', '8f896874af9d94f3abb6690f03b21b584e85b1f0b4e612948f37535d851cebf0'],
    E15: ['AU8-E15-01', 'finding', 'a40993a0ae3458c88328670aa4d2d68942d3ab993641ec716aa6eec67c8ef3b7'],
  };
  for (const [purpose, [code, kind, expectedSha]] of Object.entries(expected)) {
    const input = load(code);
    const inspected = inspectWirePackage(input.manifestBytes, input.files, { projectId: 'PS-01', purpose, training: true });
    assert.equal(inspected.manifestSha256, expectedSha);
    assert.equal(sha(input.manifestBytes), expectedSha);
    assert.equal(inspected.kind, kind);
    assert.equal(inspected.profileVersion, '0.1.0');
    assert.equal(inspected.packageId, code);
    assert.equal(inspected.revision, 'R1');
  }
  assert.deepEqual(inspectWirePackage(load('AU8-E10-01').manifestBytes, load('AU8-E10-01').files,
    { projectId: 'PS-01', purpose: 'E10', training: true }).summary,
  { modelRevision: 'M-1', elements: 2, snapshot: { modelRevision: 'M-1', elementCount: 2 } });
  assert.deepEqual(inspectWirePackage(load('AU8-E15-01').manifestBytes, load('AU8-E15-01').files,
    { projectId: 'PS-01', purpose: 'E15', training: true }).summary,
  { subjectId: 'pos-p101', actorId: '3d-operator', status: 'candidate' });
});

test('E10, then E14, then E15 accept with closure complete and the E14 snapshot points at E10', () => {
  const ledger = new WireReceiptLedger();
  const e10 = load('AU8-E10-01');
  const r10 = ledger.accept(e10.manifestBytes, e10.files, { projectId: 'PS-01', purpose: 'E10', training: true });
  assert.equal(r10.outcome, 'accepted');
  assert.equal(r10.receipt.closure, 'complete');
  assert.equal(r10.receipt.summary.elements, 2);
  const e14 = load('AU8-E14-01');
  const r14 = ledger.accept(e14.manifestBytes, e14.files, { projectId: 'PS-01', purpose: 'E14', training: true });
  assert.equal(r14.outcome, 'accepted');
  assert.equal(r14.receipt.closure, 'complete');
  assert.deepEqual(r14.receipt.summary.statuses, { candidate: 1 });
  assert.equal(r14.receipt.summary.snapshotSha256, r10.receipt.sha);
  const e15 = load('AU8-E15-01');
  const r15 = ledger.accept(e15.manifestBytes, e15.files, { projectId: 'PS-01', purpose: 'E15', training: true });
  assert.equal(r15.outcome, 'accepted');
  assert.equal(r15.receipt.closure, 'complete');
  assert.equal(r15.receipt.summary.subjectId, 'pos-p101');
  assert.equal(Object.keys(ledger.state.receipts).length, 3);
});

test('E14 links are refused until the referenced E10 model-facts receipt has been accepted', () => {
  const ledger = new WireReceiptLedger();
  const e14 = load('AU8-E14-01');
  assert.throws(() => ledger.accept(e14.manifestBytes, e14.files, { projectId: 'PS-01', purpose: 'E14', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'REVISION_UNAVAILABLE' &&
      error.locator === 'payload.snapshot.snapshotSha256');
  assert.equal(Object.keys(ledger.state.receipts).length, 0);
});

test('E10 snapshot count mismatch and E15 empty reason are refused', () => {
  const bad10 = changedPayload('AU8-E10-01', payload => { payload.snapshot.elementCount = 99; });
  assert.throws(() => inspectWirePackage(bad10.manifestBytes, bad10.files, { projectId: 'PS-01', purpose: 'E10', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'SNAPSHOT_COUNT_MISMATCH');
  const bad15 = changedPayload('AU8-E15-01', payload => { payload.reason = ' '; });
  assert.throws(() => inspectWirePackage(bad15.manifestBytes, bad15.files, { projectId: 'PS-01', purpose: 'E15', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'INVALID_PACKAGE');
});

test('E14 rejects unknown link status and supersede enforces STALE_REVISION and E10 anchor', () => {
  const badStatus = changedPayload('AU8-E14-01', payload => { payload.links[0].status = 'unknown'; });
  assert.throws(() => inspectWirePackage(badStatus.manifestBytes, badStatus.files, { projectId: 'PS-01', purpose: 'E14', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'INVALID_PACKAGE' && error.locator === 'payload.links[0].status');

  const v2 = resolve(import.meta.dirname, 'fixtures/au8-wire-v2');
  const ledger = new WireReceiptLedger();
  const old11 = load('AU8-E11-01', v2);
  const old12 = load('AU8-E12-01', v2);
  ledger.accept(old11.manifestBytes, old11.files, { projectId: 'PS-01', purpose: 'E11', training: true });
  ledger.accept(old12.manifestBytes, old12.files, { projectId: 'PS-01', purpose: 'E12', training: true });
  const next12 = load('AU8-E12-01');
  assert.throws(() => ledger.supersede(next12.manifestBytes, next12.files, { projectId: 'PS-01', purpose: 'E12', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'STALE_REVISION');

  const e10 = load('AU8-E10-01');
  const e14 = load('AU8-E14-01');
  const e14Ledger = new WireReceiptLedger();
  e14Ledger.accept(e10.manifestBytes, e10.files, { projectId: 'PS-01', purpose: 'E10', training: true });
  e14Ledger.accept(e14.manifestBytes, e14.files, { projectId: 'PS-01', purpose: 'E14', training: true });
  const unanchored14 = changedPayload('AU8-E14-01', payload => { payload.snapshot.snapshotSha256 = '0'.repeat(64); });
  assert.throws(() => e14Ledger.supersede(unanchored14.manifestBytes, unanchored14.files, { projectId: 'PS-01', purpose: 'E14', training: true }),
    error => error instanceof WireAcceptanceError && error.code === 'REVISION_UNAVAILABLE' &&
      error.locator === 'payload.snapshot.snapshotSha256');
});

test('buildE17ModelReleasePayload returns validated model-release shape and excludes non-confirmed bindings', () => {
  const snapshotSha256 = 'a'.repeat(64);
  const payload = buildE17ModelReleasePayload({
    modelRevision: 'M-2',
    snapshotSha256,
    bindings: [
      { objectId: 'pos-p101', elementId: 'el-101', status: 'confirmed', actorId: '3d-lead', reason: 'verified tag' },
      { objectId: 'pos-p102', elementId: 'el-102', status: 'candidate', actorId: '3d-op', reason: 'pending review' },
      { objectId: 'pos-p103', elementId: 'el-103', status: 'rejected', actorId: '3d-op', reason: 'wrong pump' },
      { objectId: 'pos-p104', elementId: 'el-104', status: 'proposed' },
      { objectId: 'pos-p105', elementId: 'el-105' },
    ],
    geometrySummary: { meshes: 42, triangles: 1200 },
    discrepancies: [{ code: 'MISSING_GEOM', objectId: 'pos-p109', blocking: false }],
  });

  assert.deepEqual(Object.keys(payload).sort(), ['checks', 'modelRevision', 'objects', 'snapshot']);
  assert.equal(payload.modelRevision, 'M-2');
  assert.deepEqual(payload.snapshot, {
    modelRevision: 'M-2',
    snapshotSha256,
    elementCount: 1,
    geometrySummary: { meshes: 42, triangles: 1200 },
  });
  assert.deepEqual(payload.objects, [
    { objectId: 'pos-p101', elementId: 'el-101', status: 'confirmed', actorId: '3d-lead', reason: 'verified tag' },
  ]);
  assert.deepEqual(payload.checks, [{ code: 'MISSING_GEOM', objectId: 'pos-p109', blocking: false }]);

  assert.throws(() => buildE17ModelReleasePayload({ modelRevision: 'bad id!', snapshotSha256 }),
    error => error instanceof WireAcceptanceError && error.locator === 'modelRelease.modelRevision');
  assert.throws(() => buildE17ModelReleasePayload({ modelRevision: 'M-2', snapshotSha256: 'not-a-sha' }),
    error => error instanceof WireAcceptanceError && error.locator === 'modelRelease.snapshotSha256');
  assert.throws(() => buildE17ModelReleasePayload({
    modelRevision: 'M-2',
    snapshotSha256,
    bindings: [{ objectId: 'bad id', elementId: 'el-1', status: 'confirmed' }],
  }), error => error instanceof WireAcceptanceError && error.locator === 'modelRelease.bindings[0].objectId');
});

test('buildE31ConflictReviewPayload returns draft training-only conflict-review payload and preserves provenance', () => {
  const payload = buildE31ConflictReviewPayload({
    reviewedInputs: [{ packageId: 'AU8-E11-01', revision: 'R1' }],
    observations: [
      { id: 'obs-1', originRoot: 'audit-e11', derivedFromAudit: true, countedIndependent: false },
      { id: 'obs-2', originRoot: 'model-3d', derivedFromAudit: false, countedIndependent: true },
    ],
    checks: [
      { id: 'chk-1', adjudicated: false, state: 'unresolved', note: 'manual Audit decision required' },
    ],
    unreturned: [{ field: 'flowRate' }],
    limitations: ['simulated training-only'],
  });

  assert.equal(payload.purpose, 'E31');
  assert.equal(payload.synthetic, true);
  assert.equal(payload.roleSimulated, true);
  assert.deepEqual(payload.reviewedInputs, [{ packageId: 'AU8-E11-01', revision: 'R1' }]);
  assert.deepEqual(payload.observations, [
    { id: 'obs-1', originRoot: 'audit-e11', derivedFromAudit: true, countedIndependent: false },
    { id: 'obs-2', originRoot: 'model-3d', derivedFromAudit: false, countedIndependent: true },
  ]);
  assert.deepEqual(payload.checks, [
    { id: 'chk-1', adjudicated: false, state: 'unresolved', note: 'manual Audit decision required' },
  ]);
  assert.deepEqual(payload.unreturned, [{ field: 'flowRate' }]);
  assert.deepEqual(payload.limitations, ['simulated training-only']);
});

test('buildE31ConflictReviewPayload rejects non-synthetic, non-simulated, adjudicated, agreed, and independent derived observations', () => {
  const baseInput = {
    reviewedInputs: [{ packageId: 'AU8-E11-01', revision: 'R1' }],
  };

  assert.throws(
    () => buildE31ConflictReviewPayload({ ...baseInput, synthetic: false }),
    error => error instanceof WireAcceptanceError && error.code === 'ACCESS_DENIED' && error.locator === 'conflictReview.synthetic',
  );
  assert.throws(
    () => buildE31ConflictReviewPayload({ ...baseInput, roleSimulated: false }),
    error => error instanceof WireAcceptanceError && error.code === 'ACCESS_DENIED' && error.locator === 'conflictReview.roleSimulated',
  );
  assert.throws(
    () => buildE31ConflictReviewPayload({
      ...baseInput,
      checks: [{ id: 'chk-1', adjudicated: true, state: 'unresolved' }],
    }),
    error => error instanceof WireAcceptanceError && error.locator === 'conflictReview.checks[0].adjudicated',
  );
  assert.throws(
    () => buildE31ConflictReviewPayload({
      ...baseInput,
      checks: [{ id: 'chk-1', adjudicated: false, state: 'agreed' }],
    }),
    error => error instanceof WireAcceptanceError && error.locator === 'conflictReview.checks[0].state',
  );
  assert.throws(
    () => buildE31ConflictReviewPayload({
      ...baseInput,
      observations: [{ id: 'obs-1', originRoot: 'audit-e11', derivedFromAudit: true, countedIndependent: true }],
    }),
    error => error instanceof WireAcceptanceError && error.locator === 'conflictReview.observations[0].countedIndependent',
  );
});
