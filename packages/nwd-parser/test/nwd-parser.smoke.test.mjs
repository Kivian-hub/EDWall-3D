import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ModelSource,
  isModelSource,
  isNavisworksBytes,
  navisworksFormatFromName,
  parseNwd
} from '../index.mjs';

test('@edwall-3d/nwd-parser parses DbCache NWC fixture and duck-types ModelSource', () => {
  const bytes = readFileSync(new URL('../../../test/fixtures/native-sample.nwc', import.meta.url));
  assert.equal(isNavisworksBytes(bytes), true);
  assert.equal(navisworksFormatFromName('PLANT-01.nwd'), 'nwd');

  const source = new ModelSource(bytes.length, (offset, len) => bytes.subarray(offset, offset + len), 4096);
  assert.equal(isModelSource(source), true);

  const model = parseNwd(source);
  assert.ok(model.elements.length > 0);
  assert.ok(model.geometries.length > 0);
  assert.ok(model.parts.length > 0);
  assert.ok(model.totalTriangles > 0);
});
