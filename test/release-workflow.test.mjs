import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const readWorkflow = (name) => read('.github/workflows/' + name);
const frozen = ['deploy-demo.yml', 'release.yml', 'verify-published.yml'];

function jobBlock(workflow, name) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp('^  ' + name + ':\\s*$').test(line));
  assert.ok(start >= 0, 'Missing workflow job: ' + name);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index]) || /^\S/.test(lines[index])) { end = index; break; }
  }
  return lines.slice(start, end).join('\n');
}

function permissionsOf(block) {
  const lines = block.split(/\r?\n/);
  const start = lines.findIndex((line) => line === '    permissions:');
  assert.ok(start >= 0, 'Missing job-level permissions block');
  const result = {};
  for (let index = start + 1; index < lines.length && lines[index].startsWith('      '); index++) {
    const [key, ...value] = lines[index].trim().split(':');
    result[key] = value.join(':').trim();
  }
  return result;
}

test('check.yml actions are pinned to full commit SHAs and read-only; no publication workflow actions remain', () => {
  const text = readWorkflow('check.yml');
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:-\s+)?uses:\s*(\S+)(?:\s+#\s*(\S+))?\s*$/.exec(line);
    if (!match) continue;
    count++;
    assert.match(match[1], /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/, 'check.yml: ' + line);
    assert.match(match[2] || '', /^v\d/, 'check.yml must document action version: ' + line);
  }
  assert.ok(count > 0, 'No action pins found in check.yml');
  assert.doesNotMatch(text, /permissions:\s*write-all|pull_request_target|\bsecrets\./);
});

test('check.yml covers identity, audit, Node 24 parser packages and declarations', () => {
  const text = readWorkflow('check.yml');
  for (const token of ['npm run verify:public', 'npm run verify:identity', 'npm audit --audit-level=high',
    'node scripts/test-packages-isolated.mjs', 'npm run typecheck:packages', 'npm run build:demo', 'npm run test:browser']) {
    assert.ok(text.includes(token), 'check.yml is missing ' + token);
  }
  assert.match(text, /on:\n  push:\n    branches: \[main\]\n  pull_request:\n  workflow_dispatch:\n/);
  assert.doesNotMatch(text, /node-version:\s*20\b/);
  const packages = jobBlock(text, 'packages');
  assert.match(packages, /node: \[24\]/);
  assert.match(packages, /matrix\.node/);
  assert.match(packages, /test-packages-isolated\.mjs/);
  assert.match(packages, /typecheck:packages/);
  assert.deepEqual(permissionsOf(packages), { contents: 'read' });
  for (const name of ['windows', 'linux']) assert.deepEqual(permissionsOf(jobBlock(text, name)), { contents: 'read' });
  assert.match(text, /^permissions:\n  contents: read$/m);
});

test('publication-capable workflows are frozen: manual-only, no permissions, unreachable jobs, no actions', () => {
  for (const name of frozen) {
    const text = readWorkflow(name);
    assert.match(text, /^on:\s*\n\s*workflow_dispatch:\s*$/m, name + ' must be manual-dispatch only');
    assert.doesNotMatch(text, /^\s+(?:push|pull_request|tags|branches):/m, name + ' must not auto-run');
    assert.match(text, /^permissions: \{\}$/m, name + ' must have no top-level permissions');
    assert.match(text, /^    permissions: \{\}$/m, name + ' frozen job must have no permissions');
    assert.match(text, /^    if: \$\{\{ false \}\}$/m, name + ' frozen job must be unreachable');
    assert.doesNotMatch(text, /^\s*-?\s*uses:/m, name + ' must not invoke actions');
    const active = text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n');
    assert.doesNotMatch(active, /gh release|gh run|npm publish|publish-npm-release\.mjs\s+npm-release$|deploy-pages|upload-pages-artifact|configure-pages|attest-build-provenance|actions\/checkout/);
    assert.doesNotMatch(text, /(?:contents|pages|id-token|attestations): write/);
  }
});

test('npm release scripts keep versions and checksums aligned with release identity', () => {
  const pkg = JSON.parse(read('package.json'));
  const helper = read('scripts/npm-release.mjs');
  assert.match(helper, /--provenance/);
  assert.match(helper, /GITHUB_ACTIONS/);
  assert.match(helper, /GITHUB_SHA/);
  assert.match(helper, /tarballFiles/);
  assert.equal(pkg.scripts['build:installer'], 'node scripts/build-installer.mjs');
  assert.equal(pkg.scripts['typecheck:packages'], 'tsc --noEmit -p tsconfig.packages.json');
  assert.doesNotMatch(read('.npmrc'), /audit\s*=\s*false/);
});

test('core search tests run without an optional model or a test skip pattern', () => {
  assert.doesNotMatch(read('scripts/test-suite.mjs'), /--test-skip-pattern|local-assets\.json/);
  assert.ok(JSON.parse(read('scripts/test-files.json')).includes('test/api.test.mjs'));
  for (const file of ['index.html', 'src/main.js', 'src/local-api.js', 'server/server.mjs', 'server/api-routes.mjs']) {
    assert.doesNotMatch(read(file), /ai-search|local-query-model|interpretQuery/i, file);
  }
});
