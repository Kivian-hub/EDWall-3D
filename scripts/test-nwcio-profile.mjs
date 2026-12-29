// Mandatory local Windows profile. Use two separately staged builds and a new evidence directory.
// npm run test:converter -- <base> <with-converter> <new-directory>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import JSZip from 'jszip';
import { localFilePath } from '../server/local-policy.mjs';
import { converterFiles, stageConverter } from './stage-converter.mjs';

const root = resolve(import.meta.dirname, '..');
assert.equal(process.platform, 'win32', 'The NwcIO Portable launcher requires Windows');
assert.equal(process.argv.length, 5, 'Supply base, optional and new evidence directory paths');
const [base, plus, evidence] = process.argv.slice(2).map(path => resolve(localFilePath(path)));
const source = join(root, 'runtime', 'nwcio');
const sample = join(root, 'test', 'fixtures', 'sample.nwc');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => readFileSync(file);
const fileHash = file => sha(read(file));
const json = path => JSON.parse(read(path));
const fixtureHash = 'c52a7144255b502181e77e0370ff541cc5f1b303bf8b0addfcaf7aab0b5fd62d';
const cli = 'NwcIO.Cli.exe';
const cliHash = 'd3bebd37beb97699a8d330aee67e8daddebe2180049e5baac2149ab8ac2ca895';
const version = 'nwcio 0.19.0+8e978abd3cf7c6faf4691cf57a55823e9b2e5975';
const launcher = 'Convert-NWD-to-IFC.cmd';
const converter = 'NWD-Converter';
mkdirSync(evidence);
const write = (name, bytes) => {
  const path = join(evidence, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: 'wx' });
};
const record = (name, data) => write(name + '.json', JSON.stringify(data, null, 2));
const env = {
  ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE: 'true',
  DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', DOTNET_CLI_HOME: evidence,
  EDWALL_NONINTERACTIVE: '1', EDWALL_REQUIRE_NWCIO: '1', NWCIO_ENABLED: '1',
  TEMP: evidence, TMP: evidence, TMPDIR: evidence
};
delete env.NWCIO_PATH;
function run(name, command, args, expected = 0, options = {}) {
  const start = performance.now();
  const child = spawnSync(command, args, {
    cwd: evidence, env, windowsHide: true, encoding: 'utf8', timeout: 90000, ...options
  });
  const metrics = { name, command, args, cwd: options.cwd || evidence, seconds: (performance.now() - start) / 1000,
    pid: child.pid, exit: child.status, signal: child.signal, expected, error: child.error?.message };
  record(name, metrics);
  write(name + '.stdout', child.stdout || '');
  write(name + '.stderr', child.stderr || '');
  console.log(JSON.stringify(metrics));
  if (child.error) throw child.error;
  assert.equal(child.status, expected, name);
  return child.stdout || '';
}

// Presence is not signature or publisher validation. No online revocation lookup.
function binary(file) {
  const data = read(file);
  const pe = data.readUInt32LE(60);
  assert.equal(data.readUInt32LE(pe), 0x4550);
  const header = pe + 24;
  const kind = data.readUInt16LE(header);
  assert.ok([0x10b, 0x20b].includes(kind));
  const entry = header + (kind === 0x20b ? 112 : 96) + 4 * 8;
  const offset = data.readUInt32LE(entry);
  const size = data.readUInt32LE(entry + 4);
  assert.ok(offset + size <= data.length);
  return { sha256: sha(data), bytes: data.length, peCertificateBytes: size,
    publisher: 'unverified', signatureTrust: 'not evaluated' };
}

