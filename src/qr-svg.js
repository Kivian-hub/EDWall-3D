import { t } from './i18n.js';
// Compact spec-compliant QR Code generator (Byte mode, ECC Level L, Versions 1..6, up to 134 UTF-8 bytes)
const VERSIONS = [
  null,
  { size: 21, total: 26, ec: 7, data: 19, align: [] },
  { size: 25, total: 44, ec: 10, data: 34, align: [6, 18] },
  { size: 29, total: 70, ec: 15, data: 55, align: [6, 22] },
  { size: 33, total: 100, ec: 20, data: 80, align: [6, 26] },
  { size: 37, total: 134, ec: 26, data: 108, align: [6, 30] },
  { size: 41, total: 172, ec: 18, data: 136, blocks: 2, align: [6, 34] }
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (const b of data) {
    const factor = b ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) res[j] ^= gfMul(gen[j + 1], factor);
  }
  return res;
}

function formatBits(mask) {
  // Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 0;
  for (let v = 1; v < VERSIONS.length; v++) {
    if (bytes.length + 2 <= VERSIONS[v].data) { ver = v; break; }
  }
  if (!ver) throw new Error(t('qr.tooLong'));
  const spec = VERSIONS[ver];

  // Bit stream: 0100 (byte mode), 8-bit length, bytes, terminator, pad bytes
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.data * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[pi++ & 1], 8);
  }
  const dataBytes = new Uint8Array(spec.data);
  for (let i = 0; i < spec.data; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }

  let codewords;
  const blocks = spec.blocks || 1;
  if (blocks === 1) {
    const ec = rsEncode(dataBytes, spec.ec);
    codewords = new Uint8Array(dataBytes.length + ec.length);
    codewords.set(dataBytes, 0);
    codewords.set(ec, dataBytes.length);
  } else {
    const bLen = spec.data / blocks;
    const dBlocks = [];
    const eBlocks = [];
    for (let b = 0; b < blocks; b++) {
      const slice = dataBytes.subarray(b * bLen, (b + 1) * bLen);
      dBlocks.push(slice);
      eBlocks.push(rsEncode(slice, spec.ec));
    }
    const out = [];
    for (let i = 0; i < bLen; i++) for (const blk of dBlocks) out.push(blk[i]);
    for (let i = 0; i < spec.ec; i++) for (const blk of eBlocks) out.push(blk[i]);
    codewords = Uint8Array.from(out);
  }

  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Int8Array(n)); // 0 empty, 1 dark, -1 light
  const fixed = Array.from({ length: n }, () => new Uint8Array(n));
  const setMod = (r, c, dark, isFixed = true) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = dark ? 1 : -1;
    if (isFixed) fixed[r][c] = 1;
  };
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setMod(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);
  for (let i = 8; i < n - 8; i++) {
    setMod(6, i, i % 2 === 0);
    setMod(i, 6, i % 2 === 0);
  }
  setMod(n - 8, 8, true);
  // Alignment pattern
  if (spec.align.length) {
    const a = spec.align[spec.align.length - 1];
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setMod(a + dr, a + dc, dark);
      }
    }
  }
  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { fixed[8][i] = 1; fixed[i][8] = 1; }
  }
  for (let i = 0; i < 8; i++) {
    fixed[8][n - 1 - i] = 1;
    fixed[n - 1 - i][8] = 1;
  }

  // Place data bits with mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (fixed[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if ((r + c) % 2 === 0) bit ^= 1;
        grid[r][c] = bit ? 1 : -1;
      }
    }
    up = !up;
  }

  // Write format info for mask 0
  const fmt = formatBits(0);
  const fCoords1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const fCoords2 = [[n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
    [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1]];
  for (let i = 0; i < 15; i++) {
    const dark = Boolean((fmt >> (14 - i)) & 1);
    grid[fCoords1[i][0]][fCoords1[i][1]] = dark ? 1 : -1;
    grid[fCoords2[i][0]][fCoords2[i][1]] = dark ? 1 : -1;
  }
  return grid;
}

export function renderQrSvg(text, size = 168) {
  const grid = generateQrMatrix(text);
  const n = grid.length;
  const quiet = 2;
  const dim = n + quiet * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 1) {
        d += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${dim} ${dim}`);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('qr.ariaLabel', { text }));
  svg.classList.add('qr-svg');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', String(dim));
  bg.setAttribute('height', String(dim));
  bg.setAttribute('fill', '#ffffff');
  bg.setAttribute('rx', '1.5');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#102937');
  svg.append(bg, path);
  return svg;
}
