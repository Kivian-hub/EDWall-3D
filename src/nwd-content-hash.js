import { createSha256 } from '../core/sha256.mjs';

export async function contentSha256(source, progress) {
  if (!(source instanceof Blob) && globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', source);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const hash = createSha256();
  const size = source instanceof Blob ? source.size : source.byteLength;
  const block = 1024 * 1024;
  for (let i = 0; i < size; i += block) {
    const chunk = source instanceof Blob
      ? new Uint8Array(await source.slice(i, i + block).arrayBuffer())
      : new Uint8Array(source.buffer || source, (source.byteOffset || 0) + i, Math.min(block, size - i));
    hash.update(chunk);
    progress?.((i + chunk.length) / size);
  }
  return hash.digestHex();
}
