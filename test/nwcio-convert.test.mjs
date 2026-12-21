import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveNwcioConverter, convertNavisworksToIfc } from '../server/nwcio-convert.mjs';
import { NAVISWORKS_CONVERSION_HINT } from '../src/navisworks-conversion-hint.js';
import * as nwdParser from '@edwall-3d/nwd-parser';

const FAKE_CONVERTER = `
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const mode = args[0];
const counter = args[1];
const input = args[args.length - 4];
const output = args[args.length - 3];
const schemaFlag = args[args.length - 2];
const schema = args[args.length - 1];
appendFileSync(counter, mode + ' ' + input + '\\n');
if (mode === 'fail') {
  process.stderr.write('InvalidDataException: broken container\\n');
  process.exit(3);
}
if (mode === 'slow') {
  setTimeout(() => process.exit(0), 10000);
} else {
  writeFileSync(output, 'ISO-10303-21;\\n' + schemaFlag + ' ' + schema + '\\nEND-ISO-10303-21;\\n');
  process.exit(0);
}
`;

async function makeFixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nwcio-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fakeScript = join(dir, 'fake-nwcio.mjs');
  await writeFile(fakeScript, FAKE_CONVERTER, 'utf8');
  const counter = join(dir, 'calls.txt');
  const input = join(dir, 'model.nwd');
  await writeFile(input, '#LcUStream-V1.1 binary double release C lichunk-008\n');
  const output = join(dir, 'model.mesh.gz.ifc');
  return { dir, fakeScript, counter, input, output };
}

function fakeConverter(fakeScript, mode, counter) {
  return { command: process.execPath, args: [fakeScript, mode, counter] };
}

test('NAVISWORKS_CONVERSION_HINT is app-owned and not part of the nwd-parser API', () => {
  assert.equal(typeof NAVISWORKS_CONVERSION_HINT, 'string');
  assert.ok(NAVISWORKS_CONVERSION_HINT.length > 0);
  assert.equal('NAVISWORKS_CONVERSION_HINT' in nwdParser, false);
});

test('resolveNwcioConverter находит self-contained exe в runtime/nwcio', async (t) => {
  const { dir } = await makeFixture(t);
  const exe = join(dir, 'runtime', 'nwcio', 'NwcIO.Cli.exe');
  await mkdir(join(dir, 'runtime', 'nwcio'), { recursive: true });
  await writeFile(exe, 'fake');
  const found = resolveNwcioConverter({ root: dir, env: {} });
  assert.deepEqual(found, { command: exe, args: [] });
});

test('resolveNwcioConverter запускает dll через dotnet', async (t) => {
  const { dir } = await makeFixture(t);
  const dll = join(dir, 'runtime', 'nwcio', 'NwcIO.Cli.dll');
  await mkdir(join(dir, 'runtime', 'nwcio'), { recursive: true });
  await writeFile(dll, 'fake');
  const found = resolveNwcioConverter({ root: dir, env: {} });
  assert.deepEqual(found, { command: 'dotnet', args: [dll] });
});

test('resolveNwcioConverter учитывает NWCIO_PATH (exe и dll)', async (t) => {
  const { dir } = await makeFixture(t);
  const exe = join(dir, 'custom', 'nwcio.exe');
  await mkdir(join(dir, 'custom'), { recursive: true });
  await writeFile(exe, 'fake');
  assert.deepEqual(resolveNwcioConverter({ root: dir, env: { NWCIO_PATH: exe } }), { command: exe, args: [] });
  const dll = join(dir, 'custom', 'NwcIO.Cli.dll');
  await writeFile(dll, 'fake');
  assert.deepEqual(resolveNwcioConverter({ root: dir, env: { NWCIO_PATH: dll } }), { command: 'dotnet', args: [dll] });
});

test('resolveNwcioConverter возвращает null без конвертера', async (t) => {
  const { dir } = await makeFixture(t);
  assert.equal(resolveNwcioConverter({ root: dir, env: {} }), null);
});

test('resolveNwcioConverter запускает JS-обёртку через Node', async (t) => {
  const { dir, fakeScript } = await makeFixture(t);
  const found = resolveNwcioConverter({ root: dir, env: { NWCIO_PATH: fakeScript } });
  assert.deepEqual(found, { command: process.execPath, args: [fakeScript] });
});

test('convertNavisworksToIfc конвертирует файл и передаёт схему IFC4', async (t) => {
  const { fakeScript, counter, input, output } = await makeFixture(t);
  const result = await convertNavisworksToIfc(input, output, { converter: fakeConverter(fakeScript, 'ok', counter) });
  assert.equal(result.reused, false);
  const text = await readFile(output, 'utf8');
  assert.ok(text.includes('ISO-10303-21'));
  assert.ok(text.includes('--ifc-schema IFC4'));
  const calls = await readFile(counter, 'utf8');
  assert.equal(calls.trim().split('\n').length, 1);
});

test('convertNavisworksToIfc повторно использует свежий результат', async (t) => {
  const { fakeScript, counter, input, output } = await makeFixture(t);
  const converter = fakeConverter(fakeScript, 'ok', counter);
  await convertNavisworksToIfc(input, output, { converter });
  const second = await convertNavisworksToIfc(input, output, { converter });
  assert.equal(second.reused, true);
  const calls = await readFile(counter, 'utf8');
  assert.equal(calls.trim().split('\n').length, 1);
});

test('convertNavisworksToIfc переконвертирует, если исходник новее результата', async (t) => {
  const { fakeScript, counter, input, output } = await makeFixture(t);
  const converter = fakeConverter(fakeScript, 'ok', counter);
  await convertNavisworksToIfc(input, output, { converter });
  const future = new Date(Date.now() + 60000);
  await utimes(input, future, future);
  const second = await convertNavisworksToIfc(input, output, { converter });
  assert.equal(second.reused, false);
  const calls = await readFile(counter, 'utf8');
  assert.equal(calls.trim().split('\n').length, 2);
});

test('convertNavisworksToIfc без конвертера сообщает понятную ошибку', async (t) => {
  const { input, output } = await makeFixture(t);
  await assert.rejects(
    convertNavisworksToIfc(input, output, { converter: null }),
    (err) => err.message.includes('NwcIO') && err.message === NAVISWORKS_CONVERSION_HINT
  );
});

test('convertNavisworksToIfc передаёт ошибку конвертера с кодом и stderr', async (t) => {
  const { fakeScript, counter, input, output } = await makeFixture(t);
  await assert.rejects(
    convertNavisworksToIfc(input, output, { converter: fakeConverter(fakeScript, 'fail', counter) }),
    (err) => err.message.includes('broken container') && !existsSync(output)
  );
});

test('convertNavisworksToIfc прерывает зависший конвертер по таймауту', async (t) => {
  const { fakeScript, counter, input, output } = await makeFixture(t);
  await assert.rejects(
    convertNavisworksToIfc(input, output, { converter: fakeConverter(fakeScript, 'slow', counter), timeoutMs: 400 }),
    (err) => /таймаут|превысил/i.test(err.message)
  );
  assert.equal(existsSync(output), false);
});
