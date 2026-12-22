import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(join(root, name), 'utf8');
const workflows = ['check.yml', 'deploy-demo.yml', 'release.yml', 'verify-published.yml'];
const readWorkflow = (name) => read('.github/workflows/' + name);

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

test('every workflow action is pinned to a full commit SHA with a version comment', () => {
  for (const name of workflows) {
    const text = readWorkflow(name);
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(?:-\s+)?uses:\s*(\S+)(?:\s+#\s*(\S+))?\s*$/.exec(line);
      if (!match) continue;
      count++;
      assert.match(match[1], /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/, name + ': ' + line);
      assert.match(match[2] || '', /^v\d/, name + ' must document the action version: ' + line);
    }
    assert.ok(count > 0, 'No action pins found in ' + name);
    assert.doesNotMatch(text, /permissions:\s*write-all/);
    assert.doesNotMatch(text, /pull_request_target/);
    assert.doesNotMatch(text, /\bsecrets\./);
  }
});

test('check.yml covers identity, audit, Node 24 parser packages and declarations', () => {
  const text = readWorkflow('check.yml');
  for (const token of ['npm run verify:public', 'npm run verify:identity', 'npm audit --audit-level=high',
    'node scripts/test-packages-isolated.mjs', 'npm run typecheck:packages', 'npm run build:demo', 'npm run test:browser']) {
    assert.ok(text.includes(token), 'check.yml is missing ' + token);
  }
  assert.match(text, /on: \[push, pull_request, workflow_dispatch\]/);
  assert.doesNotMatch(text, /node-version:\s*20\b/);
  const packages = jobBlock(text, 'packages');
  assert.match(packages, /node: \[24\]/);
  assert.match(packages, /matrix\.node/);
  assert.match(packages, /test-packages-isolated\.mjs/);
  assert.match(packages, /typecheck:packages/);
  assert.deepEqual(permissionsOf(packages), { contents: 'read' });
  for (const name of ['windows', 'linux']) {
    const job = jobBlock(text, name);
    assert.deepEqual(permissionsOf(job), { contents: 'read' });
    const populateCache = job.indexOf('npm ci --ignore-scripts --no-audit --no-fund');
    const reinstallOffline = job.indexOf('npm ci --offline --ignore-scripts --no-audit --no-fund');
    assert.ok(populateCache >= 0 && reinstallOffline > populateCache, name + ' must replay npm ci from the cache');
    assert.ok(job.indexOf('npm run verify:public') > reinstallOffline, name + ' must verify the offline install');
  }
  assert.match(text, /^permissions:\n  contents: read$/m);
});

test('deploy-demo keeps Pages and OIDC write permissions only on the deploy job', () => {
  const text = readWorkflow('deploy-demo.yml');
  assert.match(text, /^permissions: \{\}$/m);
  assert.deepEqual(permissionsOf(jobBlock(text, 'build')), { contents: 'read', pages: 'write' });
  assert.deepEqual(permissionsOf(jobBlock(text, 'deploy')), { pages: 'write', 'id-token': 'write' });
  assert.match(jobBlock(text, 'deploy'), /name: github-pages/);
  assert.match(text, /actions\/configure-pages@/);
  assert.match(text, /actions\/upload-pages-artifact@/);
  assert.match(text, /actions\/deploy-pages@/);
});

