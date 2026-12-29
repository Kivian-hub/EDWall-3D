import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runtimeDependency } from '../scripts/windows-dependencies.mjs';

test('Windows delivery omits developer files and preserves exact notices and binary input', () => {
  const bytes = Buffer.from('sourceMappingURL=test.js.map');
  for (const name of ['jszip/.jekyll-metadata','sql.js/.devcontainer/Dockerfile','pg-protocol/dist/b.js',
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
