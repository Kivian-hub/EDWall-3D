import { Worker } from 'node:worker_threads';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, stat, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createNwdCoverageReader } from './nwd-coverage.mjs';

async function revision(path) {
  const info = await stat(path, { bigint: true });
  return { sizeBytes: Number(info.size), revision: [info.ino, info.size, info.ctimeNs, info.mtimeNs].join(':') };
}

export function inspectInWorker(path, query, task = 'coverage') {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./nwd-coverage-worker.mjs', import.meta.url), {
      execArgv: [],
      workerData: { path, query, task }
    });
    let result;
    worker.once('message', value => { result = value; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (!code && result) resolve(result);
      else reject(new Error('Не удалось проверить геометрию NWD.'));
    });
  });
}

export function createServerNwdCoverage(catalog, modelsDir, cacheDir) {
  return createNwdCoverageReader(async () => {
    const models = catalog.models.list().filter(m => /\.nw[dc]$/i.test(m.filename));
    return Promise.all(models.map(async model => {
      const path = join(modelsDir, model.filename);
      try { return { ...model, path, ...await revision(path) }; }
      catch { return { ...model, path, revision: null }; }
    }));
  }, async (model, query, key) => {
    const file = join(cacheDir, model.filename + '.coverage.json');
    const signature = createHash('sha256').update('coverage-v1\n' + key).digest('hex');
    try {
      const cached = JSON.parse(await readFile(file, 'utf8'));
      if (cached.signature === signature && Array.isArray(cached.result?.names) &&
        Array.isArray(cached.result.registry) && Array.isArray(cached.result.selected)) return cached.result;
    } catch { /* Recreate missing or incomplete derived data. */ }
    const result = await inspectInWorker(model.path, query);
    if ((await revision(model.path)).revision !== model.revision) throw new Error('Модель изменилась во время проверки.');
    const tmp = file + '.' + randomUUID() + '.tmp';
    try {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(tmp, JSON.stringify({ signature, result }));
      await rename(tmp, file);
    } catch { await rm(tmp, { force: true }).catch(() => {}); }
    return result;
  });
}
