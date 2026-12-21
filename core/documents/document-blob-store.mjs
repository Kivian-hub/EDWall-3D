import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sha256Hex } from '../sha256.mjs';

// Node/Desktop content-addressed document blob store. The blob name is the
// same sha256 checksum the document row already uses (sha256 of base64 content).
export function createNodeDocumentBlobStore(directory) {
  const root = resolve(directory);
  mkdirSync(root, { recursive: true });
  const pathFor = checksum => {
    if (!/^[0-9a-f]{64}$/.test(checksum || '')) throw new Error('Invalid document blob checksum.');
    return join(root, checksum);
  };
  const matches = (checksum, bytes) => sha256Hex(bytes) === checksum;
  return {
    directory: root,
    pathFor,
    has(checksum) { return existsSync(pathFor(checksum)); },
    size(checksum) {
      try { return statSync(pathFor(checksum)).size; } catch { return 0; }
    },
    put(checksum, value) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (!matches(checksum, bytes)) throw new Error('Document blob checksum does not match its content.');
      const path = pathFor(checksum);
      if (existsSync(path)) {
        const existing = readFileSync(path);
        if (existing.length !== bytes.length || sha256Hex(existing) !== checksum)
          throw new Error('Document blob collision or corruption.');
        return path;
      }
      writeFileSync(path, bytes, { flag: 'wx' });
      return path;
    },
    get(checksum) {
      const bytes = readFileSync(pathFor(checksum));
      if (!matches(checksum, bytes)) throw new Error('Document blob checksum mismatch.');
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    },
    keys() { return readdirSync(root).filter(name => /^[0-9a-f]{64}$/.test(name)); }
  };
}
