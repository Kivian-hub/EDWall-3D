import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { verifyNpmRelease } from './npm-release.mjs';
import { SEMVER } from './release-identity.mjs';

const root = resolve(import.meta.dirname, '..');
const scratch = join(process.env.TECTUM_SCRATCH_DIR || join(root, '.local', 'scratch'), 'packages-isolated');
mkdirSync(scratch, { recursive: true });
const temp = mkdtempSync(join(scratch, 'run-'));
const npmCandidates = [
  process.env.npm_execpath,
  join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  resolve(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
].filter(Boolean);
const npmCli = npmCandidates.find((candidate) => existsSync(candidate));
if (!npmCli) throw new Error('npm CLI not found; checked: ' + npmCandidates.join(', '));
const run = (args, cwd) => execFileSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
try {
  const packages = ['nwd-parser', 'rvm-parser'];
  const input = process.argv[2];
  if (input) {
    for (const { filename } of verifyNpmRelease(input).packages) {
      cpSync(join(input, filename), join(temp, filename));
    }
  } else for (const name of packages) {
    const out = run(['pack', '--ignore-scripts', '--json', '--pack-destination', temp], join(root, 'packages', name));
    const packed = JSON.parse(out);
    assert.equal(packed.length, 1);
    assert.ok(packed[0].filename.endsWith('.tgz'));
    assert.ok(!packed[0].files.some((entry) => entry.path.startsWith('test/')), name + ' must not ship tests');
  }
  const tarballs = readdirSync(temp).filter((name) => name.endsWith('.tgz')).sort();
  assert.equal(tarballs.length, 2);
  const consumer = join(temp, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'tectum-parser-consumer', private: true, type: 'module', scripts: { 'tsc-check': 'tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --lib ES2022,DOM types.ts' } }));
  run(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', ...tarballs.map((name) => join(temp, name))], consumer);
  for (const name of packages) {
    const installed = JSON.parse(readFileSync(join(consumer, 'node_modules', '@tectum-3d', name, 'package.json'), 'utf8'));
    assert.equal(installed.name, '@tectum-3d/' + name);
    assert.equal(installed.version, SEMVER);
    assert.deepEqual(installed.dependencies ?? {}, {});
  }
  cpSync(join(root, 'test', 'fixtures', 'native-sample.nwc'), join(consumer, 'native-sample.nwc'));
  writeFileSync(join(consumer, 'check.mjs'), [
    "import assert from 'node:assert/strict';",
    "import { readFileSync } from 'node:fs';",
    "import { ModelSource, isNavisworksBytes, parseNwd, parseNwdToModelData } from '@tectum-3d/nwd-parser';",
    "import { isAttBytes, isRvmBytes, parseAtt, parseRvmToModelData } from '@tectum-3d/rvm-parser';",
    "const nwc = readFileSync(new URL('./native-sample.nwc', import.meta.url));",
    "assert.equal(isNavisworksBytes(nwc), true);",
    "const nwdModel = parseNwd(nwc);",
    "assert.ok(nwdModel.elements.length > 0 && nwdModel.geometries.length > 0 && nwdModel.parts.length > 0);",
    "const source = new ModelSource(nwc.length, (offset, length) => nwc.subarray(offset, offset + length), 4096);",
    "assert.equal(parseNwdToModelData(source).elements.length, nwdModel.elements.length);",
    "const rvm = new TextEncoder().encode('HEAD\\n     1     2\\nTectum 3D RVM Smoke\\nSample Plant\\n16 Dec 2026\\nIlya\\nMODL\\n     1     1\\nSITE\\nPIPEWORK\\nCNTB\\n     1     2\\n/PUMP-101\\n         0.0         0.0         0.0\\n     1\\nPRIM\\n     1     1\\n     2\\n  1.0  0.0  0.0  0.0\\n  0.0  1.0  0.0  0.0\\n  0.0  0.0  1.0  0.0\\n  0.0  0.0  0.0  1.0\\n     0.0     0.0     0.0     1.0     1.0     1.0\\n     2.0     1.0     1.0\\nCNTE\\n     1     2\\nEND:\\n     1     2');",
    "const att = new TextEncoder().encode('NEW /PUMP-101\\n  TYPE := PUMP\\n  DESCRIPTION := Centrifugal Pump\\nEND\\n');",
    "assert.equal(isRvmBytes(rvm), true); assert.equal(isAttBytes(att), true);",
    "assert.ok(parseAtt(att).count >= 1);",
    "const parsed = parseRvmToModelData(rvm, { attInput: att });",
    "assert.ok(parsed.totalTriangles > 0 && parsed.geometries.length > 0 && parsed.elements.length > 0);",
    "console.log(JSON.stringify({ nwdElements: nwdModel.elements.length, rvmElements: parsed.elements.length, rvmTriangles: parsed.totalTriangles }));",
    ''
  ].join('\n'));
  writeFileSync(join(consumer, 'types.ts'), [
    "import { ModelSource, NwdLimitError, NwdParseBudget, parseNwd, parseNwdToModelData, type NwdModelData, NWD_DEFAULT_MAX_OUTPUT_BYTES } from '@tectum-3d/nwd-parser';",
    "import { isRvmBytes, parseRvmToModelData, type RvmModelData } from '@tectum-3d/rvm-parser';",
    "const input = new Uint8Array(0);",
    "const parsed: NwdModelData = parseNwd(input, { maxOutputBytes: NWD_DEFAULT_MAX_OUTPUT_BYTES, maxStreams: 1, maxDecodeSteps: 100 });",
    "const budget: NwdParseBudget = new NwdParseBudget({ maxOutputBytes: 1024, maxStreams: 2, maxDecodeSteps: 100 });",
    "const source: ModelSource = new ModelSource(0, () => new Uint8Array(0));",
    "const same: NwdModelData = parseNwdToModelData(source, { budget });",
    "const rvm: RvmModelData = parseRvmToModelData(input, { coordinateToOrigin: false });",
    "const err: NwdLimitError = new NwdLimitError('maxOutputBytes', 1, 2);",
    "const name: string = err.limitName; const ok: boolean = isRvmBytes(input);",
    "void [parsed, same, rvm, name, ok];",
    ''
  ].join('\n'));
  const check = JSON.parse(execFileSync(process.execPath, ['check.mjs'], { cwd: consumer, encoding: 'utf8' }).trim().split(/\r?\n/).at(-1));
  assert.ok(check.nwdElements > 0 && check.rvmTriangles > 0);
  const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!existsSync(tsc)) throw new Error('TypeScript devDependency is missing: npm install');
  execFileSync(process.execPath, [tsc, '--noEmit', '--strict', '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--lib', 'ES2022,DOM', 'types.ts'], { cwd: consumer, stdio: 'inherit' });
  console.log(JSON.stringify({ ok: true, packages: tarballs, check }, null, 2));
} finally {
  if (!process.env.TECTUM_KEEP_ISOLATED) rmSync(temp, { recursive: true, force: true });
}
