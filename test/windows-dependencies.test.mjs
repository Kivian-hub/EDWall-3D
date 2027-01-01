import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtimeDependency } from '../scripts/windows-dependencies.mjs';
import { desktop, dependencies, pdfAssets } from '../scripts/notices.mjs';
import { readFileSync } from 'node:fs';

test('Windows office uses the server XLSX reader and the local PDF worker', () => {
  const paths = dependencies(desktop);
  for (const name of ['read-excel-file','saxen','unzipper-esm','worker-f']) {
    assert.ok(paths.includes('node_modules/'+name), name);
  }
  assert.ok(!paths.includes('node_modules/pdfjs-dist'));
  assert.deepEqual(pdfAssets, ['LICENSE','build/pdf.min.mjs','build/pdf.worker.min.mjs']);
  for (const file of pdfAssets) {
    const name = 'node_modules/pdfjs-dist/'+file;
    const bytes = readFileSync(new URL('../'+name,import.meta.url));
    assert.equal(runtimeDependency(name,bytes),bytes);
  }
  for (const name of ['saxen/dist/index.cjs','unzipper-esm/dist/BufferStream.js','read-excel-file/modules/index.js','worker-f/commonjs/index.js']) {
    const file = 'node_modules/'+name;
    const data = Buffer.from('x\n//# sourceMappingURL='+name.split('/').pop()+'.map\n');
    assert.equal(runtimeDependency(file,data).toString(),'x\n');
    assert.throws(()=>runtimeDependency(file,Buffer.concat([data,Buffer.from('x')])));
    assert.throws(()=>runtimeDependency(file,Buffer.from('x\n//# sourceMappingURL=else.js.map')));
    assert.throws(()=>runtimeDependency('node_modules/unrelated/dist/index.js',data));
  }
});

test('Windows delivery omits developer files and preserves exact notices and binary input', () => {
  const bytes = Buffer.from('sourceMappingURL=test.js.map');
  for (const name of ['jszip/.jekyll-metadata','sql.js/.devcontainer/Dockerfile','pg-protocol/dist/b.js',
    'pg-protocol/dist/inbound-parser.test.js','pg-protocol/dist/outbound-serializer.test.js',
    'split2/bench.js','pg-types/Makefile','jszip/deps.js','x/dist/main.js.map','a/tests/index.js']) {
    assert.equal(runtimeDependency('node_modules/'+name, bytes),null);
  }
  for (const name of ['x/LICENSE.md','x/LICENSE.markdown','x/NOTICE','x/module.wasm','x/a.dll']) {
    assert.equal(runtimeDependency('node_modules/'+name, bytes),bytes);
  }
});
test('Only exact trailing directives in known unsigned JS copies are removed', () => {
  const name = 'node_modules/pg-protocol/dist/parser.js';
  const data = Buffer.from('let a = 1;\n//# sourceMappingURL=parser.js.map');
  const copy = Buffer.from(data);
  assert.equal(runtimeDependency(name,data).toString(),'let a = 1;\n');
  assert.deepEqual(data,copy);
  assert.throws(()=>runtimeDependency('node_modules/x/dist/parser.js',data));
  for (const text of [data+'x', 'sourceMappingURL=other\n'+data,'// SIG # Begin signature block\n'+data,
    String(data).replace('parser.js.map','other.js.map')]) assert.throws(()=>runtimeDependency(name,Buffer.from(text)));
});
