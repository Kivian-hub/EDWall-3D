import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { createMeasurements } from '../src/scene-measurements.js';

function fixture() {
  const scene = new Scene();
  const element = { style: {} };
  const ruler = createMeasurements(scene, element, () => {}, point => point.toArray());
  return { ruler, element, group: scene.children[0], ...ruler.api, issueScene: () => ({ revision: 'B' }) };
}

test('restore keeps complete lines and the pending endpoint locked to the scene revision', () => {
  const viewer = fixture();
  const record = { revision: 'B', points: [[0, 0, 0], [3, 4, 0], [2, 3, 4]] };
  assert.equal(viewer.restoreMeasurements(record), true);
  const [line] = viewer.getMeasurements();
  assert.equal(line.distance, 5);
  assert.deepEqual(line.screen, [1.5, 2, 0]);
  assert.deepEqual(viewer.measurementState(), record);
  assert.equal(viewer.restoreMeasurements({ ...record, revision: 'A' }), false);
  assert.equal(viewer.restoreMeasurements({ ...record, points: [[0, Infinity, 0]] }), false);
  assert.deepEqual(viewer.measurementState(), record);
  const buffer = viewer.group.children.find(item => item.isLine).geometry;
  let released = 0;
  buffer.addEventListener('dispose', () => released++);
  viewer.clearMeasurements();
  assert.equal(released, 1);
  assert.equal(viewer.measurementState(), null);
  assert.equal(viewer.group.children.length, 0);
  viewer.ruler.dispose();
});

test('leaving measurement mode removes only the pending marker', () => {
  const viewer = fixture();
  const events = [];
  viewer.setMeasureMode(true, e => events.push(e));
  viewer.ruler.add(new Vector3());
  assert.equal(viewer.element.style.cursor, 'crosshair');
  assert.equal(events[0].pending, true);
  viewer.setMeasureMode(false);
  assert.equal(viewer.ruler.enabled, false);
  assert.equal(viewer.element.style.cursor, 'grab');
  assert.equal(viewer.group.children.length, 0);
  viewer.ruler.dispose();
});