async function archive(stage, name, includeConverter) {
  const pins = json(join(stage, 'SHA256.json'));
  const files = readdirSync(stage, { recursive: true }).filter(key => {
    const stat = lstatSync(join(stage, key));
    assert.ok(stat.isDirectory() || stat.isFile());
    return stat.isFile();
  }).map(key => key.replaceAll('\\', '/')).sort();
  assert.deepEqual(files, [...Object.keys(pins), 'SHA256.json'].sort());
  assert.equal(files.length, includeConverter ? 28 : 18);
  const extras = files.filter(key => key.startsWith(converter + '/'));
  assert.deepEqual(extras, includeConverter
    ? [...Object.keys(converterFiles), 'README.txt', launcher].map(file => converter + '/' + file).sort() : []);
  const zip = new JSZip();
  for (const key of files) {
    assert.doesNotMatch(key, /(^|\/)\.|\.map$|\.pdb$|\.exe$|\.xml$|node_modules|__pycache__|\.log$|\.bak$/i);
    const bytes = read(join(stage, key));
    if (key === 'EDWall-3D.html') assert.doesNotMatch(bytes.toString(), /test:portable|test:converter|scripts\/test-suite\.mjs|scripts\/test-nwcio-profile\.mjs/);
    if (key !== 'SHA256.json') assert.equal(sha(bytes), pins[key], key);
    if (['README.txt', 'START.md', converter + '/README.txt'].includes(key)) {
      const guide = bytes.toString('utf8');
      assert.match(guide, /[А-Яа-я]/);
      assert.match(guide, /[a-z]/);
      assert.doesNotMatch(guide, /NWCIO_PATH|NWCIO_ENABLED|Tectum|runtime[\\/]|\bEW03\b|sourceMappingURL/i);
      if (key === 'README.txt') {
        assert.ok(guide.includes(includeConverter ? 'NWD-Converter/README.txt' : 'This edition has no converter'));
        assert.ok(guide.includes(includeConverter ? 'Для конвертера нужны Windows' : 'В этой версии нет конвертера'));
      }
    }
    zip.file(key, bytes, { createFolders: false, date: new Date('2026-01-01T00:00:00Z') });
  }
  const output = name + '.zip';
  write(output, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }));
  const bytes = read(join(evidence, output));
  const loaded = await JSZip.loadAsync(bytes, { checkCRC32: true });
  assert.deepEqual(Object.keys(loaded.files).sort(), files);
  for (const key of files) {
    const content = await loaded.file(key).async('nodebuffer');
    assert.ok(content.equals(read(join(stage, key))), key);
    write(join(name, key), content);
  }
  return { name, output, sha256: sha(bytes), count: files.length, pins };
}

assert.equal(fileHash(sample), fixtureHash);
for (const [file, pin] of Object.entries({ ...converterFiles, [cli]: cliHash })) {
  assert.ok(lstatSync(join(source, file)).isFile(), file);
  assert.equal(fileHash(join(source, file)), pin, file);
}
const basic = await archive(base, 'EDWall-3D Portable', false);
const optional = await archive(plus, 'EDWall-3D Portable with NwcIO', true);
for (const [key, value] of Object.entries(basic.pins)) {
  if (key !== 'README.txt') assert.equal(optional.pins[key], value, key);
}
const unpacked = join(evidence, optional.name, converter);
const reference = join(evidence, 'reference');
stageConverter(source, reference);
for (const name of [...Object.keys(converterFiles), launcher, 'README.txt']) {
  assert.equal(fileHash(join(unpacked, name)), fileHash(join(reference, name)), name);
}
const manifest = json(join(unpacked, 'NwcIO.Cli.deps.json'));
const packages = manifest.targets[manifest.runtimeTarget.name];
const binaries = {};
for (const pkg of Object.values(packages)) {
  for (const name of Object.keys(pkg.runtime)) {
    const file = name.split('/').at(-1);
    binaries[file] = binary(join(unpacked, file));
    assert.equal(binaries[file].sha256, converterFiles[file]);
  }
}
assert.equal(Object.keys(binaries).length, 4);
binaries[cli] = { ...binary(join(source, cli)), sourceOnly: true };
const runtimes = run('runtimes', 'dotnet', ['--list-runtimes']).split(/\r?\n/).filter(line => line.startsWith('Microsoft.NETCore.App '));
assert.ok(runtimes.some(line => line.includes(' 8.0.')));
assert.equal(run('exe-version', join(source, cli), ['--version']).trim(), version);
assert.equal(run('dll-version', 'dotnet', [join(unpacked, 'NwcIO.Cli.dll'), '--version']).trim(), version);

// Try both a missing and a changed dependency.
const altered = join(evidence, 'altered');
const rejected = join(evidence, 'rejected');
mkdirSync(altered);
for (const file of Object.keys(converterFiles)) {
  if (file !== 'NwcIO.dll') write(join('altered', file), read(join(unpacked, file)));
}
assert.throws(() => stageConverter(altered, rejected), { code: 'ENOENT' });
assert.ok(!existsSync(rejected));
write(join('altered', 'NwcIO.dll'), 'changed synthetic bytes');
assert.throws(() => stageConverter(altered, rejected), /Unexpected converter file contents/);
assert.ok(!existsSync(rejected));

