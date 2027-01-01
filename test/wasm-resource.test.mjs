import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { wasmResource } from '../src/wasm-resource.js';

for (const id of ['sql.js/dist/sql-wasm-browser.wasm', 'web-ifc/web-ifc.wasm']) {
  test('Offline engine decompresses once and preserves bytes: '+id, () => {
    const binary = readFileSync(createRequire(import.meta.url).resolve(id));
    const url = wasmResource('data:application/gzip;base64,'+gzipSync(binary).toString('base64'));
    assert.equal(url(), 'data:application/wasm;base64,'+binary.toString('base64'));
    assert.equal(url(), url());
    assert.equal(wasmResource('/files/engine.wasm')(), '/files/engine.wasm');
  });
}
