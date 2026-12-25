// EW-03 training-only minimal scene-review slice.
// In-process deterministic state for scene assertions: revision-scoped element snapshots,
// per-revision manual colors, filters, candidate links and reopening a finding view.
// It deliberately does not import or mutate catalog.sqlite and does not claim UI rendering.

export const EW03_SCENE_REVIEW_VERSION = 'ew03-scene-review-2';

function fail(code, detail) {
  const error = new Error(code + (detail ? ': ' + detail : ''));
  error.code = code;
  throw error;
}
const text = value => typeof value === 'string' && value.trim().length > 0;

export function createEw03SceneReview({ projectId, revisions, elementsByRevision, elements, findings = [], candidates = [] } = {}) {
  if (!text(projectId)) fail('PROJECT_REQUIRED');
  if (!Array.isArray(revisions) || !revisions.length) fail('REVISIONS_REQUIRED');
  if (!Array.isArray(findings)) fail('FINDINGS_LIST_REQUIRED');
  if (!Array.isArray(candidates)) fail('CANDIDATES_LIST_REQUIRED');
  const revisionRows = revisions.map(row => ({ ...row }));
  const revisionIds = new Set();
  for (const row of revisionRows) {
    if (!text(row.revision)) fail('REVISION_ID_REQUIRED');
    if (revisionIds.has(row.revision)) fail('DUPLICATE_REVISION', row.revision);
    revisionIds.add(row.revision);
  }
  const snapshotFor = new Map();
  for (const rev of revisionRows) {
    const source = elementsByRevision ? elementsByRevision[rev.revision] : elements;
    if (!Array.isArray(source) || !source.length) fail('ELEMENTS_REQUIRED', rev.revision);
    const seen = new Set();
    const rows = source.map(row => {
      if (!text(row.elementId) || !text(row.tag)) fail('ELEMENT_IDENTITY_REQUIRED', rev.revision);
      if (row.objectId != null && !text(row.objectId)) fail('OBJECT_ID_INVALID', row.elementId);
      if (seen.has(row.elementId)) fail('DUPLICATE_ELEMENT', rev.revision + '/' + row.elementId);
      seen.add(row.elementId);
      return { ...row };
    });
    snapshotFor.set(rev.revision, rows);
  }
  const candidateRows = candidates.map(row => ({ ...row }));
  const seenCandidates = new Set();
  for (const row of candidateRows) {
    if (!text(row.candidateId) || !text(row.positionId) || !text(row.elementId) || !text(row.revision)) fail('CANDIDATE_IDENTITY_REQUIRED');
    if (seenCandidates.has(row.candidateId)) fail('DUPLICATE_CANDIDATE', row.candidateId);
    seenCandidates.add(row.candidateId);
    if (!revisionIds.has(row.revision)) fail('CANDIDATE_REVISION_UNKNOWN', row.candidateId);
    if (!snapshotFor.get(row.revision).some(item => item.elementId === row.elementId)) fail('CANDIDATE_ELEMENT_UNKNOWN', row.candidateId);
  }
  const findingRows = findings.map(row => ({ ...row }));
  const seenFindings = new Set();
  for (const row of findingRows) {
    if (!text(row.findingId) || !text(row.subjectId)) fail('FINDING_IDENTITY_REQUIRED');
    if (seenFindings.has(row.findingId)) fail('DUPLICATE_FINDING', row.findingId);
    seenFindings.add(row.findingId);
    if (![...snapshotFor.values()].some(rows => rows.some(item => item.objectId === row.subjectId))) fail('FINDING_SUBJECT_UNKNOWN', row.findingId);
  }
  let currentRevision = revisionRows[0].revision;
  const colors = new Map(revisionRows.map(row => [row.revision, new Map()]));
  const savedViews = new Map();
  let activeFindingId = null;
  let openedCount = 0;
  let reopenedCount = 0;

  const revisionExists = id => revisionIds.has(id);
  const currentElements = () => snapshotFor.get(currentRevision);
  function revisionInfo() { return { ...revisionRows.find(row => row.revision === currentRevision) }; }
  function setRevision(id) {
    if (!revisionExists(id)) fail('UNKNOWN_REVISION', id);
    currentRevision = id;
    return revisionInfo();
  }
  function elementView(row) { return { ...row, color: colors.get(currentRevision).get(row.elementId) ?? null }; }
  function listElements() { return currentElements().map(elementView); }
  function paint(selector = {}, color) {
    if (!text(color)) fail('COLOR_REQUIRED');
    const targets = currentElements().filter(row => {
      if (selector.elementId != null) return row.elementId === selector.elementId;
      if (selector.tag != null) return row.tag === selector.tag;
      return false;
    });
    if (!targets.length || (selector.elementId == null && selector.tag == null)) fail('ELEMENT_SELECTOR_REQUIRED');
    for (const row of targets) colors.get(currentRevision).set(row.elementId, color);
    return { revision: currentRevision, elementIds: targets.map(row => row.elementId), color };
  }
  function clearColor(elementId) { colors.get(currentRevision).delete(elementId); }
  function listColors() { return Object.fromEntries(colors.get(currentRevision)); }
  function filter({ color = null, text: needle = null, tag = null, bindingStatus = null } = {}) {
    const lower = needle == null ? null : String(needle).toLocaleLowerCase();
    return listElements().filter(row => (color == null || row.color === color) &&
      (tag == null || row.tag === tag) && (bindingStatus == null || row.bindingStatus === bindingStatus) &&
      (lower == null || [row.elementId, row.tag, row.objectId, row.classId].some(value => String(value ?? '').toLocaleLowerCase().includes(lower))));
  }
  function listCandidates() { return candidateRows.map(row => ({ ...row })); }
  function candidateById(id) { const row = candidateRows.find(item => item.candidateId === id); if (!row) fail('UNKNOWN_CANDIDATE', id); return row; }
  function findingById(id) { const row = findingRows.find(item => item.findingId === id); if (!row) fail('UNKNOWN_FINDING', id); return row; }
  function viewFor(row) {
    const subject = currentElements().find(item => item.objectId === row.subjectId);
    if (!subject) fail('FINDING_SUBJECT_NOT_IN_REVISION', row.findingId + ' (' + row.subjectId + ' @ ' + currentRevision + ')');
    return { ...savedViews.get(row.findingId), findingId: row.findingId, subjectId: row.subjectId,
      objectId: subject.objectId, elementId: subject.elementId, revision: savedViews.get(row.findingId)?.revision ?? currentRevision,
      status: row.status ?? null, actorId: row.actorId ?? null, reason: row.reason ?? null };
  }
  function openFinding(id) {
    const row = findingById(id);
    const view = { ...viewFor(row), revision: currentRevision };
    activeFindingId = id;
    openedCount += 1;
    savedViews.set(id, view);
    return { ...view };
  }
  function closeFinding() { activeFindingId = null; return { activeFindingId }; }
  function reopenFinding(id) {
    findingById(id);
    const prior = savedViews.get(id);
    if (!prior) fail('FINDING_VIEW_NOT_SAVED', id);
    reopenedCount += 1;
    activeFindingId = id;
    currentRevision = prior.revision;
    return { ...prior };
  }
  function snapshot() {
    return { schema: EW03_SCENE_REVIEW_VERSION, projectId, revision: currentRevision, revisions: revisionRows.map(row => ({ ...row })),
      elements: listElements(), findings: findingRows.map(row => ({ ...row })), candidates: listCandidates(), activeFindingId,
      savedFindingViews: [...savedViews.values()].map(view => ({ ...view })), openedCount, reopenedCount };
  }
  function exportState() {
    return { schema: EW03_SCENE_REVIEW_VERSION, projectId, revision: currentRevision,
      colors: Object.fromEntries(revisionRows.map(row => [row.revision, Object.fromEntries(colors.get(row.revision))])),
      savedFindingViews: [...savedViews.values()].map(view => ({ ...view })), activeFindingId, openedCount, reopenedCount };
  }
  function restoreState(state) {
    if (!state || state.schema !== EW03_SCENE_REVIEW_VERSION || state.projectId !== projectId) fail('STATE_SCHEMA_INVALID');
    if (!revisionExists(state.revision)) fail('STATE_REVISION_UNKNOWN', state.revision);
    const nextColors = new Map(revisionRows.map(row => [row.revision, new Map()]));
    for (const row of revisionRows) {
      const saved = state.colors?.[row.revision] ?? {};
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) fail('STATE_COLORS_INVALID', row.revision);
      for (const [elementId, color] of Object.entries(saved)) {
        if (!snapshotFor.get(row.revision).some(item => item.elementId === elementId)) fail('STATE_ELEMENT_UNKNOWN', row.revision + '/' + elementId);
        if (!text(color)) fail('STATE_COLOR_INVALID', row.revision + '/' + elementId);
        nextColors.get(row.revision).set(elementId, color);
      }
    }
    const views = state.savedFindingViews ?? [];
    if (!Array.isArray(views)) fail('STATE_VIEWS_INVALID');
    const nextViews = new Map();
    for (const view of views) {
      findingById(view.findingId);
      if (!text(view.revision) || !revisionExists(view.revision) || !text(view.subjectId) || !text(view.elementId)) fail('STATE_VIEW_INVALID', view.findingId);
      nextViews.set(view.findingId, { ...view });
    }
    if (state.activeFindingId != null && !findingRows.some(row => row.findingId === state.activeFindingId)) fail('STATE_ACTIVE_FINDING_UNKNOWN');
    const opened = state.openedCount ?? 0, reopened = state.reopenedCount ?? 0;
    if (!Number.isInteger(opened) || opened < 0 || !Number.isInteger(reopened) || reopened < 0) fail('STATE_COUNTERS_INVALID');
    for (const [rev, map] of nextColors) colors.set(rev, map);
    savedViews.clear(); for (const [id, view] of nextViews) savedViews.set(id, view);
    currentRevision = state.revision; activeFindingId = state.activeFindingId ?? null; openedCount = opened; reopenedCount = reopened;
    return snapshot();
  }
  return {
    listRevisions: () => revisionRows.map(row => ({ ...row })), revision: revisionInfo, setRevision,
    elements: listElements, paint, clearColor, colors: listColors, filter,
    candidates: listCandidates, candidate: candidateById,
    findings: () => findingRows.map(row => ({ ...row })), openFinding, closeFinding, reopenFinding,
    activeFinding: () => activeFindingId, snapshot, exportState, restoreState,
    get openedCount() { return openedCount; }, get reopenedCount() { return reopenedCount; },
  };
}
