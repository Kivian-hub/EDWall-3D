import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { TagSetError } from '../catalog/tag-sets.mjs';
import { createNwdRevisionService } from './nwd-revisions.mjs';
import { inspectInWorker } from './nwd-coverage-server.mjs';

export function createServerRevisionService(catalog, modelsDir) {
  const cache = new Map();
  async function resolveEdition(filename) {
    if (
      typeof filename !== 'string' ||
      filename !== basename(filename) ||
      !/\.nw[dc]$/i.test(filename) ||
      !catalog.models.list().some((m) => m.filename === filename)
    )
      throw new TagSetError(404, 'Модель отсутствует в текущем проекте.');
    const path = join(modelsDir, filename);
    const info = await lstat(path, { bigint: true }).catch(() => null);
    if (!info?.isFile()) throw new TagSetError(409, 'Файл выпуска недоступен.');
    const key = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
    let entry = cache.get(filename);
    if (entry?.key !== key) {
      const digest = createHash('sha256');
      for await (const bytes of createReadStream(path)) digest.update(bytes);
      const end = await lstat(path, { bigint: true });
      if ([end.ino, end.size, end.mtimeNs, end.ctimeNs].join(':') !== key)
        throw new TagSetError(409, 'Файл изменился при чтении.');
      entry = { key, sha256: digest.digest('hex') };
      cache.set(filename, entry);
    }
    return { model: filename, path, size: Number(info.size), sha256: entry.sha256 };
  }
  return createNwdRevisionService(
    catalog,
    resolveEdition,
    (model, query) => inspectInWorker(model.path, query, 'revision'),
    randomUUID
  );
}
