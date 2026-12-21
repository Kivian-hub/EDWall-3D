// Sync read-through cache for Portable document blobs; writes persist in the background.
export function createCachedDocumentBlobStore(initial = new Map(), persist = async () => {}) {
  const blobs = new Map(initial);
  let pending = Promise.resolve();
  return {
    has(checksum) { return blobs.has(checksum); },
    size(checksum) { return blobs.get(checksum)?.byteLength || 0; },
    get(checksum) { const bytes = blobs.get(checksum); if (!bytes) throw new Error('Document blob is missing.'); return bytes; },
    put(checksum, value) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (blobs.has(checksum)) return;
      blobs.set(checksum, bytes);
      pending = pending.then(() => persist(checksum, bytes));
    },
    flush() { return pending; },
    keys() { return [...blobs.keys()]; }
  };
}
