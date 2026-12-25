import test from 'node:test';
import assert from 'node:assert/strict';
import { createEw03SceneReview, EW03_SCENE_REVIEW_VERSION } from '../core/ew03/scene-review.mjs';

const revisions = [
  { revision: 'R1', documentId: 'PS-01-R1', modelRevision: 'M-1' },
  { revision: 'R2', documentId: 'PS-01-R2', modelRevision: 'M-2' },
];
const elementsByRevision = {
  R1: [
    { elementId: 'G-01', tag: 'P-101', objectId: 'pos-p101', classId: 'CFIHOS-30000521', bindingStatus: 'confirmed-training', bindingDecisionId: 'EW03-AUDIT-LINK-01', value: '110' },
    { elementId: 'G-02', tag: 'P-102', objectId: 'pos-p102', classId: 'CFIHOS-30000521', bindingStatus: 'unresolved-candidate', value: '160' },
  ],
  R2: [
    { elementId: 'G-01', tag: 'P-101', objectId: 'pos-p101', classId: 'CFIHOS-30000521', bindingStatus: 'confirmed-training', value: '90' },
    { elementId: 'G-02', tag: 'P-102', objectId: 'pos-p102', classId: 'CFIHOS-30000521', bindingStatus: 'candidate', value: '160' },
    { elementId: 'G-05', tag: 'P-102', objectId: null, classId: 'CFIHOS-30000521', bindingStatus: 'candidate', geometryOnly: true, confirmedPositionId: null, value: null },
  ],
};
const candidates = [
  { candidateId: 'EW03-CAND-P102-G02', revision: 'R2', positionId: 'pos-p102', elementId: 'G-02', status: 'candidate', confirmed: false },
  { candidateId: 'EW03-CAND-P102-G05', revision: 'R2', positionId: 'pos-p102', elementId: 'G-05', status: 'candidate', confirmed: false },
];
const findings = [{ findingId: 'AU8-E15-01', subjectId: 'pos-p101', actorId: '3d-operator', reason: 'synthetic scene finding', status: 'candidate' }];
const make = () => createEw03SceneReview({ projectId: 'PS-01', revisions, elementsByRevision, candidates, findings });

test('EW-03 scene slice loads distinct R1/R2 snapshots and scopes colors per revision', () => {
  const scene = make();
  assert.equal(scene.snapshot().schema, EW03_SCENE_REVIEW_VERSION);
  assert.deepEqual(scene.listRevisions().map(row => row.revision), ['R1', 'R2']);
  assert.equal(scene.revision().modelRevision, 'M-1');
  assert.deepEqual(scene.elements().map(row => row.elementId), ['G-01', 'G-02']);
  assert.equal(scene.elements().find(row => row.elementId === 'G-01').value, '110');
  scene.paint({ elementId: 'G-01' }, 'orange');
  assert.deepEqual(scene.colors(), { 'G-01': 'orange' });
  assert.equal(scene.setRevision('R2').modelRevision, 'M-2');
  assert.deepEqual(scene.elements().map(row => row.elementId), ['G-01', 'G-02', 'G-05']);
  assert.equal(scene.elements().find(row => row.elementId === 'G-01').value, '90');
  assert.equal(scene.elements().find(row => row.elementId === 'G-05').confirmedPositionId, null);
  assert.deepEqual(scene.colors(), {});
  scene.setRevision('R1'); assert.deepEqual(scene.colors(), { 'G-01': 'orange' });
  assert.throws(() => scene.setRevision('R9'), error => error.code === 'UNKNOWN_REVISION');
});

test('EW-03 scene slice has exactly two unresolved P-102 candidates and leaves G-05 without confirmed position', () => {
  const scene = make(); scene.setRevision('R2');
  const list = scene.candidates();
  assert.equal(list.length, 2);
  assert.deepEqual(list.map(row => row.candidateId), ['EW03-CAND-P102-G02', 'EW03-CAND-P102-G05']);
  assert.ok(list.every(row => row.status === 'candidate' && row.confirmed === false && row.positionId === 'pos-p102'));
  assert.equal(scene.candidate('EW03-CAND-P102-G05').elementId, 'G-05');
  assert.deepEqual(scene.filter({ text: 'G-05' }).map(row => row.elementId), ['G-05']);
  assert.deepEqual(scene.filter({ tag: 'P-102' }).map(row => row.elementId), ['G-02', 'G-05']);
  assert.deepEqual(scene.filter({ bindingStatus: 'candidate' }).map(row => row.elementId), ['G-02', 'G-05']);
});

test('EW-03 scene slice real paint then filter honors color, tag and text', () => {
  const scene = make();
  scene.paint({ tag: 'P-101' }, 'orange');
  assert.equal(scene.elements().find(row => row.elementId === 'G-01').color, 'orange');
  assert.deepEqual(scene.filter({ color: 'orange' }).map(row => row.elementId), ['G-01']);
  assert.deepEqual(scene.filter({ text: 'p-10' }).map(row => row.elementId), ['G-01', 'G-02']);
  assert.deepEqual(scene.filter({ bindingStatus: 'confirmed-training' }).map(row => row.objectId), ['pos-p101']);
  scene.clearColor('G-01'); assert.deepEqual(scene.colors(), {});
});

test('EW-03 scene slice reopens a saved finding view after another revision', () => {
  const scene = make();
  const opened = scene.openFinding('AU8-E15-01');
  assert.equal(opened.elementId, 'G-01'); assert.equal(opened.objectId, 'pos-p101');
  assert.equal(opened.revision, 'R1'); assert.equal(scene.activeFinding(), 'AU8-E15-01');
  scene.setRevision('R2'); scene.closeFinding();
  assert.equal(scene.activeFinding(), null);
  const reopened = scene.reopenFinding('AU8-E15-01');
  assert.deepEqual(reopened, opened); assert.equal(scene.revision().revision, 'R1');
  assert.equal(scene.openedCount, 1); assert.equal(scene.reopenedCount, 1);
  assert.throws(() => scene.reopenFinding('EW03-OPEN-G05'), error => error.code === 'UNKNOWN_FINDING');
});

test('EW-03 scene slice exportState/restoreState roundtrips revision, colors and persisted finding view', () => {
  const scene = make();
  scene.setRevision('R2'); scene.paint({ elementId: 'G-05' }, 'orange'); scene.setRevision('R1'); scene.openFinding('AU8-E15-01');
  const stored = JSON.parse(JSON.stringify(scene.exportState()));
  const copy = make(); copy.restoreState(stored);
  assert.deepEqual(copy.snapshot(), scene.snapshot());
  assert.equal(copy.revision().revision, 'R1'); assert.equal(copy.activeFinding(), 'AU8-E15-01');
  copy.setRevision('R2'); assert.equal(copy.colors()['G-05'], 'orange');
  assert.throws(() => copy.restoreState({ ...stored, revision: 'R9' }), error => error.code === 'STATE_REVISION_UNKNOWN');
});

test('EW-03 scene slice throws clean error when opening a finding absent in the active revision', () => {
  const scene = createEw03SceneReview({
    projectId: 'PS-01',
    revisions,
    elementsByRevision: {
      R1: elementsByRevision.R1,
      R2: [{ elementId: 'G-02', tag: 'P-102', objectId: 'pos-p102', classId: 'CFIHOS-30000521' }],
    },
    findings,
  });
  scene.setRevision('R2');
  assert.throws(() => scene.openFinding('AU8-E15-01'), error => error.code === 'FINDING_SUBJECT_NOT_IN_REVISION');
  assert.equal(scene.activeFinding(), null);
  assert.equal(scene.openedCount, 0);
});
