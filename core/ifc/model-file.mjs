import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ModelSource } from '@tectum-3d/nwd-parser';

export function withModelFile(path, run) {
  if (!path) return run(null);
  const fd = openSync(path, 'r');
  try {
    const {size} = fstatSync(fd);
    return run(new ModelSource(size, (offset, length) => {
      const bytes = new Uint8Array(length);
      for (let n = 0; n < length;) {
        const count = readSync(fd, bytes, n, length - n, offset + n);
        if (!count) throw new Error('Неожиданный конец файла модели.');
        n += count;
      }
      return bytes;
    }));
  } finally { closeSync(fd); }
}

export function modelHash(source) {
  const hash = createHash('sha256');
  for (let i = 0; i < source.length; i += source.windowSize) {
    hash.update(source.subarray(i, i + source.windowSize));
  }
  return hash.digest('hex');
}
