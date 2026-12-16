import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSha256, sha256Hex } from '../core/sha256.mjs';

test('sha256Hex matches RFC 6234 vectors and node:crypto across UTF-8 and binary inputs', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

  for (const sample of [
    'Насосная станция · V3_NE_HI',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(64),
    'x'.repeat(10000)
  ]) {
    assert.equal(sha256Hex(sample), createHash('sha256').update(sample, 'utf8').digest('hex'));
  }

  const binary = new Uint8Array(12345);
  for (let i = 0; i < binary.length; i++) binary[i] = (i * 31 + 7) & 0xff;
  const expected = createHash('sha256').update(binary).digest('hex');
  assert.equal(sha256Hex(binary), expected);

  const stream = createSha256();
  for (let i = 0; i < binary.length; i += 73) {
    stream.update(binary.subarray(i, Math.min(i + 73, binary.length)));
  }
  assert.equal(stream.digestHex(), expected);
});