// Run the actual offline launcher from the extracted ZIP.
// The command and relative fixture paths are constant. No shell interpolation of caller-supplied paths.
const cmd = join(process.env.SystemRoot, 'System32', 'cmd.exe');
const args = ['/d', '/v:off', '/s', '/c'];
function launch(name, input, expected, overrides = {}) {
  const output = run(name, cmd, [...args, '"' + launcher + ' ' + input + '"'], expected, {
    cwd: unpacked, windowsVerbatimArguments: true, env: { ...env, ...overrides }
  });
  assert.doesNotMatch(output, /NWCIO_PATH|\.dll|\.pdb|\.mjs|Exception|[A-Z]:\\/);
  assert.match(output, /[А-Яа-я]/);
  assert.match(output, /[a-z]/);
  return output;
}
const copy = join(evidence, 'Модель 1.nwc');
const result = join(evidence, 'Модель 1.ifc');
const inputArg = '"..\\..\\Модель 1.nwc"';
write('Модель 1.nwc', read(sample));
const bareEnv = Object.fromEntries(Object.keys(env).filter(key => key.toLowerCase() === 'path')
  .map(key => [key, join(process.env.SystemRoot, 'System32')]));
assert.match(launch('no-runtime', inputArg, 1, bareEnv), /\.NET Runtime 8/);
assert.equal(fileHash(copy), fixtureHash);
assert.ok(!existsSync(result));
assert.match(launch('no-input', '', 1), /NWD.*NWC/);
assert.match(launch('wrong-type', 'README.txt', 1), /NWD.*NWC/);
write('broken.nwc', '#LcUStream-V1.1 binary double release C lichunk-008\n');
const broken = fileHash(join(evidence, 'broken.nwc'));
assert.match(launch('invalid', '..\\..\\broken.nwc', 1), /Conversion failed/);
assert.equal(fileHash(join(evidence, 'broken.nwc')), broken);
assert.ok(!existsSync(join(evidence, 'broken.ifc')));
assert.match(launch('success', inputArg, 0), /Open the new IFC/);
const converted = read(result).toString();
assert.match(converted, /FILE_SCHEMA.*IFC4/);
assert.match(converted, /IFCBUILDINGELEMENTPROXY\(.*'BoxMesh'/);
assert.match(converted, /'TriangleCount'.*IFCINTEGER\(12\)/);
assert.match(converted, /'VertexCount'.*IFCINTEGER\(8\)/);
const originalIfc = fileHash(result);
assert.match(launch('collision', inputArg, 1), /already exists/);
assert.equal(fileHash(result), originalIfc);
assert.deepEqual(readdirSync(evidence).filter(file => file.endsWith('.ifc')), ['Модель 1.ifc']);
assert.equal(fileHash(copy), fixtureHash);
assert.equal(fileHash(sample), fixtureHash);
assert.equal(sha(read(join(unpacked, 'README.txt'))), optional.pins[converter + '/README.txt']);
const api = run('api', process.execPath, ['--test', '--test-reporter=spec', 'test/navisworks-api.test.mjs'], 0, { cwd: root });
assert.match(api, /реальный конвертер NwcIO/);
assert.match(api, /Disabled NwcIO/);
assert.match(api, /skipped 0\b/);
const report = {
  node: process.version, platform: process.platform, architecture: process.arch,
  version, packages, runtimes, binaries, engine: json(join(unpacked, 'NwcIO.Cli.runtimeconfig.json')),
  fixtureHash, originalIfc, basic, optional, rejectedMissing: true, rejectedChanged: true,
  sourceInventory: readdirSync(source).sort().map(file => ({ file, sha256: fileHash(join(source, file)), included: Object.hasOwn(converterFiles, file) })),
  limits: 'Synthetic local geometry and inventory only. No tag fidelity, publishing rights, publisher trust, clean machine or independent acceptance claim.'
};
record('inventory', report);
console.log('Verified both ZIPs, real NwcIO, missing runtime, invalid input, collision, original bytes and mandatory API tests.');
