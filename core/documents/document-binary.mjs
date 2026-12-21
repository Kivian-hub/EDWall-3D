export function encodeDocumentBinary({ name, locations, bytes }) {
  const meta = new TextEncoder().encode(JSON.stringify({ name, locations }));
  const out = new Uint8Array(4 + meta.length + bytes.byteLength);
  new DataView(out.buffer).setUint32(0, meta.length, true);
  out.set(meta, 4);
  out.set(bytes, 4 + meta.length);
  return out;
}
export function decodeDocumentBinary(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (data.byteLength < 4) throw new Error('Invalid document binary envelope.');
  const metaLength = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
  if (metaLength < 2 || 4 + metaLength > data.byteLength) throw new Error('Invalid document binary envelope.');
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + metaLength))); }
  catch { throw new Error('Invalid document binary metadata.'); }
  if (!meta || typeof meta.name !== 'string' || !Array.isArray(meta.locations)) throw new Error('Invalid document binary metadata.');
  return { name: meta.name, locations: meta.locations, bytes: data.slice(4 + metaLength) };
}
