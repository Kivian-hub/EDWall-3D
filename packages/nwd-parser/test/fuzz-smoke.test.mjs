import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNwdToModelData } from '../index.mjs';

// Deterministic mutation smoke: the full nightly fuzz campaign is intentionally
// outside the default suite, but CI must prove arbitrary inputs terminate within
// the parser budgets without uncaught exceptions.
let state = 0x51a7c0de;
const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state; };
const fixture = readFileSync(new URL('../../../test/fixtures/native-sample.nwc', import.meta.url));

test('mutated and random NWD inputs are rejected or parsed within fixed budgets', { timeout: 20000 }, () => {
  for (let i = 0; i < 60; i++) {
    const bytes = Buffer.from(fixture);
    const flips = 1 + (next() % 16);
    for (let j = 0; j < flips; j++) bytes[next() % bytes.length] ^= 1 + (next() % 255);
    try { parseNwdToModelData(bytes, { maxOutputBytes: 8 * 1024 * 1024, maxStreams: 200, maxDecodeSteps: 2_000_000 }); }
    catch (error) { assert.ok(error instanceof Error); }
  }
  for (let i = 0; i < 120; i++) {
    const bytes = Buffer.alloc(next() % 512);
    for (let j = 0; j < bytes.length; j++) bytes[j] = next() & 255;
    try { parseNwdToModelData(bytes, { maxOutputBytes: 1024 * 1024, maxStreams: 100, maxDecodeSteps: 100_000 }); }
    catch (error) { assert.ok(error instanceof Error); }
  }
});
