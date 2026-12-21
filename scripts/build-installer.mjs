// Build the EDWall-3D Setup.exe from an already prepared installer staging tree.
// Usage: npm run build:installer [-- --stage <dir> --output <dir>]
// Defaults: .local/installer-stage (created by npm run release:windows) -> release/
// Requires Inno Setup 6 (ISCC.exe) on PATH, at the default install location, or ISCC_EXE.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_VERSION, ASSEMBLY_VERSION, ARTIFACTS } from './release-identity.mjs';

const root = resolve(import.meta.dirname, '..');

function cleanPath(value) {
  return String(value || '').trim().replace(/^"|"$/g, '');
}

export function findIscc(env = process.env) {
  const exeName = process.platform === 'win32' ? 'ISCC.exe' : 'iscc';
  const candidates = [];
  for (const key of ['ISCC_EXE', 'ISCC']) {
    const value = cleanPath(env[key]);
    if (value) candidates.push(value);
  }
  for (const entry of String(env.PATH || env.Path || '').split(process.platform === 'win32' ? ';' : ':')) {
    const dir = cleanPath(entry);
    if (dir) candidates.push(join(dir, exeName));
  }
  if (process.platform === 'win32') {
    const roots = [];
    for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles]) {
      if (base) roots.push(join(base, 'Inno Setup 6'));
    }
    if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, 'Programs', 'Inno Setup 6'));
    roots.push('C:\\Program Files (x86)\\Inno Setup 6', 'C:\\Program Files\\Inno Setup 6');
    for (const dir of roots) candidates.push(join(dir, exeName));
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    } catch { /* keep looking */ }
  }
  throw new Error('Inno Setup 6 compiler (ISCC.exe) was not found. Install Inno Setup 6, add ISCC.exe to PATH, or set ISCC_EXE to its full path.');
}

export function buildIsccArgs({ iss, stage, output, appVersion = PUBLIC_VERSION, numericVersion = ASSEMBLY_VERSION }) {
  if (!iss || !stage || !output) throw new Error('iss, stage and output are required to build the installer.');
  return [
    '/DStageDir=' + resolve(stage),
    '/DOutputDir=' + resolve(output),
    '/DAppVersion=' + appVersion,
    '/DAppVersionNumeric=' + numericVersion,
    resolve(iss)
  ];
}

export function validateInstallerStage(stage) {
  const stageDir = resolve(stage);
  if (!existsSync(stageDir) || !statSync(stageDir).isDirectory()) {
    throw new Error('Installer staging directory not found: ' + stageDir + '. Run npm run release:windows first.');
  }
  const required = [
    'EDWall-3D.exe',
    'runtime/node.exe',
    'runtime/LICENSE.txt',
    'LICENSE',
    'THIRD-PARTY-NOTICES.txt',
    'server/server.mjs',
    'server/api-routes.mjs',
    'server/data-directory.mjs',
    'scripts/migrate-data-dir.mjs',
    'scripts/release-identity.mjs',
    'package.json',
    'core/catalog/schema-version.mjs',
    'core/ifc/ifc-preprocess-worker.mjs',
    'src/navisworks-conversion-hint.js',
    'src/text-i18n.js', 'src/locale-core.js', 'src/locales/packed.js',
    'node_modules/fflate/package.json',
    'dist/index.html',
    'Demo-Project/project.sqlite',
    'Examples/review.ifc'
  ];
  for (const relativePath of required) {
    if (!existsSync(join(stageDir, relativePath))) {
      throw new Error('Installer staging tree is missing ' + relativePath + '. Run npm run release:windows to prepare it again.');
    }
  }
  if (!existsSync(join(stageDir, 'node_modules'))) {
    throw new Error('Installer staging tree is missing node_modules/. Run npm run release:windows to prepare it again.');
  }
  const userDataPaths = [
    'data/tags.sqlite', 'data/tags.sqlite-wal', 'data/tags.sqlite-shm', 'data/tags.sqlite-journal',
    'data/home-network.json', 'data/network-policy.json', 'data/.tectum-data-migration.json', 'data-backups',
    'data/projects', 'data/logs', 'data/backups', 'data/custom-models', 'data/mesh-cache', 'data/attachments'
  ];
  for (const relativePath of userDataPaths) {
    if (existsSync(join(stageDir, relativePath))) {
      throw new Error('Installer staging tree contains user data (' + relativePath + '); user data must stay outside the installed files.');
    }
  }
  return stageDir;
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--stage') options.stage = argv[++index];
    else if (arg.startsWith('--stage=')) options.stage = arg.slice('--stage='.length);
    else if (arg === '--output') options.output = argv[++index];
    else if (arg.startsWith('--output=')) options.output = arg.slice('--output='.length);
    else throw new Error('Unknown argument: ' + arg + '. Usage: npm run build:installer [-- --stage <dir> --output <dir>]');
  }
  return options;
}

export function buildInstaller({ stage = join(root, '.local', 'installer-stage'), output = join(root, 'release'), iscc } = {}) {
  const iss = join(root, 'installer', 'edwall-3d.iss');
  if (!existsSync(iss)) throw new Error('Inno Setup script not found: ' + iss + '. Restore installer/edwall-3d.iss.');
  const stageDir = validateInstallerStage(stage);
  const outputDir = resolve(output);
  mkdirSync(outputDir, { recursive: true });
  const compiler = iscc || findIscc();
  const setup = join(outputDir, ARTIFACTS.setup);
  rmSync(setup, { force: true });
  console.log('Building ' + ARTIFACTS.setup + ' with ' + compiler);
  execFileSync(compiler, buildIsccArgs({ iss, stage: stageDir, output: outputDir }), { cwd: root, stdio: 'inherit' });
  if (!existsSync(setup)) throw new Error('Inno Setup finished without creating ' + setup + '. Check the ISCC output above.');
  const bytes = statSync(setup).size;
  if (!bytes) throw new Error('Inno Setup created an empty installer: ' + setup);
  console.log('Setup installer ready: ' + setup + ' (' + bytes + ' bytes)');
  return { setup, size: bytes };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const stage = resolve(options.stage || process.env.TECTUM_INSTALLER_STAGE || join(root, '.local', 'installer-stage'));
  const output = resolve(options.output || process.env.TECTUM_INSTALLER_OUTPUT || join(root, 'release'));
  buildInstaller({ stage, output });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error('build:installer failed: ' + (error?.message || error));
    process.exitCode = 1;
  }
}

