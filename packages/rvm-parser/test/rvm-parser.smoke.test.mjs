import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAttBytes,
  isRvmBytes,
  parseAtt,
  parseRvmToModelData
} from '../index.mjs';

const sampleRvm = [
  'HEAD',
  '     1     2',
  'Kladis 3D RVM Smoke',
  'Sample Plant',
  '16 Dec 2026',
  'Ilya',
  'MODL',
  '     1     1',
  'SITE',
  'PIPEWORK',
  'CNTB',
  '     1     2',
  '/PUMP-101',
  '         0.0         0.0         0.0',
  '     1',
  'PRIM',
  '     1     1',
  '     2',
  '  1.0  0.0  0.0  0.0',
  '  0.0  1.0  0.0  0.0',
  '  0.0  0.0  1.0  0.0',
  '  0.0  0.0  0.0  1.0',
  '     0.0     0.0     0.0     1.0     1.0     1.0',
  '     2.0     1.0     1.0',
  'CNTE',
  '     1     2',
  'END:',
  '     1     2'
].join('\n');

const sampleAtt = [
  'NEW /PUMP-101',
  '  TYPE := PUMP',
  '  DESCRIPTION := Centrifugal Pump',
  'END'
].join('\n');

test('@kladis/rvm-parser parses ASCII RVM + ATT pair into renderable Three.js buffers', () => {
  const rvmBytes = new TextEncoder().encode(sampleRvm);
  const attBytes = new TextEncoder().encode(sampleAtt);
  assert.equal(isRvmBytes(rvmBytes), true);
  assert.equal(isAttBytes(attBytes), true);

  const att = parseAtt(attBytes);
  assert.ok(att.count >= 1);

  const model = parseRvmToModelData(rvmBytes, { attInput: attBytes });
  assert.ok(model.elements.length >= 1);
  assert.ok(model.geometries.length >= 1);
  assert.ok(model.parts.length >= 1);
  assert.ok(model.totalTriangles > 0);
});