test('release build and smoke jobs have no write permissions or publish secrets', () => {
  const text = readWorkflow('release.yml');
  assert.match(text, /^on:\n(?:  # [^\n]*\n)*  workflow_dispatch:$/m);
  assert.match(text, /^permissions:\n  contents: read$/m);
  const build = jobBlock(text, 'build');
  const smoke = jobBlock(text, 'smoke');
  assert.deepEqual(permissionsOf(build), { contents: 'read' });
  assert.deepEqual(permissionsOf(smoke), { contents: 'read' });
  assert.match(build, /needs: validate/);
  assert.match(smoke, /needs: \[validate, build\]/);
  for (const block of [build, smoke]) {
    assert.doesNotMatch(block, /^\s+environment:/m);
    assert.doesNotMatch(block, /id-token: write|attestations: write|contents: write/);
  }
  for (const token of ['npm ci --ignore-scripts --no-audit --no-fund', 'npm run verify:public', 'npm run verify:identity',
    'npm run build:all', 'npm run build:exe', 'NODE_DISTRIBUTION_LICENSE', 'npm run release:windows',
    'pack-npm-release.mjs', 'actions/upload-artifact@']) {
    assert.ok(build.includes(token), 'release build is missing: ' + token);
  }
  assert.match(smoke, /scripts\/smoke-release-windows\.mjs/);
  assert.match(smoke, /actions\/download-artifact@/);
});

test('release validation checks tag, main ancestry and a successful check.yml run', () => {
  const validate = jobBlock(readWorkflow('release.yml'), 'validate');
  assert.deepEqual(permissionsOf(validate), { contents: 'read', actions: 'read' });
  for (const token of ['release-identity.mjs', 'GITHUB_REF_NAME', 'expected_tag', 'merge-base --is-ancestor',
    'origin/main', 'gh run list', '--workflow check.yml', '--event push', '--branch main', '--status success']) {
    assert.ok(validate.includes(token), 'release validation is missing ' + token);
  }
});

test('release publication is gated by environment and downstream of smoke and npm', () => {
  const text = readWorkflow('release.yml');
  const draft = jobBlock(text, 'draft-release');
  const npm = jobBlock(text, 'publish-npm');
  const final = jobBlock(text, 'publish-release');
  assert.match(draft, /^    environment: release$/m);
  assert.match(npm, /^    environment: release$/m);
  assert.match(final, /^    environment: release$/m);
  assert.match(draft, /needs: \[validate, build, smoke\]/);
  assert.match(npm, /needs: \[validate, build, smoke, draft-release\]/);
  assert.match(final, /needs: \[validate, draft-release, publish-npm\]/);
  assert.deepEqual(permissionsOf(draft), { contents: 'write', 'id-token': 'write', attestations: 'write' });
  assert.deepEqual(permissionsOf(npm), { contents: 'read', 'id-token': 'write' });
  assert.deepEqual(permissionsOf(final), { contents: 'write' });
  assert.match(draft, /actions\/attest-build-provenance@/);
  assert.match(draft, /gh release create .*--draft.*--prerelease.*--verify-tag.*--notes-file docs\/RELEASE-NOTES\.md/);
  assert.match(read('scripts/smoke-release-windows.mjs'), /checkViewerExample\(files\['Demo\.html'\]/);
  assert.match(draft, /verify-release-assets\.mjs release-assets --draft-json/);
  assert.match(final, /--draft=false --prerelease/);
  assert.match(draft, /--json isDraft,isPrerelease,tagName,assets/);
  assert.match(final, /\.isPrerelease == true/);
  assert.doesNotMatch(text, /NPM_TOKEN/);
  assert.match(npm, /publish-npm-release\.mjs npm-release --verify-only/);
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

test('optional transformers tests skip rather than fail with 503', () => {
  const api = read('test/api.test.mjs');
  assert.match(api, /import\.meta\.resolve\('@huggingface\/transformers'\)/);
  assert.match(api, /t\.skip\('Optional @huggingface\/transformers not staged'\)/);
  assert.match(api, /tryFastInterpret\(query\) === null/);
});

test('published binaries are pinned and checked before smoke testing with read-only access', () => {
  const workflow = readWorkflow('verify-published.yml');
  assert.match(workflow, /workflow_dispatch:/);
  const job = jobBlock(workflow, 'verify');
  assert.deepEqual(permissionsOf(job), { contents: 'read' });
  const check = job.indexOf('Get-FileHash');
  const verify = job.indexOf('scripts/verify-release-assets.mjs');
  assert.ok(check > 0 && verify > check && job.indexOf('scripts/smoke-release-windows.mjs') > verify);
  assert.match(job, /--published-json/);
  assert.doesNotMatch(job, /npm publish|gh release (create|upload|edit)/);
});
