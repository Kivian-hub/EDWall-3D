import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDemoProject, buildReviewDemoProject } from './demo-project.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assets = join(root, 'demo-build');

rmSync(assets, { recursive: true, force: true });
mkdirSync(join(assets, 'models'), { recursive: true });
mkdirSync(join(assets, 'registry'), { recursive: true });
mkdirSync(join(assets, 'documents'), { recursive: true });

console.log('1. Building the reproducible demo database...');
const { database, passport } = await buildDemoProject(root);
writeFileSync(join(assets, 'project.sqlite'), database);
writeFileSync(join(assets, 'documents', passport.name), passport.bytes);
writeFileSync(join(assets, 'project-review.sqlite'), await buildReviewDemoProject(root));

const copy = (from, to) => {
  const source = join(root, from);
  if (!existsSync(source)) throw new Error('Missing demo asset: ' + from);
  copyFileSync(source, join(assets, to));
};
copy('data/plant-room.ifc', 'models/plant-room.ifc');
copy('examples/review.ifc', 'models/review.ifc');
copy('examples/register-en.xlsx', 'registry/register-en.xlsx');
copy('examples/site-update.csv', 'registry/site-update.csv');
copy('examples/review.csv', 'registry/review.csv');

console.log('2. Building the static client-only Live Demo...');
execFileSync(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'vite.demo.config.js'], {
  cwd: root,
  stdio: 'inherit'
});

const index = join(root, 'dist-demo', 'index.html');
if (!existsSync(index)) throw new Error('dist-demo/index.html was not produced');
for (const needed of ['project.sqlite', 'project-review.sqlite', 'models/plant-room.ifc', 'models/review.ifc', 'registry/review.csv', `documents/${passport.name}`]) {
  if (!existsSync(join(root, 'dist-demo', needed))) throw new Error('Demo bundle is missing ' + needed);
}
console.log('Live Demo ready: dist-demo/index.html');
