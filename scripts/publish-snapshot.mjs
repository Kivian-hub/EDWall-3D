import '../server/env-compat.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Builds a deterministic publication snapshot from a clean Git HEAD.
// Usage: node scripts/publish-snapshot.mjs [target-directory] [--force]
const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const force = args.includes('--force');
const targetArg = args.find((arg) => !arg.startsWith('--'));
const target = resolve(targetArg || process.env.TECTUM_PUBLICATION_DIR || join(root, '..', 'publication', 'Portal'));
const temp = join(root, '.local', 'scratch', 'publication-snapshot');
const git = (args, options = {}) => execFileSync('git', args, { cwd: root, maxBuffer: 256 * 1024 * 1024, ...options });

const relation = relative(root, target);
if (!relation.startsWith('..')) throw new Error('The publication target must be outside the source repository.');
if (!relative(target, root).startsWith('..')) throw new Error('The publication target must not contain the source repository.');
if (existsSync(target) && !force) throw new Error('Target already exists. Pass --force to replace it: ' + target);
const dirty = git(['status', '--porcelain', '--untracked-files=normal'], { encoding: 'utf8' }).trim();
if (dirty) throw new Error('Commit or remove local changes before creating a publication snapshot:\n' + dirty);
const commit = git(['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const prefix = git(['rev-parse', '--show-prefix'], { encoding: 'utf8' }).trim();
// Publish only after the public-tree and secret checks pass.
execFileSync(process.execPath, [join(root, 'scripts', 'verify-public.mjs')], { cwd: root, stdio: 'inherit' });
const paths = git(['ls-tree', '-r', '-z', '--name-only', 'HEAD']).toString('utf8').split('\0').filter(Boolean);

rmSync(temp, { recursive: true, force: true });
mkdirSync(temp, { recursive: true });
const manifest = { files: {} };
for (const [index, path] of paths.entries()) {
  const bytes = git(['cat-file', 'blob', 'HEAD:' + prefix + path]);
  const destination = join(temp, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes);
  manifest.files[path] = createHash('sha256').update(bytes).digest('hex');
  if ((index + 1) % 50 === 0) console.log('prepared', index + 1, 'of', paths.length);
}

// Verify every written byte against the manifest before replacing the previous copy.
for (const path of paths) {
  const actual = createHash('sha256').update(readFileSync(join(temp, path))).digest('hex');
  if (actual !== manifest.files[path]) throw new Error('Hash mismatch after writing ' + path);
}
const digest = createHash('sha256').update(JSON.stringify(manifest.files)).digest('hex');
writeFileSync(join(temp, 'PUBLICATION-SHA256.json'), JSON.stringify({ files: manifest.files, treeSha256: digest }, null, 2) + '\n');

mkdirSync(dirname(target), { recursive: true });
const previous = target + '.previous-' + process.pid;
if (existsSync(target)) renameSync(target, previous);
try {
  renameSync(temp, target);
  if (existsSync(previous)) rmSync(previous, { recursive: true, force: true });
} catch (error) {
  if (existsSync(previous) && !existsSync(target)) renameSync(previous, target);
  throw error;
}
console.log('Publication snapshot ready:', target);
console.log('Commit:', commit);
console.log('Files:', paths.length);
console.log('Tree SHA-256:', digest);
