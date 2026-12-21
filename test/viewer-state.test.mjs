import test from 'node:test';
import assert from 'node:assert/strict';
import { viewerRegistry, parseViewerHash, serializeViewerHash, applyViewerSelect, VIEWER_STATE_DEFAULT } from '../core/snapshot/viewer-state.mjs';

test('viewer hash parses canonical state with side/mode/view/opacity and legacy tag alias', () => {
  assert.deepEqual(parseViewerHash('#tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35'),
    { tag:'V3_NE_HI', side:40, mode:'context', view:'front', opacity:35 });
  assert.deepEqual(parseViewerHash('#V3_NE_HI'),
    { tag:'V3_NE_HI', side:20, mode:'context', view:'iso', opacity:26 });
  assert.deepEqual(parseViewerHash(''), VIEWER_STATE_DEFAULT);
  assert.deepEqual(parseViewerHash('#side=10&mode=overview&view=top'),
    { tag:'', side:10, mode:'overview', view:'top', opacity:26 });
  assert.equal(serializeViewerHash({ tag:'V3_NE_HI', side:40, mode:'context', view:'front', opacity:35 }),
    '#tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35');
});

test('viewer state rejects invalid values instead of coercing them', () => {
  for (const hash of ['#side=15', '#mode=zoom', '#view=bottom', '#opacity=81', '#opacity=word']) {
    assert.throws(() => parseViewerHash(hash), error => error.code === 'SNAPSHOT_VIEWER_INVALID_STATE');
  }
  assert.throws(() => applyViewerSelect(VIEWER_STATE_DEFAULT, { type:'tectum:select', side:15 }), error => error.code === 'SNAPSHOT_VIEWER_INVALID_STATE');
  assert.equal(applyViewerSelect(VIEWER_STATE_DEFAULT, null), null);
  assert.equal(applyViewerSelect(VIEWER_STATE_DEFAULT, { type:'other', tag:'X' }), null);
});

test('viewer select message changes only allowed view fields and no-tag context becomes overview', () => {
  const current = { tag:'', side:20, mode:'overview', view:'iso', opacity:26 };
  assert.deepEqual(applyViewerSelect(current, { type:'tectum:select', tag:'V3_NE_HI', side:40, mode:'context' }),
    { tag:'V3_NE_HI', side:40, mode:'context', view:'iso', opacity:26 });
  assert.deepEqual(applyViewerSelect(current, { type:'tectum:select', tag:'V3_NE_HI', mode:'context' }),
    { tag:'V3_NE_HI', side:20, mode:'context', view:'iso', opacity:26 });
  assert.deepEqual(applyViewerSelect(current, { type:'tectum:select', tag:'' }), current);
});

test('canonical hashes, legacy fragments and BI selections preserve exact codes including edge spaces', () => {
  const tag = ' П+1 & V-01 ';
  const registry = viewerRegistry([{ code: tag }, { code: tag.trim() }]);
  const expected = registry.get(tag);
  assert.notEqual(expected, registry.get(tag.trim()));
  for (const hash of [serializeViewerHash({ tag }), '#' + encodeURIComponent(tag)]) {
    assert.equal(registry.get(parseViewerHash(hash).tag), expected);
  }
  for (const type of ['tectum:select', 'kladis:select']) {
    const state = applyViewerSelect(VIEWER_STATE_DEFAULT, { type, tag, mode: 'context', side: 40, revision: 3 });
    assert.equal(registry.get(state.tag), expected);
    assert.equal(state.side, 40);
    assert.equal(state.revision, undefined);
    assert.throws(() => applyViewerSelect(state, { type, side: 30 }), { code: 'SNAPSHOT_VIEWER_INVALID_STATE' });
  }
});
