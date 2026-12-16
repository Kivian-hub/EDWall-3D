import { isModelSource } from './model-source.mjs';
/**
 * Isomorphic Autodesk Navisworks NWD/NWC parser (geometry + element identity).
 * Zero external dependencies — works in Node.js and browser Web Workers.
 *
 * JavaScript port derived from the MIT-licensed NwcIO reader
 * (https://github.com/IOExtend/NwcIO, commit 8e978abd3cf7c6faf4691cf57a55823e9b2e5975; v0.19.0), see NOTICE.
 * Produces the Kladis 3D P3DM modelData shape
 * {geometries, elements, parts, coordinationMatrix} like rvm-parser.mjs.
 *
 * Scope v1: strict DbCache path — container, hierarchy (names/GUIDs), fragments
 * (poses), geometry records (triangles/lines/points), GUID table and property tabs.
 * The lenient writer-cache fallback is not decoded.
 */

// ---------------------------------------------------------------------------
// Inflate (RFC 1950 zlib / RFC 1951 deflate), tracks consumed input bytes.
// ---------------------------------------------------------------------------

function adler32(data) {
  let a = 1, b = 0;
  let i = 0;
  while (i < data.length) {
    const end = Math.min(i + 5552, data.length);
    for (; i < end; i++) {
      a += data[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const HUFFMAN_LOOKUP_BITS = 9;

export const NWD_DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024 * 1024;
export const NWD_DEFAULT_MAX_STREAMS = 10000;
export const NWD_DEFAULT_MAX_DECODE_STEPS = 200000000;

export class NwdLimitError extends RangeError {
  constructor(limitName, limit, actual, hint = '') {
    super(`NWD parse limit exceeded: ${limitName} — actual ${actual}, limit ${limit}${hint ? '. ' + hint : ''}`);
    this.name = 'NwdLimitError';
    this.code = 'NWD_LIMIT_EXCEEDED';
    this.limitName = limitName;
    this.limit = limit;
    this.actual = actual;
  }
}

export class NwdParseBudget {
  constructor({ maxOutputBytes = NWD_DEFAULT_MAX_OUTPUT_BYTES, maxStreams = NWD_DEFAULT_MAX_STREAMS, maxDecodeSteps = NWD_DEFAULT_MAX_DECODE_STEPS } = {}) {
    for (const [name, value] of Object.entries({ maxOutputBytes, maxStreams, maxDecodeSteps })) {
      if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer`);
    }
    this.maxOutputBytes = maxOutputBytes;
    this.maxStreams = maxStreams;
    this.maxDecodeSteps = maxDecodeSteps;
    this.outputBytes = 0;
    this.streams = 0;
    this.decodeSteps = 0;
  }
  beginStream() {
    if (this.streams + 1 > this.maxStreams) throw new NwdLimitError('maxStreams', this.maxStreams, this.streams + 1);
  }
  completeStream(bytes) {
    const actual = this.outputBytes + bytes;
    if (actual > this.maxOutputBytes) throw new NwdLimitError('maxOutputBytes', this.maxOutputBytes, actual);
    this.outputBytes = actual;
    this.streams++;
  }
  assertOutput(start, end) {
    const actual = start + end;
    if (actual > this.maxOutputBytes) throw new NwdLimitError('maxOutputBytes', this.maxOutputBytes, actual);
  }
}

function buildHuffman(lengths, n) {
  const counts = new Array(16).fill(0);
  for (let i = 0; i < n; i++) counts[lengths[i]]++;
  counts[0] = 0;
  const offs = new Array(16).fill(0);
  for (let len = 1; len < 16; len++) offs[len] = offs[len - 1] + counts[len - 1];
  const symbols = new Array(n);
  let maxLength = 0;
  for (let i = 0; i < n; i++) {
    const len = lengths[i];
    if (len) {
      symbols[offs[len]++] = i;
      maxLength = Math.max(maxLength, len);
    }
  }
  const lookupBits = Math.min(HUFFMAN_LOOKUP_BITS, maxLength);
  const lookup = new Uint16Array(1 << lookupBits);
  let first = 0;
  let index = 0;
  for (let len = 1; len <= maxLength; len++) {
    const count = counts[len];
    if (first + count > 1 << len) throw new Error('inflate: oversubscribed huffman tree');
    if (len <= lookupBits) {
      for (let i = 0; i < count; i++) {
        const code = first + i;
        let reversed = 0;
        for (let bit = 0; bit < len; bit++) reversed = (reversed << 1) | ((code >> bit) & 1);
        const entry = (symbols[index + i] << 4) | len;
        for (let suffix = reversed; suffix < lookup.length; suffix += 1 << len) lookup[suffix] = entry;
      }
    }
    index += count;
    first = (first + count) << 1;
  }
  return { counts, symbols, lookup, lookupBits };
}

const FIXED_LIT = (() => {
  const lengths = new Array(288);
  for (let i = 0; i < 144; i++) lengths[i] = 8;
  for (let i = 144; i < 256; i++) lengths[i] = 9;
  for (let i = 256; i < 280; i++) lengths[i] = 7;
  for (let i = 280; i < 288; i++) lengths[i] = 8;
  return buildHuffman(lengths, 288);
})();
const FIXED_DIST = buildHuffman(new Array(30).fill(5), 30);

function makeBitReader(bytes, pos) {
  return { bytes, pos, bitbuf: 0, bitcnt: 0 };
}

function readBits(br, need) {
  let val = br.bitbuf;
  while (br.bitcnt < need) {
    if (br.pos >= br.bytes.length) throw new Error('inflate: unexpected end of input');
    val |= br.bytes.at(br.pos++) << br.bitcnt;
    br.bitcnt += 8;
  }
  br.bitbuf = val >>> need;
  br.bitcnt -= need;
  return val & ((1 << need) - 1);
}

function decodeSymbol(br, h) {
  while (br.bitcnt < h.lookupBits && br.pos < br.bytes.length) {
    br.bitbuf |= br.bytes.at(br.pos++) << br.bitcnt;
    br.bitcnt += 8;
  }
  const entry = h.lookup[br.bitbuf & (h.lookup.length - 1)];
  const bits = entry & 15;
  if (bits && bits <= br.bitcnt) {
    br.bitbuf >>>= bits;
    br.bitcnt -= bits;
    return entry >>> 4;
  }

  let code = 0, first = 0, index = 0;
  for (let len = 1; len <= 15; len++) {
    code |= readBits(br, 1);
    const count = h.counts[len];
    if (code - first < count) return h.symbols[index + (code - first)];
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  throw new Error('inflate: invalid huffman code');
}

function inflateBlock(br, out, litH, distH, budget) {
  for (;;) {
    if (budget) {
      budget.decodeSteps++;
      if (budget.decodeSteps > budget.maxDecodeSteps) throw new NwdLimitError('maxDecodeSteps', budget.maxDecodeSteps, budget.decodeSteps);
    }
    const sym = decodeSymbol(br, litH);
    if (sym < 256) {
      out.push(sym);
    } else if (sym === 256) {
      return;
    } else {
      const li = sym - 257;
      if (li >= LENGTH_BASE.length) throw new Error('inflate: invalid length code');
      const length = LENGTH_BASE[li] + readBits(br, LENGTH_EXTRA[li]);
      const ds = decodeSymbol(br, distH);
      if (ds >= DIST_BASE.length) throw new Error('inflate: invalid distance code');
      const dist = DIST_BASE[ds] + readBits(br, DIST_EXTRA[ds]);
      if (dist > out.length) throw new Error('inflate: distance too far back');
      out.repeat(dist, length);
    }
  }
}

class ByteSink {
  constructor(budget) {
    this.budget = budget;
    this.startOutput = budget.outputBytes;
    this.buf = new Uint8Array(Math.min(65536, Math.max(1, budget.maxOutputBytes - this.startOutput)));
    this.length = 0;
  }
  push(byte) {
    if (this.length === this.buf.length) this.reserve(this.length + 1);
    this.buf[this.length++] = byte;
  }
  reserve(end) {
    this.budget.assertOutput(this.startOutput, end);
    if (end > this.buf.length) {
      const nextLength = Math.min(Math.max(end, this.buf.length * 2), this.budget.maxOutputBytes - this.startOutput);
      const next = new Uint8Array(nextLength);
      next.set(this.buf);
      this.buf = next;
    }
  }
  repeat(distance, length) {
    const end = this.length + length;
    this.reserve(end);
    const target = this.buf;
    for (let i = this.length; i < end; i++) target[i] = target[i - distance];
    this.length = end;
  }
  append(bytes) {
    const end = this.length + bytes.length;
    this.reserve(end);
    this.buf.set(bytes, this.length);
    this.length = end;
  }
  result() {
    return this.buf.subarray(0, this.length);
  }
}

function inflateRaw(bytes, pos, budget) {
  const br = makeBitReader(bytes, pos);
  const out = new ByteSink(budget);
  let final = 0;
  do {
    final = readBits(br, 1);
    const type = readBits(br, 2);
    if (type === 0) {
      // Return whole bytes read ahead by the Huffman lookup before aligning.
      br.pos -= br.bitcnt >> 3;
      br.bitbuf = 0;
      br.bitcnt = 0;
      if (br.pos + 4 > bytes.length) throw new Error('inflate: truncated stored block');
      const len = bytes.at(br.pos) | (bytes.at(br.pos + 1) << 8);
      const nlen = bytes.at(br.pos + 2) | (bytes.at(br.pos + 3) << 8);
      br.pos += 4;
      if ((len ^ 0xffff) !== nlen) throw new Error('inflate: stored block length mismatch');
      if (br.pos + len > bytes.length) throw new Error('inflate: truncated stored data');
      out.append(bytes.subarray(br.pos, br.pos + len));
      br.pos += len;
    } else if (type === 1) {
      inflateBlock(br, out, FIXED_LIT, FIXED_DIST, budget);
    } else if (type === 2) {
      const hlit = readBits(br, 5) + 257;
      const hdist = readBits(br, 5) + 1;
      const hclen = readBits(br, 4) + 4;
      const clenLengths = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) clenLengths[CLEN_ORDER[i]] = readBits(br, 3);
      const clenH = buildHuffman(clenLengths, 19);
      const lengths = new Array(hlit + hdist).fill(0);
      let i = 0;
      while (i < lengths.length) {
        const sym = decodeSymbol(br, clenH);
        if (sym < 16) {
          lengths[i++] = sym;
        } else if (sym === 16) {
          if (i === 0) throw new Error('inflate: repeat with no previous length');
          const prev = lengths[i - 1];
          let repeat = 3 + readBits(br, 2);
          while (repeat-- && i < lengths.length) lengths[i++] = prev;
        } else if (sym === 17) {
          let repeat = 3 + readBits(br, 3);
          while (repeat-- && i < lengths.length) lengths[i++] = 0;
        } else {
          let repeat = 11 + readBits(br, 7);
          while (repeat-- && i < lengths.length) lengths[i++] = 0;
        }
      }
      if (lengths[256] === 0) throw new Error('inflate: missing end-of-block code');
      const litH = buildHuffman(lengths.slice(0, hlit), hlit);
      const distH = buildHuffman(lengths.slice(hlit), hdist);
      inflateBlock(br, out, litH, distH, budget);
    } else {
      throw new Error('inflate: invalid block type');
    }
  } while (!final);
  return { data: out.result(), pos: br.pos - (br.bitcnt >> 3) };
}

export function inflateZlib(bytes, pos = 0, options = {}) {
  const budget = options.budget instanceof NwdParseBudget ? options.budget : new NwdParseBudget(options);
  budget.beginStream();
  const b = isModelSource(bytes) || bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (pos + 2 > b.length) throw new Error('zlib: truncated header');
  const cmf = b.at(pos), flg = b.at(pos + 1);
  if ((cmf & 0x0f) !== 8 || (cmf >> 4) > 7 || ((cmf << 8) | flg) % 31 !== 0 || (flg & 0x20)) {
    throw new Error('zlib: invalid header');
  }
  const { data, pos: end } = inflateRaw(b, pos + 2, budget);
  if (end + 4 > b.length) throw new Error('zlib: truncated adler32 trailer');
  const stored = ((b.at(end) << 24) | (b.at(end + 1) << 16) | (b.at(end + 2) << 8) | b.at(end + 3)) >>> 0;
  if (adler32(data) !== stored) throw new Error('zlib: adler32 checksum mismatch');
  budget.completeStream(data.length);
  return { data, consumed: end + 4 - pos };
}

// ---------------------------------------------------------------------------
// Container: #LcUStream sections with back-to-back zlib streams (§1).
// ---------------------------------------------------------------------------

const LC_HEADER = '#LcUStream';

export function readNwdContainer(input, options = {}) {
  const budget = options.budget instanceof NwdParseBudget ? options.budget : new NwdParseBudget(options);
  const bytes = isModelSource(input) || input instanceof Uint8Array ? input : new Uint8Array(input);
  const text = new TextDecoder('latin1');
  const streams = [];
  let sectionIndex = -1;
  let pos = 0;
  let sawHeader = false;

  while (pos < bytes.length) {
    if (bytes.at(pos) === 0x23 && pos + LC_HEADER.length <= bytes.length &&
        text.decode(bytes.subarray(pos, pos + LC_HEADER.length)) === LC_HEADER) {
      let end = pos;
      while (end < bytes.length && bytes.at(end) !== 0x0a) end++;
      if (end >= bytes.length) break;
      sectionIndex++;
      sawHeader = true;
      pos = end + 1;
      continue;
    }
    if (bytes.at(pos) === 0x78 && pos + 2 <= bytes.length && (((bytes.at(pos) << 8) | bytes.at(pos + 1)) % 31 === 0)) {
      try {
        const { data, consumed } = inflateZlib(bytes, pos, { budget });
        streams.push({ data, fileOffset: pos, compressedLength: consumed, sectionIndex });
        pos += consumed;
        continue;
      } catch (error) {
        if (error instanceof NwdLimitError) throw error;
        // Not a valid stream at this candidate; keep scanning.
      }
    }
    pos++;
  }

  if (!sawHeader) throw new Error('Navisworks #LcUStream container header not found.');
  return { streams };
}

// ---------------------------------------------------------------------------
// Binary cursor and geometry record decoding (§2.6).
// ---------------------------------------------------------------------------

function fail(rule, offset) {
  return new Error(`${rule} at +${offset}`);
}

export class Cursor {
  constructor(data, pos = 0) {
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.pos = pos;
    this.dv = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
  }
  get remaining() {
    return this.data.length - this.pos;
  }
  i32() {
    if (this.remaining < 4) throw fail('unexpected end', this.pos);
    const v = this.dv.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  u32() {
    if (this.remaining < 4) throw fail('unexpected end', this.pos);
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32() {
    if (this.remaining < 4) throw fail('unexpected end', this.pos);
    const v = this.dv.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f64() {
    if (this.remaining < 8) throw fail('unexpected end', this.pos);
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }
  byte() {
    if (this.pos >= this.data.length) throw fail('unexpected end', this.pos);
    return this.data[this.pos++];
  }
  pad(alignment) {
    while (this.pos % alignment !== 0) {
      if (this.byte() !== 0) throw fail('pad byte is not zero', this.pos - 1);
    }
  }
  skip(bytes) {
    if (bytes > this.remaining) throw fail('unexpected end', this.pos);
    this.pos += bytes;
  }
  expect(expected, rule) {
    const at = this.pos;
    if (this.i32() !== expected) throw fail(rule, at);
  }
}

const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len === 0) return [0, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/// TOKENS(count, fresh): run/copy/repeat/axis/literal codes (§2.6), without pad4.
export function decodeTokens(c, count, fresh, axisCodes) {
  if (count < 0 || count > 64 * c.remaining) throw fail('token count passes the end', c.pos);
  const values = [];
  let next = 0;
  const distance = (d, at) => {
    if (d < 1 || d > values.length) throw fail('back-reference distance is out of range', at);
    return d;
  };
  while (values.length < count) {
    const at = c.pos;
    const b = c.byte();
    const add = b <= 0x3f ? b + 1 : b >= 0x80 && b <= 0xbf ? b - 0x7f : 1;
    if (add > count - values.length) throw fail('token passes the count', at);
    if (b <= 0x3f) {
      for (let i = 0; i < add; i++) values.push(next++);
    } else if (b <= 0x7f) {
      values.push(values[values.length - distance(b - 0x40, at)]);
    } else if (b <= 0xbf) {
      if (values.length === 0) throw fail('repeat has no previous value', at);
      const prev = values[values.length - 1];
      for (let i = 0; i < add; i++) values.push(prev);
    } else if (axisCodes && b >= 0xd0 && b <= 0xd5) {
      values.push(0xcf - b);
    } else if (b >= 0xe0 && b <= 0xef) {
      const d = ((b & 0x0f) << 8) | c.byte();
      values.push(values[values.length - distance(d, at)]);
    } else if (b === 0xf0) {
      const literal = (c.byte() << 8) | c.byte();
      if (literal >= next) throw fail('literal is not below the next fresh value', at);
      values.push(literal);
    } else {
      throw fail('lead byte is undefined', at);
    }
  }
  if (next !== fresh) throw fail('tokens do not introduce exactly the fresh values', c.pos);
  return values;
}

function tokensPadded(c, count, fresh, axisCodes) {
  const values = decodeTokens(c, count, fresh, axisCodes);
  c.pad(4);
  return values;
}

function skipPacked(c, count, width) {
  const bits = count * width;
  const words = Math.ceil(bits / 32);
  if (words > Math.floor(c.remaining / 4)) throw fail('packed words pass the end', c.pos);
  const start = c.pos;
  const used = bits % 32;
  if (used !== 0) {
    const last = start + 4 * (words - 1);
    const tail = c.dv.getUint32(last, true) & (0xffffffff >>> used);
    if (tail !== 0) throw fail('unused packed bit is set', last);
  }
  c.pos += 4 * words;
  return start;
}

/// PACKED(count, width): MSB-first bits in little-endian words (§2.6).
export function decodePacked(c, count, width) {
  const start = skipPacked(c, count, width);
  const end = c.pos;
  const values = new Array(count);
  if (width >= 1 && width <= 32) {
    const mask = 0xffffffff >>> (32 - width);
    for (let k = 0; k < count; k++) {
      const bit = k * width;
      const word = start + 4 * Math.floor(bit / 32);
      const bitsInWord = 32 - (bit % 32);
      const first = c.dv.getUint32(word, true);
      const value = bitsInWord >= width
        ? first >>> (bitsInWord - width)
        : (first << (width - bitsInWord)) | (c.dv.getUint32(word + 4, true) >>> (32 - width + bitsInWord));
      values[k] = (value & mask) >>> 0;
    }
    return values;
  }
  const mask = (1n << BigInt(width)) - 1n;
  for (let k = 0; k < count; k++) {
    const bit = k * width;
    const word = start + 4 * (bit >> 5);
    let window = BigInt(c.dv.getUint32(word, true)) << 32n;
    if (word + 4 < end) window |= BigInt(c.dv.getUint32(word + 4, true));
    values[k] = Number((window >> BigInt(64 - (bit & 31) - width)) & mask);
  }
  return values;
}

/// Normal palette: three B-bit signed values / (2^(B-1)-1), then normalise.
export function decodePaletteEntry(x, y, z, bits) {
  const half = 1 << (bits - 1);
  const scale = half - 1;
  const signed = (v) => (v >= half ? v - 2 * half : v);
  return normalize([signed(x) / scale, signed(y) / scale, signed(z) / scale]);
}

function readPackedUnit(c, start, bit, width) {
  if (width === 0) return 0;
  let value = 0;
  let pos = bit;
  let remaining = width;
  while (remaining > 0) {
    const available = 32 - (pos & 31);
    const take = Math.min(remaining, available);
    const word = c.dv.getUint32(start + 4 * (pos >> 5), true);
    const chunk = (word >>> (available - take)) & (0xffffffff >>> (32 - take));
    value = value * Math.pow(2, take) + chunk;
    remaining -= take;
    pos += take;
  }
  return { value: value / (Math.pow(2, width) - 1), bit: pos };
}

function finiteF32(c, rule) {
  const v = c.f32();
  if (!Number.isFinite(v)) throw fail(rule, c.pos - 4);
  return v;
}

/// One LcOpNwdGeometry record (§2.6). UVs and colours are parsed to advance the cursor but are not used in P3DM.
export function parseGeometryRecord(record, normalBits, { summary = false, render = false } = {}) {
  if (normalBits !== 8 && normalBits !== 16) throw new Error('normalBits must be 8 or 16');
  const c = new Cursor(record);
  c.expect(100, 'record id is not 100');
  const atCls = c.pos;
  const cls = c.i32();
  if (cls === 181) {
    // ReCap VXL records describe a tile, not its points. Never resolve
    // the source path or represent the bounds as a solid.
    const r = new LcObjectReader(record, 'ReCap VXL');
    r.pos = c.pos;
    if (r.string() !== 'lcldrc' || r.string() !== 'VXL' || !/\.rcs$/i.test(r.string())) {
      throw r.fail('unknown voxel format');
    }
    r.i32(); r.i32();
    r.skipPadded(16);
    r.i32();
    if (r.i32() !== 3) throw r.fail('expected 3D voxel bounds');
    const xyz = () => Array.from({length:3}, () => {
      const value = r.dv.getFloat32(r.take(4,'coordinate'),true);
      if (!Number.isFinite(value)) throw r.fail('invalid voxel bounds');
      return value;
    });
    const bounds = {min:xyz(),max:xyz()};
    r.i32(); r.i32(); r.end();
    return {rcs:true, bounds, triangles:0, vertices:[], indices:[], lineIndices:[], primitiveCount:0};
  }
  if (cls >= 103 && cls <= 105) {
    const parsed = cls === 103 ? readTextRecord(c) : readParametricRecord(c, cls === 105);
    return summary ? { bounds: parsed.bounds, triangles: parsed.indices.length / 3, ...(parsed.isText ? { nonSolid: true } : {}) } : parsed;
  }
  if (cls !== 94 && cls !== 95 && cls !== 96) throw fail(`class ${cls} is not 94, 95, 96, 103, 104 or 105`, atCls);

  const lines = cls === 95;
  c.expect(101, 'position object id is not 101');
  c.expect(60, 'position class is not 60');
  const atP1 = c.pos;
  const p1 = c.i32();
  if (p1 <= 0) throw fail('render vertex count is not positive', atP1);
  if (p1 > record.length) throw fail('render vertex count is above the record length', atP1);
  const atP2 = c.pos;
  const p2 = c.i32();
  if (p2 <= 0 || p2 % 3 !== 0) throw fail('position float count is not a positive multiple of 3', atP2);
  const npos = p2 / 3;
  if (p2 > Math.floor(c.remaining / 4)) throw fail('positions pass the end', c.pos);

  const positions = summary ? null : render ? new Float32Array(npos * 3) : new Array(npos);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < npos; i++) {
    const x = finiteF32(c, 'position is not finite');
    const y = finiteF32(c, 'position is not finite');
    const z = finiteF32(c, 'position is not finite');
    if (positions && render) {
      positions[i*3] = x;
      positions[i*3+1] = y;
      positions[i*3+2] = z;
    } else if (positions) positions[i] = [x, y, z];
    min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
  }
  let vertices = positions;
  if (p1 !== npos) {
    const map = tokensPadded(c, p1, npos, false);
    if (positions && render) {
      vertices = new Float32Array(p1 * 3);
      for (let i = 0; i < p1; i++) {
        for (let j = 0; j < 3; j++) vertices[i*3+j] = positions[map[i]*3+j];
      }
    } else if (positions) vertices = map.map((i) => positions[i]);
  }
  const bounds = { min, max };

  let nextId = 102;
  const expectSlotId = (id, at) => {
    if (id !== nextId++) throw fail('slot id is out of order', at);
  };

  // UV slot (parsed and discarded).
  let at = c.pos;
  let id = c.i32();
  const hasUv = id !== 0;
  if (hasUv) {
    expectSlotId(id, at);
    c.expect(61, 'UV class is not 61');
    at = c.pos;
    const n = c.i32();
    if (n === p1) {
      at = c.pos;
      const fc = c.i32();
      if (fc <= 0 || fc % 2 !== 0) throw fail('UV float count is not positive and even', at);
      c.skip(4 * fc);
      if (fc / 2 !== p1) tokensPadded(c, p1, fc / 2, false);
    } else if (n === -p1) {
      c.skip(16);
      at = c.pos;
      const w = c.i32();
      const bu = w & 0xff, bv = (w >> 8) & 0xff;
      if ((w >> 16) !== 0) throw fail('UV bit widths are not two bytes', at);
      at = c.pos;
      const m = c.i32();
      if (m <= 0 || m > p1 || (w === 0 && m !== 1)) throw fail('UV value count is not in 1..p1', at);
      skipPacked(c, m, bu + bv);
      if (m !== p1) tokensPadded(c, p1, m, false);
    } else {
      throw fail('UV count is neither p1 nor -p1', at);
    }
  }

  // Normal slot.
  at = c.pos;
  id = c.i32();
  let normals = null;
  const hasNormals = id !== 0;
  if (hasNormals) {
    expectSlotId(id, at);
    c.expect(100, 'normal class is not 100');
    c.expect(-p1, 'normal count is not -p1');
    at = c.pos;
    const pal = c.i32();
    if (pal < 0 || pal > Math.floor(0x7fffffff / 3)) throw fail('normal palette size is out of range', at);
    if (summary || render) {
      skipPacked(c, 3 * pal, normalBits);
      if (pal !== p1) tokensPadded(c, p1, pal, true);
    } else {
      const raw = decodePacked(c, 3 * pal, normalBits);
      const palette = new Array(pal);
      for (let k = 0; k < pal; k++) palette[k] = decodePaletteEntry(raw[3 * k], raw[3 * k + 1], raw[3 * k + 2], normalBits);
      normals = pal === p1 ? palette : tokensPadded(c, p1, pal, true).map((k) => (k >= 0 ? palette[k] : AXES[-k - 1]));
    }
  }

  // Colour slot (parsed and discarded).
  at = c.pos;
  id = c.i32();
  const hasColour = id !== 0;
  if (hasColour) {
    expectSlotId(id, at);
    c.expect(58, 'colour class is not 58');
    c.expect(5634, 'colour flag is not 5634');
    c.expect(-p1, 'colour count is not -p1');
    at = c.pos;
    const cpal = c.i32();
    if (cpal <= 0) throw fail('colour palette size is not positive', at);
    if (4 * cpal > c.remaining) throw fail('colour entries pass the end', c.pos);
    c.skip(4 * cpal);
    if (cpal !== p1) tokensPadded(c, p1, cpal, false);
  }

  const invalidSlots = cls === 94 ? !hasNormals : cls === 95 ? hasUv : hasUv || hasNormals;
  if (invalidSlots) throw fail('slot set does not match the class', c.pos);

  if (cls === 96) {
    const flag = c.i32();
    if (flag !== 0 && flag !== 1) throw fail('point record flag is neither 0 nor 1', c.pos - 4);
    checkRecordEnd(c);
    if (summary) return { bounds, triangles: 0, nonSolid: true };
    return { isLines: false, isPoints: true, ...(render && { flatVertices: true }), vertices, indices: [], lineIndices: [], normals: null, bounds, primitiveCount: vertices.length };
  }

  at = c.pos;
  const count = c.i32();
  if (count <= 0) throw fail('primitive count is not positive', at);
  const bits = c.i32();
  if (bits < 1 || bits > 31) throw fail('primitive length width is not in 1..31', c.pos - 4);
  c.expect(count, 'second primitive count differs');
  const lengthsAt = c.pos;
  const lengths = decodePacked(c, count, bits);
  let sum = 0;
  for (const length of lengths) {
    if (length < (lines ? 2 : 3)) throw fail('primitive length is too short', lengthsAt);
    sum += length;
  }

  let corners = [];
  if (!lines) {
    at = c.pos;
    const s = c.i32();
    if (s < 0) throw fail('corner count is negative', at);
    if (s > 0 && s <= p1) throw fail('corner count is not above p1', at);
    const cornerCount = s === 0 ? p1 : s;
    if (cornerCount > record.length) throw fail('corner count is above the record length', at);
    if (s > 0) corners = tokensPadded(c, s, p1, false);
    else if (!summary) corners = Array.from({ length: p1 }, (_, i) => i);
    if (sum !== cornerCount) throw fail('primitive lengths do not sum to the corner count', lengthsAt);
  } else if (sum !== p1) {
    throw fail('primitive lengths do not sum to p1', lengthsAt);
  }

  checkRecordEnd(c);
  if (summary) return { bounds, triangles: lines ? 0 : sum - 2 * count, ...(lines ? { nonSolid: true } : {}) };

  const indices = render && !lines ? new Uint32Array(3 * (sum - 2*count)) : [];
  let cursor = 0;
  const lineIndices = [];
  let start = 0;
  if (lines) {
    for (const length of lengths) {
      for (let r = start; r + 1 < start + length; r++) lineIndices.push(r, r + 1);
      start += length;
    }
  } else {
    for (const length of lengths) {
      for (let i = 0; i + 2 < length; i++) {
        const a = corners[start + i], b = corners[start + i + 1];
        indices[cursor++] = i % 2 === 0 ? a : b;
        indices[cursor++] = i % 2 === 0 ? b : a;
        indices[cursor++] = corners[start + i + 2];
      }
      start += length;
    }
  }

  return {
    isLines: lines, isPoints: false, ...(render && { flatVertices: true }), vertices, indices, lineIndices, normals, bounds,
    primitiveCount: lines ? lineIndices.length / 2 : indices.length / 3
  };
}

function checkRecordEnd(c) {
  c.pad(8);
  if (c.pos !== c.data.length) throw fail('record does not end at its TOC length', c.pos);
}

function readTextRecord(c) {
  const length = c.i32();
  if (length < 0) throw fail('text byte length is negative', c.pos - 4);
  const start = c.pos;
  c.skip(length);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(c.data.subarray(start, c.pos));
  c.pad(4);
  for (let i = 0; i < 6; i++) finiteF32(c, 'text geometry value is not finite');
  const min = [finiteF32(c, 'text geometry value is not finite'), finiteF32(c, 'text geometry value is not finite'), finiteF32(c, 'text geometry value is not finite')];
  const max = [finiteF32(c, 'text geometry value is not finite'), finiteF32(c, 'text geometry value is not finite'), finiteF32(c, 'text geometry value is not finite')];
  c.i32();
  checkRecordEnd(c);
  return { isLines: false, isPoints: false, isText: true, text, vertices: [], indices: [], lineIndices: [], normals: null, bounds: { min, max }, primitiveCount: 0 };
}

// ---------------------------------------------------------------------------
// Object-graph stream reader (§2.2): pointers, ids, back-references, alignment.
// ---------------------------------------------------------------------------

const FIRST_ID = 100;
const MAX_NESTING = 256;
const DROPPED = { dropped: true };

export class LcObjectReader {
  constructor(data, segment) {
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.dv = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    this.segment = segment;
    this.pos = 0;
    this.objects = [];
    this.depth = 0;
  }
  get next() {
    return FIRST_ID + this.objects.length;
  }
  fail(rule) {
    return new Error(`${this.segment} at byte ${this.pos}: ${rule}`);
  }
  take(length, what) {
    if (this.data.length - this.pos < length) throw this.fail(`${what} passes the end of the data`);
    const p = this.pos;
    this.pos += length;
    return p;
  }
  i32() {
    return this.dv.getInt32(this.take(4, 'i32'), true);
  }
  peekI32() {
    if (this.data.length - this.pos < 4) throw this.fail('i32 passes the end of the data');
    return this.dv.getInt32(this.pos, true);
  }
  f32() {
    return this.dv.getFloat32(this.take(4, 'f32'), true);
  }
  align8(what) {
    if (this.pos % 8 === 4 && this.i32() !== 0) throw this.fail(`${what} alignment pad is not zero`);
  }
  f64() {
    this.align8('f64');
    return this.dv.getFloat64(this.take(8, 'f64'), true);
  }
  i64() {
    this.align8('i64');
    return this.dv.getBigInt64(this.take(8, 'i64'), true);
  }
  string() {
    const length = this.i32();
    if (length === -1) return null;
    const start = this.pos;
    this.skipPadded(length);
    const bytes = this.data.subarray(start, start + length);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      const repaired = new Uint8Array(bytes);
      for (let i = 0; i < repaired.length - 2; i++) {
        if (repaired[i] === 0xed && repaired[i + 1] >= 0xa0 && repaired[i + 1] <= 0xbf && repaired[i + 2] >= 0x80 && repaired[i + 2] <= 0xbf) {
          repaired[i] = 0xef; repaired[i + 1] = 0xbf; repaired[i + 2] = 0xbd;
          i += 2;
        }
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(repaired);
    }
  }
  skipPadded(length) {
    if (length < 0) throw this.fail(`byte length ${length} is negative`);
    const remaining = this.data.length - this.pos;
    const padded = (length + 3) & ~3;
    if (length > remaining || padded > remaining) throw this.fail(`${length} bytes pass the end of the data`);
    const end = this.pos + length;
    for (let i = end; i < this.pos + padded; i++) {
      if (this.data[i] !== 0) throw this.fail('pad after the bytes is not zero');
    }
    this.pos += padded;
  }
  count(minBytesPerItem) {
    const n = this.i32();
    if (n < 0 || n * minBytesPerItem > this.data.length - this.pos) {
      throw this.fail(`count ${n} is negative or exceeds the remaining bytes`);
    }
    return n;
  }
  implicitRoot() {
    const expected = this.next;
    if (this.i32() !== expected) throw this.fail(`implicit root id is not ${expected}`);
    this.objects.push({ classId: 0, body: null });
  }
  nextIsPointer(classId) {
    if (this.data.length - this.pos < 8) return false;
    const lead = this.dv.getInt32(this.pos, true);
    const second = this.dv.getInt32(this.pos + 4, true);
    if (lead === this.next) return second === classId;
    if (lead !== 1 || second < FIRST_ID || second >= this.next) return false;
    const ref = this.objects[second - FIRST_ID];
    return ref.body !== null && ref.classId === classId;
  }
  nextWordsAre(words) {
    if (words.length * 4 > this.data.length - this.pos) return false;
    for (let i = 0; i < words.length; i++) {
      if (this.dv.getInt32(this.pos + 4 * i, true) !== words[i]) return false;
    }
    return true;
  }
  pointer(allowedClasses, readBody, { allowNull = true, allowBackReference = true } = {}) {
    const lead = this.i32();
    if (lead === 0) {
      if (allowNull) return null;
      throw this.fail('null pointer in a slot that needs an object');
    }
    if (lead === 1) {
      if (!allowBackReference) throw this.fail('back-reference in a slot that needs a new object');
      const id = this.i32();
      if (id < FIRST_ID || id >= this.next) throw this.fail(`back-reference to unknown id ${id}`);
      const ref = this.objects[id - FIRST_ID];
      if (ref.body === null) throw this.fail(`back-reference to unfinished object ${id}`);
      if (!allowedClasses.includes(ref.classId)) throw this.fail(`back-reference to class ${ref.classId}, which this slot does not allow`);
      return ref.body;
    }
    if (lead !== this.next) throw this.fail(`pointer ${lead} is neither 0, 1 nor the next id ${this.next}`);
    const newClass = this.i32();
    if (!allowedClasses.includes(newClass)) throw this.fail(`class ${newClass}, which this slot does not allow`);
    if (this.depth === MAX_NESTING) throw this.fail(`nesting deeper than ${MAX_NESTING}`);
    const index = this.objects.length;
    this.objects.push({ classId: newClass, body: null });
    this.depth++;
    const body = readBody(newClass);
    this.depth--;
    this.objects[index] = { classId: newClass, body };
    return body;
  }
  end() {
    if (this.data.length !== ((this.pos + 7) & ~7)) throw this.fail('data does not end at the zero pad to a multiple of 8');
    for (let i = this.pos; i < this.data.length; i++) {
      if (this.data[i] !== 0) throw this.fail('end pad is not zero');
    }
    this.pos = this.data.length;
  }
}

export function skipDoubles(reader, count) {
  for (let i = 0; i < count; i++) reader.f64();
}

// ---------------------------------------------------------------------------
// DbCache directory (§2.7) and segment location.
// ---------------------------------------------------------------------------

export function parseDbCacheDirectory(data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.length < 8) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getInt32(0, true) !== -1) return null;
  const count = dv.getInt32(4, true);
  if (count < 0 || count > Math.floor((b.length - 8) / 32)) return null;
  const dec = new TextDecoder('utf-8');
  const entries = [];
  let pos = 8;
  for (let i = 0; i < count; i++) {
    if (b.length - pos < 32) return null;
    const nameLen = dv.getInt32(pos, true);
    pos += 4;
    const padded = (nameLen + 3) & ~3;
    if (nameLen < 0 || nameLen > b.length - pos || padded > b.length - pos) return null;
    const name = dec.decode(b.subarray(pos, pos + nameLen));
    for (let j = pos + nameLen; j < pos + padded; j++) {
      if (b[j] !== 0) return null;
    }
    pos += padded;
    if (b.length - pos < 28) return null;
    const flags = dv.getInt32(pos, true);
    pos += 4;
    if (pos % 8 === 4) {
      if (dv.getInt32(pos, true) !== 0) return null;
      pos += 4;
    }
    if (b.length - pos < 24) return null;
    const offset = Number(dv.getBigInt64(pos, true));
    const length = Number(dv.getBigInt64(pos + 8, true));
    const a = dv.getInt32(pos + 16, true);
    const bExtra = dv.getInt32(pos + 20, true);
    pos += 24;
    if (offset < 0 || length < 0) return null;
    entries.push({ name, flags, offset, length, a, b: bExtra });
  }
  if (pos !== b.length) return null;
  return { entries };
}

function segmentName(entry) {
  return entry.name.slice(entry.name.lastIndexOf('\\') + 1);
}

export function locateModelSegments(container) {
  const section1 = container.streams.filter((s) => s.sectionIndex === 1).slice(0, 2);
  if (section1.length !== 1) return null;
  const directory = parseDbCacheDirectory(section1[0].data);
  if (!directory) return null;

  const found = {};
  for (const entry of directory.entries) {
    const seg = segmentName(entry);
    if (['LcOpNwdLogicalHierarchy', 'LcOpNwdFragments', 'LcOpNwdGeometry', 'LcOpGuidStore', 'LcOpSharedNodes'].includes(seg)) {
      if (found[seg]) throw new Error(`${seg} occurs more than once in the DbCache directory`);
      found[seg] = entry;
    }
  }
  if (!found.LcOpNwdLogicalHierarchy && !found.LcOpNwdFragments && !found.LcOpNwdGeometry) return null;

  const streams = container.streams;
  const indexAt = (offset) => streams.findIndex((s) => s.fileOffset === offset);
  const single = (entry, seg) => {
    if (!entry) return null;
    if (entry.flags !== 1 || entry.a !== 0 || entry.b !== 0) throw new Error(`${seg}: invalid DbCache entry format`);
    const i = indexAt(entry.offset);
    if (i < 0 || streams[i].compressedLength !== entry.length) throw new Error(`${seg}: stream does not match the DbCache entry`);
    return streams[i];
  };
  const prefixed = (entry, seg) => {
    if (!entry) return [];
    if (entry.flags !== 1 || entry.a !== 4) throw new Error(`${seg}: invalid DbCache entry format`);
    const first = indexAt(entry.offset + 4);
    if (first < 0) throw new Error(`${seg}: no stream after the 4-byte prefix`);
    const end = entry.offset + entry.length;
    let last = first;
    while (streams[last].fileOffset + streams[last].compressedLength < end) {
      if (last + 1 === streams.length || streams[last + 1].fileOffset !== streams[last].fileOffset + streams[last].compressedLength) {
        throw new Error(`${seg}: streams are not contiguous`);
      }
      last++;
    }
    if (streams[last].fileOffset + streams[last].compressedLength !== end || streams[last].compressedLength !== entry.b) {
      throw new Error(`${seg}: streams do not end at the entry boundary`);
    }
    return streams.slice(first, last + 1);
  };

  const geometrySegment = prefixed(found.LcOpNwdGeometry, 'LcOpNwdGeometry');
  return {
    directory,
    hierarchy: single(found.LcOpNwdLogicalHierarchy, 'LcOpNwdLogicalHierarchy'),
    fragments: single(found.LcOpNwdFragments, 'LcOpNwdFragments'),
    guidStore: single(found.LcOpGuidStore, 'LcOpGuidStore'),
    sharedNodes: single(found.LcOpSharedNodes, 'LcOpSharedNodes'),
    chunks: geometrySegment.slice(0, -1),
    toc: geometrySegment.length ? geometrySegment[geometrySegment.length - 1] : null
  };
}

// ---------------------------------------------------------------------------
// GUID table (§2.3) and IFC GlobalId encoding.
// ---------------------------------------------------------------------------

export function readGuidStore(data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (b.length < 8) throw new Error('LcOpGuidStore: shorter than the 8-byte header');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length === 8 && dv.getBigUint64(0, true) === 0n) return [];
  if (dv.getInt32(0, true) !== 1) throw new Error('LcOpGuidStore: header is not 1');
  const n = dv.getInt32(4, true);
  if (n < 0 || b.length !== 8 + 16 * n) throw new Error('LcOpGuidStore: size does not match the GUID count');
  const guids = new Array(n);
  for (let i = 0; i < n; i++) guids[i] = b.slice(8 + 16 * i, 8 + 16 * (i + 1));
  return guids;
}

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

function ifcGuidFromCanonicalBytes(b) {
  let num = 0n;
  for (let i = 0; i < 16; i++) num = (num << 8n) | BigInt(b[i]);
  let result = IFC_GUID_CHARS[Number(num >> 126n)];
  for (let i = 0; i < 21; i++) result += IFC_GUID_CHARS[Number((num >> BigInt(120 - 6 * i)) & 63n)];
  return result;
}

/// GUID in Windows layout (16 bytes) → 22-character IFC GlobalId.
export function guidToIfcGlobalId(guidBytes) {
  const b = new Uint8Array(16);
  b[0] = guidBytes[3]; b[1] = guidBytes[2]; b[2] = guidBytes[1]; b[3] = guidBytes[0];
  b[4] = guidBytes[5]; b[5] = guidBytes[4];
  b[6] = guidBytes[7]; b[7] = guidBytes[6];
  for (let i = 8; i < 16; i++) b[i] = guidBytes[i];
  return ifcGuidFromCanonicalBytes(b);
}

// ---------------------------------------------------------------------------
// Shared material/font table (§2.4) and class-185 material JSON.
// ---------------------------------------------------------------------------

export function readMaterialJson(reader) {
  reader.string();
  reader.string();
  const count = reader.count(12);
  for (let i = 0; i < count; i++) {
    reader.string();
    const embedded = reader.i32();
    if (embedded !== 0 && embedded !== 1) throw reader.fail(`class-185 item flag ${embedded} is neither 0 nor 1`);
    reader.string();
    if (embedded === 1) {
      reader.string();
      reader.skipPadded(Number(reader.i64()));
    }
  }
  return DROPPED;
}

// Earlier Revit exports store typed rendering assets instead of JSON. Walk
// their pointer graph for alignment only. Never resolve external texture paths.
function readLegacyAsset(reader) {
  const schema = () => {
    reader.string(); reader.string(); reader.string();
    reader.pointer([183], schema);
    return DROPPED;
  };
  reader.string(); reader.string();
  const fields = reader.count(24);
  for (let i = 0; i < fields; i++) {
    const type = reader.i32();
    reader.i32(); reader.string();
    const count = reader.count(4);
    reader.i32();
    const inputs = reader.count(4);
    for (let j = 0; j < inputs; j++) reader.pointer([182], () => readLegacyAsset(reader));
    switch (type) {
      case 2: case 6: reader.i32(); break;
      case 4: skipDoubles(reader, 4); break;
      case 8: reader.f64(); break;
      case 9: skipDoubles(reader, count); break; // vector, e.g. cylinder axis
      case 10: case 12: case 16: reader.string(); break;
      case 14: { // embedded bitmap, do not open external paths
        reader.string();
        reader.string();
        const bytes = Number(reader.i64());
        if (!Number.isSafeInteger(bytes) || bytes > reader.data.length - reader.pos) throw reader.fail('invalid bitmap size');
        reader.skipPadded(bytes);
        break;
      }
      case 11: break; // bitmap connection only
      case 15:
        reader.i32();
        for (let j = 0; j < count; j++) { reader.i32(); reader.string(); }
        break;
      default: throw reader.fail(`unsupported rendering property type ${type}`);
    }
  }
  reader.pointer([183], schema);
  for (let i = 0; i < 4; i++) reader.i32();
  for (let i = 0; i < 3; i++) {
    const count = reader.count(4);
    for (let j = 0; j < count; j++) reader.string();
  }
  reader.string(); reader.string(); reader.string();
  return DROPPED;
}

export class SharedNodeTable {
  constructor(data) {
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.entries = null;
  }
  tryReadMaterial(reader) {
    const index = reader.peekI32();
    if (index < 2 || reader.nextIsPointer(185)) return false;
    if (index >= 100) {
      if (this.data.length < 4) return false;
      const count = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength).getInt32(0, true);
      if (index >= count) return false;
    }
    reader.i32();
    if (!this.entries) this.readEntries();
    if (index >= this.entries.length) throw reader.fail(`material shared index ${index} is outside LcOpSharedNodes`);
    const entry = this.entries[index];
    if (entry && entry.classId !== 185) throw reader.fail(`material shared index ${index} refers to class ${entry.classId}`);
    return true;
  }
  readEntries() {
    const reader = new LcObjectReader(this.data, 'LcOpSharedNodes');
    const n = reader.count(4);
    this.entries = new Array(n);
    for (let i = 0; i < n; i++) {
      this.entries[i] = reader.pointer([102, 185], (cls) => {
        if (cls === 185) {
          readMaterialJson(reader);
          return { classId: 185 };
        }
        reader.string();
        if (!Number.isFinite(reader.f64())) throw reader.fail('class-102 font value is not finite');
        for (let j = 0; j < 4; j++) reader.i32();
        return { classId: 102 };
      });
    }
    reader.end();
  }
}

// ---------------------------------------------------------------------------
// Logical hierarchy (§2.2): stored DAG expanded into preorder occurrences.
// Property tabs are retained only for callers that need the card index.
// ---------------------------------------------------------------------------

function readNwdName(reader) {
  return { display: reader.string(), internal: reader.string() };
}

function nwdName(name) {
  return name.display || name.internal || '';
}

function readNwdPropertyValue(reader, readName, type) {
  switch (type) {
    case 0: return null;
    case 1: case 6: case 7: case 10: case 11: return reader.f64();
    case 2: case 3: return reader.i32();
    case 4: case 9: return reader.string();
    case 5: {
      const seconds = reader.i64();
      const date = new Date(Number(seconds) * 1000);
      return Number.isFinite(date.getTime()) ? date.toISOString() : seconds.toString();
    }
    case 15: return reader.i64().toString();
    case 8: return nwdName(readName());
    case 12: return [reader.f64(), reader.f64(), reader.f64()].join(', ');
    case 13: return [reader.f64(), reader.f64()].join(', ');
    default: throw reader.fail(`property value type ${type} is unknown`);
  }
}

function readNwdPropertyTab(reader, readName, collect) {
  const label = reader.string();
  let category;
  if (reader.peekI32() === 0) reader.i32();
  else category = readName();
  reader.i32();
  const count = reader.count(12);
  const properties = collect ? [] : null;
  for (let i = 0; i < count; i++) {
    const key = readName();
    const value = readNwdPropertyValue(reader, readName, reader.i32());
    if (properties) properties.push({ name: nwdName(key), value });
  }
  return properties ? { name: (category && nwdName(category)) || label || '', properties } : DROPPED;
}

// LcOaPartitionProps root streams use their own pointer table.
function readMaterialFields(reader, captureProperties) {
  const material = reader.string();
  const properties = [];
  for (let i = 0; i < 7; i++) {
    const present = reader.i32();
    if (!present) continue;
    if (present !== 1) throw reader.fail('invalid material slot marker');
    const key = reader.string();
    const fields = reader.count(8);
    for (let j = 0; j < fields; j++) {
      const prop = reader.string();
      const type = reader.i32();
      let value;
      if (type === 7) value = [reader.f64(), reader.f64(), reader.f64()].join(', ');
      else if (type === 3) value = reader.f64();
      else if (type === 10) value = reader.string();
      else if (type === 5) value = reader.i32();
      else throw reader.fail('unsupported material property ' + type);
      if (captureProperties) properties.push({ name: key + '.' + prop, value });
    }
  }
  if (!captureProperties || (!material && !properties.length)) return DROPPED;
  if (material) properties.unshift({ name: 'Name', value: material });
  return { name: 'NWD.Material', properties, appearance: true };
}

function readLinkFields(reader, readTarget, collect) {
  const title = reader.string();
  reader.i32(); reader.i32();
  const count = reader.count(16);
  const properties = [];
  for (let i = 0; i < count; i++) {
    const name = reader.string();
    const value = reader.string();
    readTarget();
    skipDoubles(reader, 3 * reader.count(24));
    // Store source strings as inert properties. Never fetch model links.
    if (collect) properties.push({ name: name || 'Link', value });
  }
  return properties.length ? { name: title || 'NWD.Links', properties } : DROPPED;
}

export function readNwdPropertyChunk(data, count, indexes) {
  const reader = new LcObjectReader(data, 'LcOaPartitionProps');
  const requested = new Set(indexes);
  const tabs = new Map();
  const readName = () => reader.pointer([52], () => readNwdName(reader), { allowNull: false });
  for (let i = 0; i < count && requested.size; i++) {
    const collect = requested.delete(i);
    const tab = reader.pointer([86, 79, 66, 70, 76, 92, 97, 98], (cls) => {
      if (cls === 92) {
        const title = reader.string();
        reader.i32(); reader.i32(); reader.i32();
        const fields = [reader.string(), reader.string(), reader.string(), reader.string(),
          reader.i64().toString(), reader.i64().toString(),
          reader.string(), reader.string(), reader.string(), reader.string()];
        if (!collect) return DROPPED;
        return {name:title || 'NWD.Document', properties:fields.map((value,i) =>
          ({name:'Field ' + (i+1),value})).filter(p=>p.value != null)};
      }
      if (cls === 86) return readNwdPropertyTab(reader, readName, collect);
      if (cls === 97) return readMaterialFields(reader, collect);
      if (cls === 98) {
        // Mapping planes are not tag fields but occupy a property slot.
        reader.string();
        if (reader.nextIsPointer(52)) readName();
        else reader.i32();
        reader.i32();
        const planes = reader.count(8);
        for (let plane = 0; plane < planes; plane++) {
          reader.string();
          const vectors = reader.count(32);
          for (let j = 0; j < vectors; j++) {
            reader.string();
            const kind = reader.i32();
            if (kind !== 8 && kind !== 9) throw reader.fail(`unsupported plane vector ${kind}`);
            skipDoubles(reader, 3);
          }
        }
        return DROPPED;
      }
      if (cls === 79) {
        return readLinkFields(reader, () => reader.pointer([52], () => readNwdName(reader)), collect);
      }
      const title = reader.string();
      const name = nwdName(readName());
      reader.i32();
      const value = cls === 66 ? reader.i64().toString() : cls === 76 ? reader.string() : title;
      return collect ? { name, properties: [{ name: cls === 76 && title ? title : name, value }] } : DROPPED;
    }, { allowNull: false, allowBackReference: false });
    if (collect && tab !== DROPPED) tabs.set(i, tab);
    if (i === count - 1) reader.end();
  }
  return tabs;
}

export function readHierarchy(data, { rootName = 'Model', guids = [], emit = null, captureProperties = false } = {}) {
  const reader = new LcObjectReader(data, 'LcOpNwdLogicalHierarchy');
  const inlineTabs = [];
  let externalSlots = 0;
  const readUsername = () => reader.pointer([52], readBody, { allowNull: false });
  const readBody = (classId) => {
    switch (classId) {
      case 53: case 22: case 32: return readNode(classId);
      case 52: return readNwdName(reader);
      case 86: {
        const tab = readNwdPropertyTab(reader, readUsername, captureProperties);
        return captureProperties ? inlineTabs.push(tab) : DROPPED;
      }
      case 31: return readMaterial();
      case 40: return readTransformAttr(3);
      case 41: return readTransformAttr(7);
      case 39: return readMatrixAttr();
      case 66: { // DWG entity handle
        const title = reader.string();
        const name = nwdName(readUsername()) || title || 'Entity Handle';
        reader.i32();
        const value = reader.i64().toString();
        return captureProperties ? inlineTabs.push({ name, properties: [{ name, value }] }) : DROPPED;
      }
      case 97: {
        const group = readMaterialFields(reader, captureProperties);
        return group === DROPPED ? DROPPED : inlineTabs.push(group);
      }
      case 79: return readHyperlinks();
      case 200: return readExtra();
      case 182: return readLegacyAsset(reader);
      case 185: return readMaterialJson(reader);
      default: throw reader.fail(`class ${classId} has no body reader`);
    }
  };

  const readNodes = (allowed) => {
    const count = reader.count(8);
    const nodes = [];
    for (let i = 0; i < count; i++) nodes.push(reader.pointer(allowed, readBody, { allowNull: false }));
    return nodes;
  };

  function readNode(classId) {
    if (classId === 32) reader.string();
    const name = reader.string();
    const username = reader.pointer([52], readBody);
    const hidden = (reader.i32() & 1) !== 0;
    const x = reader.i32();
    if (x < 0 || x > guids.length) throw reader.fail(`element index ${x} is outside the GUID table of ${guids.length}`);
    const attributeCount = reader.count(4);
    let propertyRefs;
    for (let i = 0; i < attributeCount; i++) {
      const attribute = reader.pointer([86, 31, 40, 41, 39, 66, 79, 97, 200], readBody);
      if (!captureProperties) continue;
      const ref = attribute === null && hasExternalProperties ? -(++externalSlots) : attribute;
      if (typeof ref === 'number') {
        if (propertyRefs === undefined) propertyRefs = ref;
        else if (typeof propertyRefs === 'number') propertyRefs = [propertyRefs, ref];
        else propertyRefs.push(ref);
      }
    }
    const children = classId === 53 || classId === 32 ? readNodes([22, 53, 32]) : [];
    if (classId === 32) readPartitionTrailer();
    const node = { tag: classId, name: name ?? username?.display ?? '', class: username?.internal ?? '', x, hidden, children };
    if (propertyRefs) node.propertyRefs = propertyRefs;
    return node;
  }

  // The partition trailer starts with 3 doubles, an i32 and the loader string. Check
  // whether the string length is plausible to distinguish it from an extra light double.
  function trailerStartValid(p) {
    const save = reader.pos;
    try {
      reader.pos = p;
      skipDoubles(reader, 3);
      reader.i32();
      const len = reader.peekI32();
      return len === -1 || (len >= 0 && len <= 8192 && len <= reader.data.length - reader.pos - 4);
    } catch {
      return false;
    } finally {
      reader.pos = save;
    }
  }

  function readPartitionTrailer() {
    if (reader.i32() !== 2) throw reader.fail('partition trailer does not start with 2');
    const lightCount = reader.count(8);
    for (let light = 0; light < lightCount; light++) {
      const hasFollowing = light + 1 < lightCount;
      reader.pointer([27, 28, 29], (lightClass) => {
        if (lightClass === 28 || lightClass === 29) {
          const marker = reader.i32();
          if (marker !== 0 && marker !== 1) throw reader.fail('invalid light marker');
          reader.pointer([182, 185], readBody, { allowNull: false });
          skipDoubles(reader, lightClass === 28 ? 17 : 22);
          return DROPPED;
        }
        if (reader.i32() !== 1) throw reader.fail('class-27 light marker is not 1');
        const peek = reader.peekI32();
        const hasAsset = peek !== 0 && peek !== 1;
        if (!hasAsset) reader.i32();
        else reader.pointer([182, 185], readBody, { allowNull: false, allowBackReference: false });
        skipDoubles(reader, 12);
        const compactNext = hasFollowing && reader.nextIsPointer(27);
        if (!compactNext) {
          if (hasAsset && !hasFollowing) {
            // In AVEVA (lcldrvm) files the last light with an asset has no trailing
            // double that NwcIO always reads. Pick the variant by whether the trailer is valid.
            const without = reader.pos;
            const withExtra = (without % 8 === 4 ? without + 4 : without) + 8;
            if (!trailerStartValid(without) && trailerStartValid(withExtra)) reader.f64();
          } else {
            reader.f64();
          }
        }
        return DROPPED;
      }, { allowNull: false });
    }
    skipDoubles(reader, 3);
    reader.i32(); reader.string();
    const version = reader.i32();
    reader.i32(); reader.i32();
    skipDoubles(reader, 6);
    reader.i32(); reader.string(); reader.i32(); reader.string();
    skipDoubles(reader, 7);
    if (version !== 238) {
      reader.i32();
      if (version !== 405 || reader.nextWordsAre([0, reader.next, 32])) reader.i32();
    }
  }

  function materialTab(value, properties = []) {
    if (!captureProperties || (!value && !properties.length)) return DROPPED;
    if (value) properties.unshift({ name: 'Name', value });
    return inlineTabs.push({ name: 'NWD.Material', properties, appearance: true });
  }

  function readMaterial() {
    const material = reader.string();
    if (reader.nextIsPointer(52)) {
      readUsername();
      if (reader.i32() !== 0) throw reader.fail('class-31 material marker is not 0');
      skipDoubles(reader, 14);
    } else {
      skipDoubles(reader, 15);
    }
    return materialTab(material);
  }

  function readTransformHeader() {
    reader.string();
    if (reader.nextIsPointer(52)) readUsername();
    else reader.i32();
    reader.i32();
  }

  function readTransformAttr(doubles) {
    readTransformHeader();
    skipDoubles(reader, doubles);
    return DROPPED;
  }

  function readMatrixAttr() {
    readTransformHeader();
    skipDoubles(reader, 12);
    reader.i32();
    return DROPPED;
  }

  function readHyperlinks() {
    const group = readLinkFields(reader, () =>
      reader.pointer([53, 22, 32, 52, 86, 31, 40, 41, 39, 79, 200, 185], readBody), captureProperties);
    return group === DROPPED ? DROPPED : inlineTabs.push(group);
  }

  function readExtra() {
    reader.string();
    const x = reader.i32();
    const y = reader.i32();
    if (x === 0 && y === 0 && (reader.peekI32() === 0 || reader.nextWordsAre([1, 0]))) {
      reader.i32();
    } else {
      reader.pointer([182, 185], readBody, { allowNull: false });
    }
    return DROPPED;
  }

  // Some early files start directly with the root, count and first node.
  // Distinguish that layout from an actual directory of 100 blocks.
  const legacyRoot = reader.data.length >= 16 && reader.peekI32() === FIRST_ID &&
    reader.dv.getInt32(8, true) === FIRST_ID + 1 && [22, 32, 53].includes(reader.dv.getInt32(12, true));
  const k = legacyRoot ? 0 : reader.count(4);
  const propertyCounts = Array.from({ length: k }, () => reader.count(0));
  const hasExternalProperties = propertyCounts.some((count) => count > 0);
  reader.implicitRoot();
  const top = readNodes(k === 0 ? [22, 53, 32] : [53, 32]);
  if (reader.i32() !== 1) throw reader.fail('hierarchy tail is not 1');
  reader.end();

  const firstByX = new Map();
  const stack = [];
  if (emit) {
    // Compact mode: emit preorder occurrences without materializing objects.
    emit({ name: rootName, class: 'Model', tag: 0, x: 0, depth: 0, parent: -1, firstX: false, guid: null });
    let nextId = 1;
    for (let i = top.length - 1; i >= 0; i--) stack.push([top[i], 0, 1]);
    while (stack.length) {
      const [node, parentId, depth] = stack.pop();
      const id = nextId++;
      let firstX = false;
      let guid = null;
      if (node.x > 0 && !firstByX.has(node.x)) {
        firstX = true;
        guid = guids[node.x - 1] ? guidToIfcGlobalId(guids[node.x - 1]) : null;
        firstByX.set(node.x, id);
      }
      emit({ name: node.name, class: node.class, tag: node.tag, x: node.x, depth, parent: parentId, firstX, guid,
        propertyRefs: node.propertyRefs });
      for (let i = node.children.length - 1; i >= 0; i--) stack.push([node.children[i], id, depth + 1]);
    }
    return { count: nextId, propertyCounts, externalSlots, inlineTabs };
  }
  const root = { id: 0, name: rootName, class: 'Model', tag: 0, x: 0, hidden: false, parent: null, children: [], isElement: false, element: null, elementGuid: null, ifcGlobalId: null };
  const nodes = [root];
  for (let i = top.length - 1; i >= 0; i--) stack.push([top[i], root]);
  while (stack.length) {
    const [node, parent] = stack.pop();
    const occurrence = {
      id: nodes.length, name: node.name, class: node.class, tag: node.tag, x: node.x, hidden: node.hidden,
      parent, children: [], isElement: false, element: null, elementGuid: null, ifcGlobalId: null
    };
    if (node.x === 0) {
      occurrence.element = parent.element;
    } else if (!firstByX.has(node.x)) {
      occurrence.isElement = true;
      occurrence.element = occurrence;
      occurrence.elementGuid = guids[node.x - 1] ?? null;
      occurrence.ifcGlobalId = occurrence.elementGuid ? guidToIfcGlobalId(occurrence.elementGuid) : null;
      firstByX.set(node.x, occurrence);
    } else {
      occurrence.element = firstByX.get(node.x);
    }
    parent.children.push(occurrence);
    nodes.push(occurrence);
    for (let i = node.children.length - 1; i >= 0; i--) stack.push([node.children[i], occurrence]);
  }
  return nodes;
}

// ---------------------------------------------------------------------------
// Fragments (§2.4): poses, appearance, geometry references.
// ---------------------------------------------------------------------------

// Class 54 stores ambient, diffuse, specular and emissive RGB followed by
// shininess and transparency. Keep diffuse sRGB and opacity as 0xRRGGBBAA.
export function readNwdMaterial(reader) {
  const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  let rgb = 0;
  let alpha = 255;
  for (let i = 0; i < 14; i++) {
    const value = reader.f32();
    if (!Number.isFinite(value)) throw reader.fail('class-54 value is not finite');
    if (i >= 3 && i <= 5) rgb = rgb * 256 + byte(value);
    if (i === 13) alpha = byte(1 - value);
  }
  return rgb * 256 + alpha;
}

export function readNwdAppearance(reader, readBody, sharedNodes) {
  const flags = reader.i32();
  const rgba = reader.pointer([54], readBody, { allowNull: false });
  if ((flags & 32) === 0) return rgba;
  let newInlineAsset = false;
  if (!sharedNodes || !sharedNodes.tryReadMaterial(reader)) {
    newInlineAsset = reader.peekI32() === reader.next;
    reader.pointer([182, 185], cls => cls === 182 ? readLegacyAsset(reader) : readBody(cls));
  }
  if (flags === 0x71) {
    const flag = reader.i32();
    if (flag !== 0 && flag !== 1) throw reader.fail('invalid appearance flag 0x71 trailing word');
  }
  if ((flags === 0x61 && (reader.peekI32() === 0 || reader.nextWordsAre([1, reader.next, 93]))) ||
      (newInlineAsset && reader.nextWordsAre([0, reader.next, 93]))) {
    reader.i32();
  }
  return rgba;
}

export function readFragments(data, sharedNodes = null) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  const reader = new LcObjectReader(b, 'LcOpNwdFragments');
  const readBody = (classId) => {
    switch (classId) {
      case 13: return readFragment();
      case 14: return { translation: readTranslation(), rotation: [0, 0, 0, 1], scale: 1, matrix: null };
      case 15: return readPose(false);
      case 16: return readPose(true);
      case 17: {
        const { basis, translation } = readNwdAffinePose(reader, readTranslation);
        const orientation = rowMajorDeterminant(affinePoseToRowMajor(basis, translation)) < 0 ? -1 : 1;
        return { translation, rotation: [0, 0, 0, 1], scale: orientation, matrix: [...basis, translation] };
      }
      case 55: return readNwdAppearance(reader, readBody, sharedNodes);
      case 54: return readNwdMaterial(reader);
      case 93: return readGeometryRef();
      case 185: return readMaterialJson(reader);
      default: throw reader.fail(`class ${classId} has no body reader`);
    }
  };

  const finite = () => {
    const v = reader.f64();
    if (!Number.isFinite(v)) throw reader.fail('pose value is not finite');
    return v;
  };
  const readTranslation = () => [finite(), finite(), finite()];

  function readPose(scaled) {
    const translation = readTranslation();
    const rotation = [finite(), finite(), finite(), finite()];
    const scale = scaled ? finite() : 1;
    if (scale === 0) throw reader.fail('pose scale is 0');
    return { translation, rotation, scale, matrix: null };
  }

  function readGeometryRef() {
    const box = () => {
      const v = reader.f32();
      if (!Number.isFinite(v)) throw reader.fail('geometry box value is not finite');
      return v;
    };
    const min = [box(), box(), box()];
    const max = [box(), box(), box()];
    const centre = [finite(), finite(), finite()];
    reader.f32();
    reader.i32();
    const record = reader.i32();
    return { bounds: { min, max }, centre, record };
  }

  function readFragment() {
    reader.f64();
    const primitiveCount = reader.i32();
    reader.i32();
    reader.i32();
    const seq = reader.i32();
    let pose = reader.pointer([14, 15, 16, 17], readBody);
    const rgba = reader.pointer([55], readBody, { allowNull: false });
    const geometry = reader.pointer([93], readBody, { allowNull: false });
    if (!pose) pose = { translation: geometry.centre, rotation: [0, 0, 0, 1], scale: 1, matrix: null };
    return {
      seq, record: geometry.record, primitiveCount, rgba,
      translation: pose.translation, rotation: pose.rotation, scale: pose.scale, matrix: pose.matrix,
      bounds: geometry.bounds
    };
  }

  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const paddedCount = b.length >= 16 && dv.getInt32(4, true) === 0 && dv.getInt32(8, true) === 100 && dv.getInt32(12, true) === 13;
  const count = reader.count(52);
  if (paddedCount) reader.i32();
  const fragments = new Array(count);
  for (let i = 0; i < count; i++) {
    fragments[i] = reader.pointer([13], readBody, { allowNull: false, allowBackReference: false });
  }
  reader.end();
  return fragments;
}

// ---------------------------------------------------------------------------
// Geometry segment (§2.5): TOC, chunk cutting, normal width selection.
// ---------------------------------------------------------------------------

function readToc(chunks, tocData) {
  const b = tocData instanceof Uint8Array ? tocData : new Uint8Array(tocData);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tocFail = (rule) => new Error(`LcOpNwdGeometry TOC: ${rule}`);
  if (b.length < 8) throw tocFail('header passes the end at +0');
  const count = dv.getInt32(0, true);
  const chunkCount = dv.getInt32(4, true);
  if (count < 0) throw tocFail('record count is negative at +0');
  if (chunkCount !== chunks.length) throw tocFail('chunk count does not match the chunk streams at +4');
  const body = 8 + 4 * chunkCount + 4 * count;
  if (b.length !== Math.ceil(body / 8) * 8) throw tocFail('length is not 8 + 4ch + 4N rounded up to 8');
  for (let i = body; i < b.length; i++) {
    if (b[i] !== 0) throw tocFail(`pad byte is not zero at +${i}`);
  }
  for (let i = 0; i < chunkCount; i++) {
    if (dv.getInt32(8 + 4 * i, true) !== chunks[i].compressedLength) {
      throw tocFail(`chunk size does not match the compressed length at +${8 + 4 * i}`);
    }
  }
  const lengths = new Array(count);
  let sum = 0;
  for (let k = 0; k < count; k++) {
    const at = 8 + 4 * chunkCount + 4 * k;
    lengths[k] = dv.getInt32(at, true);
    if (lengths[k] <= 0 || lengths[k] % 8 !== 0) throw tocFail(`record length is not a positive multiple of 8 at +${at}`);
    sum += lengths[k];
  }
  const block = chunks.reduce((s, c) => s + c.data.length, 0);
  if (sum !== block) throw tocFail('record lengths do not sum to the inflated chunk length');
  return lengths;
}

// Until P3DM is created, geometry is stored compactly without normals.
function compactRecord(r) {
  if (!r) return r;
  const n = r.vertices.length;
  const verts = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = r.vertices[i];
    verts[3 * i] = v[0];
    verts[3 * i + 1] = v[1];
    verts[3 * i + 2] = v[2];
  }
  r.vertices = verts;
  r.flatVertices = true;
  r.indices = new Uint32Array(r.indices);
  r.lineIndices = r.isLines ? Uint32Array.from(r.lineIndices) : null;
  r.normals = null;
  return r;
}

export function appendNwdText(meta, text) {
  const labels = meta.nwdLabels ||= [];
  labels.push(text);
  meta.psets[labels.length === 1 ? 'NWD.Text' : 'NWD.Text [' + labels.length + ']'] = text;
}

export function buildNwdRenderGeometry(record, mirroredPose = null) {
  let { vertices, flatVertices, indices } = record;
  if (record.isText) {
    const { min, max } = record.bounds;
    vertices = [min.map((v, i) => (v + max[i]) / 2)];
    flatVertices = false;
  }
  const count = flatVertices ? vertices.length / 3 : vertices.length;
  const mode = record.isLines ? 'lines' : record.isPoints || record.isText ? 'points' : null;
  if (record.isLines) indices = record.lineIndices;
  if (mode === 'points') indices = Uint32Array.from({ length: count }, (_, i) => i);
  // The P3DM vertex stride is six floats: XYZ followed by NX, NY, NZ.
  const verts = new Float32Array(count * 6);
  const inds = !mirroredPose && indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
  for (let i = 0; i < count; i++) {
    const xyz = flatVertices ? vertices : vertices[i];
    const from = flatVertices ? i * 3 : 0;
    const x = xyz[from], y = xyz[from + 1], z = xyz[from + 2];
    const out = i * 6;
    if (mirroredPose) {
      const m = mirroredPose;
      verts[out] = m[0] * x + m[1] * y + m[2] * z + m[3];
      verts[out + 1] = m[8] * x + m[9] * y + m[10] * z + m[11];
      verts[out + 2] = -(m[4] * x + m[5] * y + m[6] * z + m[7]);
    } else {
      verts[out] = x;
      verts[out + 1] = z;
      verts[out + 2] = -y;
    }
  }
  if (mode) return { verts, inds, mode: record.isText ? 'text' : mode, indexBytes: 4, triangles: 0 };
  // Rebuild normals from the same positions and winding delivered to Three.js.
  // Distinct render vertices at hard edges remain distinct.
  for (let i = 0; i < inds.length; i += 3) {
    if (mirroredPose) {
      const saved = inds[i + 1];
      inds[i + 1] = inds[i + 2];
      inds[i + 2] = saved;
    }
    const a = inds[i] * 6, b = inds[i + 1] * 6, c = inds[i + 2] * 6;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    verts[a + 3] += nx; verts[a + 4] += ny; verts[a + 5] += nz;
    verts[b + 3] += nx; verts[b + 4] += ny; verts[b + 5] += nz;
    verts[c + 3] += nx; verts[c + 4] += ny; verts[c + 5] += nz;
  }
  for (let at = 3; at < verts.length; at += 6) {
    const len = Math.hypot(verts[at], verts[at + 1], verts[at + 2]);
    if (len > 0) {
      verts[at] /= len;
      verts[at + 1] /= len;
      verts[at + 2] /= len;
    }
  }
  return { verts, inds, indexBytes: 4, triangles: inds.length / 3 };
}

export function readGeometrySegment(chunks, tocData) {
  const lengths = readToc(chunks, tocData);
  const block = new Uint8Array(chunks.reduce((s, c) => s + c.data.length, 0));
  let off = 0;
  for (const c of chunks) {
    block.set(c.data, off);
    off += c.data.length;
  }
  const tryAll = (normalBits) => {
    const records = new Array(lengths.length);
    let start = 0;
    let failed = 0;
    for (let k = 0; k < lengths.length; k++) {
      try {
        records[k] = compactRecord(parseGeometryRecord(block.subarray(start, start + lengths[k]), normalBits));
      } catch {
        records[k] = null;
        failed++;
      }
      start += lengths[k];
    }
    return { records, failed };
  };
  const at16 = tryAll(16);
  const best = at16.failed === 0 ? at16 : (() => {
    const at8 = tryAll(8);
    return at8.failed < at16.failed ? at8 : at16;
  })();
  const limit = Math.max(16, Math.floor(lengths.length * 0.01));
  if (best.failed > limit) {
    throw new Error(`LcOpNwdGeometry: failed to parse ${best.failed} of ${lengths.length} records (with either 16- or 8-bit normals)`);
  }
  return best.records;
}

// ---------------------------------------------------------------------------
// Cheap complexity estimate without a full parse: DbCache directory + TOC.
// Used to reject oversized models with a clear error instead of crashing the tab.
// ---------------------------------------------------------------------------

export const NWD_MAX_TRIANGLES = 5000000;
export const NWD_MAX_RECORDS = 400000;

const LC_MAGIC_BYTES = [0x23, 0x4c, 0x63, 0x55, 0x53, 0x74, 0x72, 0x65, 0x61, 0x6d];

// Standard DbCache containers end with an offset to the directory
// followed by the 52-byte stream marker. Validate both before using it.
export function footerDirectory(bytes, options = {}) {
  if (bytes.length < 60) return null;
  const tail = bytes.subarray(bytes.length - 60, bytes.length);
  if (!LC_MAGIC_BYTES.every((c,i) => tail[8+i] === c)) return null;
  const offset = Number(new DataView(tail.buffer, tail.byteOffset, 8).getBigUint64(0, true));
  if (offset < 52 || offset > bytes.length - 140 ||
      !LC_MAGIC_BYTES.every((c,i) => bytes.at(offset+i) === c)) return null;
  try {
    const {data, consumed} = inflateZlib(bytes, offset+72, options);
    if (offset + 72 + consumed !== bytes.length - 68) return null;
    const directory = parseDbCacheDirectory(data);
    if (directory?.entries.every(e => e.offset + e.length <= offset)) return directory;
  } catch (error) {
    if (error instanceof NwdLimitError) throw error;
    /* Non-standard version. Use the regular container scan. */
  }
  return null;
}

export function readNwdDirectory(input, options = {}) {
  const budget = options.budget instanceof NwdParseBudget ? options.budget : new NwdParseBudget(options);
  const bytes = isModelSource(input) || input instanceof Uint8Array ? input : new Uint8Array(input);
  const fast = footerDirectory(bytes, { budget });
  if (fast) return fast;
  const headers = [];
  for (let p = 0; p + LC_MAGIC_BYTES.length <= bytes.length; p++) {
    if (bytes.at(p) !== 0x23) continue;
    let match = true;
    for (let i = 1; i < LC_MAGIC_BYTES.length; i++) {
      if (bytes.at(p + i) !== LC_MAGIC_BYTES[i]) { match = false; break; }
    }
    if (!match) continue;
    let end = p;
    while (end < bytes.length && bytes.at(end) !== 0x0a) end++;
    headers.push(end + 1);
    if (headers.length === 2) break;
    p = end;
  }
  if (headers.length < 2) return null;

  let dir = null;
  for (let p = headers[1]; p < Math.min(headers[1] + 64, bytes.length); p++) {
    if (bytes.at(p) !== 0x78) continue;
    try {
      dir = inflateZlib(bytes, p, { budget }).data;
      break;
    } catch (error) {
      if (error instanceof NwdLimitError) throw error;
    }
  }
  if (!dir) return null;
  return parseDbCacheDirectory(dir);
}

export function estimateNwdComplexity(input, options = {}) {
  const budget = options.budget instanceof NwdParseBudget ? options.budget : new NwdParseBudget(options);
  const bytes = isModelSource(input) || input instanceof Uint8Array ? input : new Uint8Array(input);
  const directory = readNwdDirectory(bytes, { budget });
  if (!directory) return null;

  let geometryBytes = 0;
  let records = 0;
  let fragmentsBytes = 0;
  let hierarchyBytes = 0;
  for (const e of directory.entries) {
    const seg = segmentName(e);
    if (seg === 'LcOpNwdGeometry' && e.a === 4 && e.b > 0) {
      try {
        const toc = inflateZlib(bytes, e.offset + e.length - e.b, { budget }).data;
        const dv = new DataView(toc.buffer, toc.byteOffset, toc.byteLength);
        records = dv.getInt32(0, true);
        const chunkCount = dv.getInt32(4, true);
        if (records < 0 || 8 + 4 * chunkCount + 4 * records > toc.length) return null;
        for (let k = 0; k < records; k++) geometryBytes += dv.getInt32(8 + 4 * chunkCount + 4 * k, true);
      } catch (error) {
        if (error instanceof NwdLimitError) throw error;
        return null;
      }
    } else if (seg === 'LcOpNwdFragments') {
      fragmentsBytes = e.length;
    } else if (seg === 'LcOpNwdLogicalHierarchy') {
      hierarchyBytes = e.length;
    }
  }
  if (!records) return null;
  return {
    records,
    geometryBytes,
    // ~12 bytes of inflated geometry per triangle (empirical from plant.nwd: 537 MB / 47 million)
    estTriangles: Math.round(geometryBytes / 12),
    estFragments: Math.round(fragmentsBytes / 48),
    hierarchyBytes
  };
}

export function nwdComplexityError(est) {
  if (!est) return null;
  if (est.estTriangles > NWD_MAX_TRIANGLES || est.records > NWD_MAX_RECORDS) {
    return new Error(
      `Navisworks model is too large for Kladis 3D: about ${Math.round(est.estTriangles / 1e6)} million triangles ` +
      `and ${est.records.toLocaleString('en-US')} geometry records (limit: ${NWD_MAX_TRIANGLES / 1e6} million triangles). ` +
      'Parsing and displaying such a model requires tens of gigabytes of memory and is not available in the browser. ' +
      'Split the model into parts in Navisworks (export by zone or discipline) and open the parts separately.'
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Partition header (§2.1) — source of measurement units (Revit writes feet).
// ---------------------------------------------------------------------------

export function readPartitionHeader(data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const info = { sourcePath: null, loaderPlugin: '' };
  if (b.length < 12 || dv.getBigInt64(0, true) !== 7n) return info;
  let pos = 8;
  const readStr = () => {
    if (pos + 4 > b.length) return null;
    const len = dv.getInt32(pos, true);
    if (len === -1) { pos += 4; return null; }
    if (len <= 0 || len > 8192 || pos + 4 + len > b.length) return null;
    const s = new TextDecoder('utf-8').decode(b.subarray(pos + 4, pos + 4 + len));
    pos += 4 + ((len + 3) & ~3);
    return s;
  };
  if (dv.getInt32(pos, true) === -1) pos += 4;
  else {
    info.sourcePath = readStr();
    if (info.sourcePath === null && dv.getInt32(pos - 4, true) !== -1) return info;
  }
  if (pos + 4 > b.length || dv.getInt32(pos, true) !== -1) return info;
  pos += 4;
  if (pos % 8 === 4) {
    if (pos + 4 > b.length || dv.getInt32(pos, true) !== 0) return info;
    pos += 4;
  }
  pos += 16;
  info.loaderPlugin = (readStr() || '').replace(/\0+$/, '');
  return info;
}

// ---------------------------------------------------------------------------
// Assembly: fragments + records + hierarchy → P3DM modelData.
// ---------------------------------------------------------------------------

function hashStr32(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function syntheticIfcGuid(name, id) {
  const b = new Uint8Array(16);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, hashStr32(name, 0x811c9dc5), true);
  dv.setUint32(4, hashStr32(name, 0x01000193), true);
  dv.setUint32(8, hashStr32(String(id), 0x9e3779b9), true);
  dv.setUint32(12, hashStr32(name + '#' + id, 0x85ebca6b), true);
  return ifcGuidFromCanonicalBytes(b);
}

export function quaternionMatrix(q) {
  const [x, y, z, w] = q;
  const n = Math.hypot(x, y, z, w) || 1;
  const X = x / n, Y = y / n, Z = z / n, W = w / n;
  return [
    1 - 2 * (Y * Y + Z * Z), 2 * (X * Y - Z * W), 2 * (X * Z + Y * W),
    2 * (X * Y + Z * W), 1 - 2 * (X * X + Z * Z), 2 * (Y * Z - X * W),
    2 * (X * Z - Y * W), 2 * (Y * Z + X * W), 1 - 2 * (X * X + Y * Y)
  ];
}

export function readNwdAffinePose(reader, readTranslation) {
  const readAxis = () => {
    const axis = [reader.f32(), reader.f32(), reader.f32()];
    if (!axis.every(Number.isFinite)) throw reader.fail('pose value is not finite');
    if (reader.f32() !== 0) throw reader.fail('class-17 matrix row padding is not zero');
    return axis;
  };
  const basis = [readAxis(), readAxis(), readAxis()];
  if (reader.f32() !== 1) throw reader.fail('class-17 homogeneous coordinate is not 1');
  return { basis, translation: readTranslation() };
}

export function affinePoseToRowMajor([x, y, z], t, unitScale = 1) {
  // Class 17 stores the images of the local X, Y and Z axes.
  return [x[0], y[0], z[0], t[0], x[1], y[1], z[1], t[1], x[2], y[2], z[2], t[2]]
    .map((value) => value * unitScale);
}

/// Row-major 3x4 [r00,r01,r02,tx,...] Z-up → column-major 4x4 Y-up.
/// Input vertices are also converted to Y-up: (x, y, z)_zup = (ux, -uz, uy)_yup.
export function zupMatrixToYup(m) {
  return new Float32Array([
    m[0], m[8], -m[4], 0,
    m[2], m[10], -m[6], 0,
    -m[1], -m[9], m[5], 0,
    m[3], m[11], -m[7], 1
  ]);
}

function poseToRowMajor(fragment, unitScale) {
  if (fragment.matrix) {
    return affinePoseToRowMajor(fragment.matrix, fragment.translation, unitScale);
  }
  const t = fragment.translation.map((v) => v * unitScale);
  const r = quaternionMatrix(fragment.rotation);
  const s = fragment.scale * unitScale;
  return [
    r[0] * s, r[1] * s, r[2] * s, t[0],
    r[3] * s, r[4] * s, r[5] * s, t[1],
    r[6] * s, r[7] * s, r[8] * s, t[2]
  ];
}

export function rowMajorDeterminant(m) {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/// Elements for revision audit: [{id, tag, name}], as in extractRvmRevisionElements.
export function extractNwdRevisionElements(input, options = {}) {
  const model = parseNwdToModelData(input, { ...options, coordinateToOrigin: false });
  return model.elements.map(([guid]) => {
    const meta = model.extraMeta[guid] || {};
    return { id: guid, tag: meta.tag || meta.name || guid, name: meta.name || guid };
  });
}

export function parseNwdToModelData(input, { coordinateToOrigin = true, budget: suppliedBudget, ...budgetOptions } = {}) {
  const budget = suppliedBudget instanceof NwdParseBudget ? suppliedBudget : new NwdParseBudget(budgetOptions);
  const container = readNwdContainer(input, { budget });
  const segments = locateModelSegments(container);
  if (!segments) {
    throw new Error('The Navisworks file does not contain a model in strict DbCache format (Navisworks 2016–2026 NWD/NWC supported).');
  }
  if (!segments.toc || !segments.fragments) {
    throw new Error('The Navisworks file has no geometry segments or fragments.');
  }

  const guids = segments.guidStore ? readGuidStore(segments.guidStore.data) : [];
  const sharedNodes = segments.sharedNodes ? new SharedNodeTable(segments.sharedNodes.data) : null;
  const preorder = segments.hierarchy ? readHierarchy(segments.hierarchy.data, { rootName: 'Model', guids }) : null;
  if (segments.hierarchy) segments.hierarchy.data = null;
  const records = readGeometrySegment(segments.chunks, segments.toc.data);
  const fragments = readFragments(segments.fragments.data, sharedNodes);
  if (segments.fragments) segments.fragments.data = null;

  let unitScale = 1;
  for (const s of container.streams) {
    if (s.data && s.data.length >= 8 && new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength).getBigInt64(0, true) === 7n) {
      const info = readPartitionHeader(s.data);
      if (/lcldrevit|nwexportrevit/i.test(info.loaderPlugin)) unitScale = 0.3048;
      break;
    }
  }

  // Free the inflated streams (gigabytes) before assembly.
  for (const s of container.streams) s.data = null;
  segments.chunks.length = 0;

  const geometries = [];
  const elements = [];
  const parts = [];
  const extraMeta = {};
  const recordGeometry = new Map();
  const leafElements = new Map();
  let totalTriangles = 0;
  let skippedNonTriangles = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  const trackBounds = (m, b) => {
    for (let corner = 0; corner < 8; corner++) {
      const px = corner & 1 ? b.max[0] : b.min[0];
      const py = corner & 2 ? b.max[1] : b.min[1];
      const pz = corner & 4 ? b.max[2] : b.min[2];
      const wx = m[0] * px + m[1] * py + m[2] * pz + m[3];
      const wy = m[4] * px + m[5] * py + m[6] * pz + m[7];
      const wz = m[8] * px + m[9] * py + m[10] * pz + m[11];
      const yx = wx, yy = wz, yz = -wy;
      min[0] = Math.min(min[0], yx); min[1] = Math.min(min[1], yy); min[2] = Math.min(min[2], yz);
      max[0] = Math.max(max[0], yx); max[1] = Math.max(max[1], yy); max[2] = Math.max(max[2], yz);
    }
  };

  for (const fragment of fragments) {
    const record = records[fragment.record - 1];
    if (!record || (!record.isLines && !record.isPoints && !record.isText && !record.indices.length)) {
      skippedNonTriangles++;
      continue;
    }
    const leaf = preorder ? preorder[fragment.seq] : null;
    if (preorder && (!leaf || leaf.tag !== 22)) {
      throw new Error(`Fragment ${fragment.seq} does not reference a hierarchy leaf`);
    }

    let elemIdx;
    const leafKey = leaf ? leaf.id : -1;
    if (leafElements.has(leafKey)) {
      elemIdx = leafElements.get(leafKey);
    } else {
      const name = leaf ? leaf.name : `Mesh_${fragment.seq}`;
      const cls = leaf && leaf.class ? leaf.class : 'NwdElement';
      const guid = leaf && leaf.ifcGlobalId ? leaf.ifcGlobalId : syntheticIfcGuid(name, fragment.seq);
      elemIdx = elements.length;
      leafElements.set(leafKey, elemIdx);
      elements.push([guid, cls]);
      const path = [];
      for (let p = leaf ? leaf.parent : null; p && p.id !== 0; p = p.parent) path.unshift(p.name);
      extraMeta[guid] = {
        ifcClass: cls,
        name,
        tag: name,
        objectType: '',
        description: '',
        storey: '',
        system: '',
        psets: { 'NWD.Path': path.join('/'), 'NWD.Class': cls }
      };
    }

    if (record.isText) appendNwdText(extraMeta[elements[elemIdx][0]], record.text);
    const m = poseToRowMajor(fragment, unitScale);
    const mirrors = rowMajorDeterminant(m) < 0;
    let gIdx;
    if (!mirrors && recordGeometry.has(fragment.record)) {
      gIdx = recordGeometry.get(fragment.record);
    } else {
      const geometry = buildNwdRenderGeometry(record, mirrors ? m : null);
      gIdx = geometries.length;
      geometries.push(geometry);

      if (!mirrors) recordGeometry.set(fragment.record, gIdx);
    }

    const matrix = mirrors ? new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) : zupMatrixToYup(m);
    totalTriangles += geometries[gIdx].triangles;
    parts.push({ elemIdx, gIdx, matrix, rgba: fragment.rgba });
    if (mirrors) {
      const verts = geometries[gIdx].verts;
      for (let i = 0; i < verts.length; i += 6) {
        min[0] = Math.min(min[0], verts[i]); min[1] = Math.min(min[1], verts[i + 1]); min[2] = Math.min(min[2], verts[i + 2]);
        max[0] = Math.max(max[0], verts[i]); max[1] = Math.max(max[1], verts[i + 1]); max[2] = Math.max(max[2], verts[i + 2]);
      }
    } else {
      trackBounds(m, record.bounds);
    }
  }

  if (!elements.length) {
    throw new Error('No displayable triangle geometry found in the Navisworks file.');
  }

  let coordinationMatrix = null;
  if (coordinateToOrigin && Number.isFinite(min[0])) {
    const cx = (min[0] + max[0]) * 0.5;
    const cy = (min[1] + max[1]) * 0.5;
    const cz = (min[2] + max[2]) * 0.5;
    if (Math.abs(cx) > 1e-4 || Math.abs(cy) > 1e-4 || Math.abs(cz) > 1e-4) {
      for (const p of parts) {
        p.matrix[12] -= cx;
        p.matrix[13] -= cy;
        p.matrix[14] -= cz;
      }
      coordinationMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -cx, -cy, -cz, 1];
    }
  }

  return {
    geometries,
    elements,
    parts,
    totalTriangles,
    extraMeta,
    coordinationMatrix,
    stats: {
      elements: elements.length,
      geometries: geometries.length,
      parts: parts.length,
      triangles: totalTriangles,
      skippedNonTriangles
    }
  };
}

function emptyParametric() {
  return { isLines: false, isPoints: false, isParametric: true, degenerate: true, vertices: [], indices: [], lineIndices: [], normals: null, bounds: { min: [0, 0, 0], max: [0, 0, 0] }, primitiveCount: 0 };
}

function readParametricRecord(c, hasSide) {
  const flags = c.i32();
  const knownFlags = flags === (hasSide ? 0x00030003 : 3);
  const vec = () => [finiteF32(c, 'parametric geometry value is not finite'), finiteF32(c, 'parametric geometry value is not finite'), finiteF32(c, 'parametric geometry value is not finite')];
  const start = vec();
  const end = hasSide ? vec() : start;
  const u = vec();
  const v = vec();
  const radius = finiteF32(c, 'parametric radius is not finite');
  checkRecordEnd(c);

  // Skip degenerate and non-standard parametric records (for example AVEVA discs with flags=0
  // and zero radius) as empty geometry instead of failing the file.
  if (!knownFlags || radius <= 0) return emptyParametric();
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const lenSq = (a) => dot(a, a);
  if (Math.abs(lenSq(u) - 1) > 1e-4 || Math.abs(lenSq(v) - 1) > 1e-4 || Math.abs(dot(u, v)) > 1e-4) {
    return emptyParametric();
  }
  const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const normal = normalize(cross);
  let vv = v;
  if (hasSide) {
    const axis = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    const axisLen = Math.hypot(...axis);
    const alignment = dot(normal, axis) / axisLen;
    if (!Number.isFinite(alignment) || Math.abs(alignment) < 1 - 1e-4) return emptyParametric();
    if (alignment < 0) vv = [-v[0], -v[1], -v[2]];
  }

  const segments = 32;
  const vertices = new Array(segments + (hasSide ? segments : 1));
  const normals = new Array(vertices.length);
  const indices = new Array(segments * (hasSide ? 6 : 3));
  for (let i = 0; i < segments; i++) {
    const angle = 2 * Math.PI * i / segments;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const radial = [u[0] * cos + vv[0] * sin, u[1] * cos + vv[1] * sin, u[2] * cos + vv[2] * sin];
    const offset = [radial[0] * radius, radial[1] * radius, radial[2] * radius];
    vertices[i] = [start[0] + offset[0], start[1] + offset[1], start[2] + offset[2]];
    const next = (i + 1) % segments;
    if (hasSide) {
      vertices[i + segments] = [end[0] + offset[0], end[1] + offset[1], end[2] + offset[2]];
      normals[i] = normals[i + segments] = normalize(radial);
      const corner = 6 * i;
      indices[corner] = i; indices[corner + 1] = next; indices[corner + 2] = i + segments;
      indices[corner + 3] = next; indices[corner + 4] = next + segments; indices[corner + 5] = i + segments;
    } else {
      normals[i] = normal;
      indices[3 * i] = segments; indices[3 * i + 1] = i; indices[3 * i + 2] = next;
    }
  }
  if (!hasSide) {
    vertices[segments] = start;
    normals[segments] = normal;
  }
  const radiusBounds = [
    radius * Math.sqrt(u[0] * u[0] + vv[0] * vv[0]),
    radius * Math.sqrt(u[1] * u[1] + vv[1] * vv[1]),
    radius * Math.sqrt(u[2] * u[2] + vv[2] * vv[2])
  ];
  const min = [0, 1, 2].map((i) => Math.min(start[i], end[i]) - radiusBounds[i]);
  const max = [0, 1, 2].map((i) => Math.max(start[i], end[i]) + radiusBounds[i]);
  return { isLines: false, isPoints: false, isParametric: true, vertices, indices, lineIndices: [], normals, bounds: { min, max }, primitiveCount: indices.length / 3 };
}
