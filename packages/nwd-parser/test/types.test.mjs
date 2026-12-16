import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as api from '../index.mjs';

const declarations = fileURLToPath(new URL('../index.d.ts', import.meta.url));
const runtimeDeclarations = /^export (?:declare )?(?:class|function|const)\s+([A-Za-z_$][\w$]*)/gm;

test('index.d.ts declares exactly the public runtime exports with concrete types', () => {
  const source = readFileSync(declarations, 'utf8');
  const declared = new Set([...source.matchAll(runtimeDeclarations)].map((match) => match[1]));
  assert.deepEqual([...declared].sort(), Object.keys(api).sort());
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /\bany\b/);
  const unknownUses = code.split(/\r?\n/).filter((line) => /\bunknown\b/.test(line));
  assert.equal(unknownUses.length, 1);
  assert.match(unknownUses[0], /isModelSource\(value: unknown\): value is ModelSource/);
});

test('the declarations type-check under strict NodeNext settings', (t) => {
  const tsc = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url));
  if (!existsSync(tsc)) return t.skip('TypeScript is not installed at the workspace root.');
  const fixture = fileURLToPath(new URL('public-api.types.ts', import.meta.url));
  try {
    execFileSync(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext',
      '--moduleResolution', 'NodeNext', '--lib', 'ES2022,DOM', fixture], { stdio: 'pipe', encoding: 'utf8' });
  } catch (error) {
    assert.fail(String(error.stdout ?? '') + String(error.stderr ?? '') + String(error.message));
  }
});
