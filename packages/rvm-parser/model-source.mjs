// Synchronous access for parsers running off the UI thread. Windows can be
// discarded at any time. A typed view already returned stays valid.
export class ModelSource {
  constructor(size, read, windowSize = 1024 * 1024) {
    this.length = this.byteLength = size;
    this.read = read;
    this.windowSize = windowSize;
    this.start = 0;
    this.bytes = new Uint8Array();
  }

  window(offset, length = 1) {
    if (offset < this.start || offset + length > this.start + this.bytes.length) {
      if (offset < 0 || offset + length > this.length) throw new RangeError('Range is outside the model file.');
      const size = Math.min(this.length - offset, Math.max(this.windowSize, length));
      const block = this.read(offset, size);
      if (block.length !== size) throw new Error('The model file changed or could not be read completely.');
      this.bytes = block;
      this.view = new DataView(block.buffer, block.byteOffset, size);
      this.start = offset;
    }
    return offset - this.start;
  }

  getUint32(offset) {
    const local = this.window(offset, 4);
    return this.view.getUint32(local, false);
  }

  getFloat32(offset) {
    const local = this.window(offset, 4);
    return this.view.getFloat32(local, false);
  }

  at(offset) {
    if (offset >= this.length) return undefined;
    const local = this.window(offset);
    return this.bytes[local];
  }

  subarray(start, end) {
    const length = Math.min(end, this.length) - start;
    if (length <= 0) return new Uint8Array();
    const local = this.window(start, length);
    return this.bytes.subarray(local, local + length);
  }
}

export function isModelSource(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof value.subarray === 'function' &&
    typeof value.getUint32 === 'function' &&
    typeof value.window === 'function'
  );
}

export function workerSource(blob) {
  if (!(blob instanceof Blob)) return blob;
  const reader = new FileReaderSync();
  return new ModelSource(blob.size, (offset, length) =>
    new Uint8Array(reader.readAsArrayBuffer(blob.slice(offset, offset + length))));
}
