import { isModelSource } from './model-source.mjs';
import earcut from './earcut.mjs';

/**
 * Isomorphic AVEVA PDMS / E3D RVM (binary + text) & ATT parser and tessellator.
 * Works identically in Node.js workers and browser Web Workers.
 * Produces P3DM-ready geometry batches, element metadata and coordination matrix.
 */

const TWO_PI = Math.PI * 2;
const EPS = 1e-6;

// Standard AVEVA PDMS / Review 1-based color palette (subset of common indices, fallback hex)
const PDMS_COLORS = {
  1: '#8b9aa4', 2: '#d9534f', 3: '#e8964b', 4: '#e5cf5b',
  5: '#5cb874', 6: '#5bc0de', 7: '#4a86c8', 8: '#9b6bc2',
  9: '#a67b5b', 10: '#f0f3f5', 11: '#d87ca8', 12: '#c9a66b'
};

// Map common PDMS TYPE / name prefixes to normalized PDMS class tokens
const PDMS_TYPE_PATTERNS = [
  [/^(VALV|VTWA|VFWA|INST|CTRL)/i, 'VALV'],
  [/^(PIPE|BRAN|TUBE|PCOM)/i, 'PIPE'],
  [/^(ELBO|BEND|TEE|OLET|REDU|FLAN|GASK|BOLT|CAP|COUP|UNIO|CRSS|FITT)/i, 'FITT'],
  [/^(EQUI|SUBE|NOZZ|VESS|PUMP|COMP|HEAT|TANK|EXCH|COLU)/i, 'EQUI'],
  [/^(STRU|FRMW|SBFR|SCTN|GENSEC|BEAM|COLM|BRAC|STAI|LADD|HAND|RAIL|GRTG)/i, 'STRU'],
  [/^(WALL|GWAL|STWALL|PART)/i, 'WALL'],
  [/^(FLOO|FLOOR|SLAB|PANE|PLAT|DECK|ROOF)/i, 'SLAB'],
  [/^(CWAY|CTRAY|TRAY|COND|CABL|DUCT|HVAC)/i, 'CWAY'],
  [/^(ELEC|PANE?L|SWGR|MCC|TRSF|JB|LIGHT|LIGH)/i, 'ELEC']
];

export function decodeTextAuto(input) {
  if (typeof input === 'string') return input;
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(0);
  if (!bytes.length) return '';

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  // UTF-16 LE / BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1251').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

/**
 * Checks whether the leading bytes are a binary AVEVA RVM file.
 * Binary RVM starts with 4 big-endian uint32 ASCII codes: 'H', 'E', 'A', 'D'.
 */
export function isBinaryRvm(input) {
  const b = toUint8Array(input);
  if (b.byteLength < 24) return false;
  return (
    b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0x48 && // 'H'
    b[4] === 0 && b[5] === 0 && b[6] === 0 && b[7] === 0x45 && // 'E'
    b[8] === 0 && b[9] === 0 && b[10] === 0 && b[11] === 0x41 && // 'A'
    b[12] === 0 && b[13] === 0 && b[14] === 0 && b[15] === 0x44 // 'D'
  );
}

/**
 * Checks whether the leading bytes are an ASCII/Text AVEVA RVM file.
 */
export function isTextRvm(input) {
  const b = toUint8Array(input);
  if (b.byteLength < 12) return false;
  // Reject files with NUL bytes in the header (binary files)
  const probeLen = Math.min(b.byteLength, 512);
  for (let i = 0; i < probeLen; i++) {
    if (b[i] === 0) return false;
  }
  const head = decodeTextAuto(b.subarray(0, probeLen));
  const lines = head.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  if (lines[0] !== 'HEAD') return false;
  return lines.length >= 2 && /^\d+\s+\d+$/.test(lines[1]);
}

export function isRvmBytes(input) {
  return isBinaryRvm(input) || isTextRvm(input);
}

export function isAttBytes(input) {
  const b = toUint8Array(input);
  if (!b.byteLength) return false;
  const probeLen = Math.min(b.byteLength, 2048);
  let nulCount = 0;
  for (let i = 0; i < probeLen; i++) {
    if (b[i] === 0) nulCount++;
  }
  // Allow UTF-16 BOM, otherwise reject binary files
  const hasUtf16Bom = b.byteLength >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff));
  if (nulCount > 0 && !hasUtf16Bom) return false;
  const text = decodeTextAuto(b.subarray(0, Math.min(b.byteLength, 8192)));
  return /(?:^|\r?\n)\s*(?:NEW\s+|BEGIN\s+|CNTB\s+|[^\r\n:=]+:=)/im.test(text);
}

// ============================================================================
// ATT Parser (AVEVA PDMS / E3D Attribute File)
// ============================================================================

function unquoteAttValue(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === "'" && last === "'") || (first === '"' && last === '"') || (first === '|' && last === '|')) {
      return s.slice(1, -1).trim();
    }
  }
  return s;
}

function normalizeAttName(name) {
  return String(name ?? '').trim().replace(/^\/+/, '').replace(/\s+/g, ' ').toLowerCase();
}

function cleanDisplayName(raw) {
  return String(raw ?? '').trim().replace(/^\/+/, '');
}

const KNOWN_PDMS_TYPES = new Set([
  'WORL', 'WORLD', 'SITE', 'ZONE', 'EQUI', 'EQUIP', 'SUBE', 'SUBEQUIP', 'NOZZ',
  'PIPE', 'BRAN', 'BRANCH', 'ELBO', 'ELBOW', 'BEND', 'TEE', 'OLET', 'REDU', 'REDUCER',
  'FLAN', 'FLANGE', 'GASK', 'BOLT', 'VALV', 'VALVE', 'VTWA', 'VFWA', 'INST', 'PCOM',
  'CAP', 'COUP', 'UNIO', 'CRSS', 'FITT', 'ATTA', 'TUBE', 'STRU', 'FRMW', 'SBFR',
  'SCTN', 'GENSEC', 'PANE', 'WALL', 'GWAL', 'STWALL', 'FLOO', 'FLOOR', 'SLAB',
  'CWAY', 'CTRAY', 'TRAY', 'HVAC', 'DUCT', 'ELEC', 'BOX', 'CYLI', 'CONE', 'SNOU',
  'DISH', 'SPHE', 'PYRA', 'RTOR', 'CTOR', 'POHE', 'EXTR', 'REVO', 'TMPL', 'GROU'
]);

/**
 * Parses an AVEVA PDMS/E3D .att file into a hierarchy + lookup index.
 */
function* modelLines(input) {
  if (!isModelSource(input)) {
    yield* decodeTextAuto(input).split(/\r?\n/);
    return;
  }
  const head = input.subarray(0, 3);
  const bom = head[0] === 0xff && head[1] === 0xfe ? 'utf-16le'
    : head[0] === 0xfe && head[1] === 0xff ? 'utf-16be'
    : head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 'utf-8' : '';
  function* decode(encoding, fatal = false) {
    const decoder = new TextDecoder(encoding, { fatal });
    for (let pos = 0; pos < input.length; pos += input.windowSize) {
      yield decoder.decode(input.subarray(pos, pos + input.windowSize), { stream: true });
    }
    yield decoder.decode();
  }
  let encoding = bom || 'utf-8';
  if (!bom) {
    // Validate across window boundaries before committing to the fallback encoding.
    try { for (const chunk of decode(encoding, true)) void chunk; }
    catch (err) {
      if (!(err instanceof TypeError)) throw err;
      encoding = 'windows-1251';
    }
  }
  let tail = '';
  for (const chunk of decode(encoding)) {
    const lines = (tail + chunk).split(/\r?\n/);
    tail = lines.pop();
    yield* lines;
  }
  yield tail;
}

export function parseAtt(input) {
  let hasExplicitEnd = false;
  for (const line of modelLines(input)) {
    if (/^\s*(?:END|CNTE)\s*$/i.test(line)) { hasExplicitEnd = true; break; }
  }
  const nodes = [];
  const stack = [];
  const byPath = new Map();
  const byName = new Map();

  function registerNode(node) {
    nodes.push(node);
    const pathKey = node.path.toLowerCase();
    if (!byPath.has(pathKey)) byPath.set(pathKey, node);

    const exactKey = node.rawName.trim().toLowerCase();
    const cleanKey = normalizeAttName(node.rawName);
    for (const k of new Set([exactKey, cleanKey].filter(Boolean))) {
      let arr = byName.get(k);
      if (!arr) {
        arr = [];
        byName.set(k, arr);
      }
      arr.push(node);
    }
  }

  for (const rawLine of modelLines(input)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Skip comment lines (AVEVA $* or # or --)
    if (trimmed.startsWith('$*') || trimmed.startsWith('--') || trimmed.startsWith('#')) continue;

    if (/^(?:END|CNTE)\s*$/i.test(trimmed)) {
      if (stack.length) stack.pop();
      continue;
    }

    const newMatch = trimmed.match(/^(?:NEW|BEGIN|CNTB)\s+(.+)$/i);
    if (newMatch) {
      const indent = rawLine.search(/\S/);
      if (!hasExplicitEnd) {
        while (stack.length && stack[stack.length - 1].indent >= indent) {
          stack.pop();
        }
      }
      let rest = newMatch[1].trim();
      let explicitType = '';
      // Check "NEW TYPE /NAME" vs "NEW /NAME"
      const splitMatch = rest.match(/^([A-Za-z][A-Za-z0-9_]{1,15})\s+(.+)$/);
      if (splitMatch && !/^\d+\s+of\s+/i.test(splitMatch[2])) {
        const maybeType = splitMatch[1].toUpperCase();
        const maybeName = splitMatch[2].trim();
        if (KNOWN_PDMS_TYPES.has(maybeType) || maybeName.startsWith('/') || maybeName.startsWith('=')) {
          explicitType = maybeType;
          rest = maybeName;
        }
      }
      const rawName = unquoteAttValue(rest);
      const cleanName = cleanDisplayName(rawName);
      const parent = stack.length ? stack[stack.length - 1] : null;
      const seg = cleanName || rawName || `node_${nodes.length + 1}`;
      const path = parent ? `${parent.path}/${seg}` : `/${seg}`;
      const attrs = Object.create(null);
      if (explicitType) attrs.TYPE = explicitType;
      const node = {
        rawName,
        cleanName,
        path,
        parentPath: parent ? parent.path : '',
        parentName: parent ? parent.cleanName : '',
        indent,
        attrs
      };
      registerNode(node);
      stack.push(node);
      continue;
    }

    // Attribute assignment inside current node
    const current = stack.length ? stack[stack.length - 1] : null;
    if (!current) continue;

    let key = '';
    let valRaw = '';
    const assignIdx = trimmed.indexOf(':=');
    if (assignIdx > 0) {
      key = trimmed.slice(0, assignIdx).trim();
      valRaw = trimmed.slice(assignIdx + 2).trim();
    } else {
      // ATT attribute names may contain Cyrillic (for example in CP1251 files).
      // Unicode escapes keep the source ASCII while accepting the same letter range.
      const colonMatch = trimmed.match(/^(:?[A-Za-z\u0410-\u042F\u0430-\u044F0-9_.\-/]{1,64})\s*[:=]\s*(.+)$/);
      if (colonMatch) {
        key = colonMatch[1].trim();
        valRaw = colonMatch[2].trim();
      }
    }
    if (!key) continue;
    key = key.replace(/^:+/, '').trim();
    const val = unquoteAttValue(valRaw);
    if (!val || /^unset$/i.test(val) || val === '=0/0') continue;
    let field = key;
    for (let i = 2; Object.hasOwn(current.attrs, field) && current.attrs[field] !== val; i++) {
      field = key + ' [' + i + ']';
    }
    current.attrs[field] = val;
    if (key.toUpperCase() === 'NAME' && !current.cleanName) {
      current.rawName = val;
      current.cleanName = cleanDisplayName(val);
      const k = normalizeAttName(val);
      if (k) {
        let arr = byName.get(k);
        if (!arr) { arr = []; byName.set(k, arr); }
        if (!arr.includes(current)) arr.push(current);
      }
    }
  }

  return { nodes, byPath, byName, count: nodes.length };
}

function resolveAttNode(group, attIndex) {
  if (!attIndex || !attIndex.count) return null;

  // 1. Exact path match
  const fullPath = group.path.toLowerCase();
  if (attIndex.byPath.has(fullPath)) return attIndex.byPath.get(fullPath);

  // 2. Suffix path match (when RVM wraps in extra MODL/SITE root or ATT omits root)
  const parts = fullPath.split('/').filter(Boolean);
  for (let start = 1; start < parts.length; start++) {
    const sub = '/' + parts.slice(start).join('/');
    if (attIndex.byPath.has(sub)) return attIndex.byPath.get(sub);
  }

  // 3. Name lookup (prefer matching parent name when duplicates exist)
  const candidates = attIndex.byName.get(group.rawName.trim().toLowerCase())
    || attIndex.byName.get(normalizeAttName(group.rawName));
  if (!candidates || !candidates.length) return null;
  if (candidates.length === 1) return candidates[0];

  const parentClean = normalizeAttName(group.parentName);
  if (parentClean) {
    const byParent = candidates.find((c) => normalizeAttName(c.parentName) === parentClean);
    if (byParent) return byParent;
  }
  // Match longest common path suffix
  let best = candidates[0];
  let bestScore = -1;
  for (const c of candidates) {
    const cParts = c.path.toLowerCase().split('/').filter(Boolean);
    let score = 0;
    for (let i = 1; i <= Math.min(parts.length, cParts.length); i++) {
      if (parts[parts.length - i] === cParts[cParts.length - i]) score++;
      else break;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

// ============================================================================
// Binary & Text RVM Parser
// ============================================================================

function decodeRvmString(bytes, encodingHint) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  if (end === 0) return '';
  const slice = bytes.subarray(0, end);
  if (encodingHint && /1251|cp1251|cyrillic/i.test(encodingHint)) {
    try { return new TextDecoder('windows-1251').decode(slice); } catch {}
  }
  return decodeTextAuto(slice);
}

function parseBinaryRvm(bytes, deferFacets = false) {
  const view = isModelSource(bytes) ? bytes : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  let pos = 0;
  let encodingHint = '';
  // PDMS/E3D writes a record marker before the payload version. Older
  // short-header exports put the version directly at offset 20.
  const headEnd = view.getUint32(16, false) || len;
  const hasRecordMarker = len >= 32 && view.getUint32(20, false) === 1 &&
    [1, 2].includes(view.getUint32(24, false)) &&
    32 + 4 * view.getUint32(28, false) <= Math.min(headEnd, len);

  const header = { info: '', note: '', date: '', user: '', encoding: '' };
  const model = { project: '', name: '' };
  const colors = new Map();
  const rootGroups = [];
  const stack = [];

  function readU32() {
    if (pos + 4 > len) throw new Error('Unexpected end of RVM file.');
    const v = view.getUint32(pos, false);
    pos += 4;
    return v;
  }

  function readF32() {
    if (pos + 4 > len) throw new Error('Unexpected end of RVM file.');
    const v = view.getFloat32(pos, false);
    pos += 4;
    return v;
  }

  function readStr() {
    const wordLen = readU32();
    const byteLen = wordLen * 4;
    if (byteLen < 0 || pos + byteLen > len) {
      throw new Error('Corrupted string in the RVM file.');
    }
    const str = decodeRvmString(bytes.subarray(pos, pos + byteLen), encodingHint);
    pos += byteLen;
    return str;
  }

  function readChunkHeader() {
    if (pos + 24 > len) return null;
    const c0 = view.getUint32(pos, false);
    const c1 = view.getUint32(pos + 4, false);
    const c2 = view.getUint32(pos + 8, false);
    const c3 = view.getUint32(pos + 12, false);
    const nextOffset = view.getUint32(pos + 16, false);
    let version = view.getUint32(pos + 20, false);
    pos += 24;
    const id = String.fromCharCode(c0 & 0xff, c1 & 0xff, c2 & 0xff, c3 & 0xff);
    if (hasRecordMarker && id !== 'END:') version = readU32();
    return { id, nextOffset, version };
  }

  while (pos + 24 <= len) {
    const chunkStart = pos;
    const ch = readChunkHeader();
    if (!ch) break;

    if (ch.id === 'HEAD') {
      header.info = readStr();
      header.note = readStr();
      header.date = readStr();
      header.user = readStr();
      if (ch.version >= 2 && (ch.nextOffset === 0 || pos < ch.nextOffset)) {
        header.encoding = readStr();
        encodingHint = header.encoding;
      }
    } else if (ch.id === 'MODL') {
      model.project = readStr();
      model.name = readStr();
    } else if (ch.id === 'COLR') {
      const materialId = readU32();
      if (pos + 4 <= len) {
        const [r, g, b] = bytes.subarray(pos, pos + 3);
        pos += 4;
        colors.set(materialId, { r, g, b });
      }
    } else if (ch.id === 'CNTB') {
      const name = readStr();
      const tx = readF32();
      const ty = readF32();
      const tz = readF32();
      const materialId = readU32();
      const parent = stack.length ? stack[stack.length - 1] : null;
      const clean = cleanDisplayName(name);
      const seg = clean || name || `group_${rootGroups.length + stack.length + 1}`;
      const path = parent ? `${parent.path}/${seg}` : `/${seg}`;
      const group = {
        rawName: name,
        cleanName: clean,
        path,
        parentName: parent ? parent.cleanName : '',
        parent,
        translation: [tx, ty, tz],
        materialId,
        primitives: [],
        children: []
      };
      if (parent) parent.children.push(group);
      else rootGroups.push(group);
      stack.push(group);
    } else if (ch.id === 'CNTE') {
      if (stack.length) stack.pop();
    } else if (ch.id === 'PRIM') {
      const kind = readU32();
      const matrix = new Float32Array(12);
      // Native files store four columns of three floats. Normalize once
      // here so the text and binary paths share the same row-major math.
      for (let i = 0; i < 12; i++) {
        matrix[hasRecordMarker ? (i % 3) * 4 + Math.floor(i / 3) : i] = readF32();
      }
      const bbox = new Float32Array(6);
      for (let i = 0; i < 6; i++) bbox[i] = readF32();

      let params = null;
      if (kind === 1) {
        // Pyramid: bottomX, bottomY, topX, topY, offsetX, offsetY, height
        params = [readF32(), readF32(), readF32(), readF32(), readF32(), readF32(), readF32()];
      } else if (kind === 2) {
        // Box: lx, ly, lz
        params = [readF32(), readF32(), readF32()];
      } else if (kind === 3) {
        // Rectangular Torus: innerRadius, outerRadius, height, angle
        params = [readF32(), readF32(), readF32(), readF32()];
      } else if (kind === 4) {
        // Circular Torus: offset (majorR), radius (minorR), angle
        params = [readF32(), readF32(), readF32()];
      } else if (kind === 5) {
        // Elliptical Dish: baseRadius, height
        params = [readF32(), readF32()];
      } else if (kind === 6) {
        // Spherical Dish: baseRadius, height
        params = [readF32(), readF32()];
      } else if (kind === 7) {
        // Snout: bottomR, topR, height, offsetX, offsetY, bottomShearX, bottomShearY, topShearX, topShearY
        params = [
          readF32(), readF32(), readF32(),
          readF32(), readF32(),
          readF32(), readF32(), readF32(), readF32()
        ];
      } else if (kind === 8) {
        // Cylinder: radius, height
        params = [readF32(), readF32()];
      } else if (kind === 9) {
        // Sphere: radius
        params = [readF32()];
      } else if (kind === 10) {
        // Line: startX, endX
        params = [readF32(), readF32()];
      } else if (kind === 11) {
        // Index the contour ranges. Expand just this primitive during tessellation.
        const start = pos;
        function contours(materialize) {
          const polygons = [];
          const polyCount = readU32();
          for (let p = 0; p < polyCount; p++) {
            const contours = [];
            const count = readU32();
            for (let c = 0; c < count; c++) {
              const floats = readU32() * 6;
              if (pos + floats * 4 > len) throw new Error('Corrupted RVM contour.');
              if (!materialize) { pos += floats * 4; continue; }
              const verts = new Float32Array(floats);
              for (let v = 0; v < floats; v++) verts[v] = readF32();
              contours.push(verts);
            }
            if (materialize) polygons.push(contours);
          }
          return polygons;
        }
        if (deferFacets) {
          contours(false);
          params = () => { pos = start; return contours(true); };
        } else params = contours(true);
      }

      if (params !== null && stack.length) {
        stack[stack.length - 1].primitives.push({ kind, matrix, bbox, params });
      }
    } else if (ch.id === 'END:') {
      break;
    }

    // Safely advance using nextOffset when valid (handles version extensions and unknown chunks)
    if (ch.nextOffset > chunkStart && ch.nextOffset <= len) {
      pos = ch.nextOffset;
    } else if (ch.id !== 'HEAD' && ch.id !== 'MODL' && ch.id !== 'COLR' && ch.id !== 'CNTB' && ch.id !== 'CNTE' && ch.id !== 'PRIM') {
      break;
    }
  }

  return { header, model, colors, rootGroups };
}

function parseTextRvm(bytes) {
  const lines = modelLines(bytes);

  const header = { info: '', note: '', date: '', user: '', encoding: '' };
  const model = { project: '', name: '' };
  const colors = new Map();
  const rootGroups = [];
  const stack = [];

  function nextLine() {
    for (;;) {
      const { value, done } = lines.next();
      if (done) return null;
      if (value.trim()) return value.trim();
    }
  }

  function nextRawLine() {
    return lines.next().value?.trim() || '';
  }

  function readNumbers(count) {
    const out = [];
    while (out.length < count) {
      const line = nextLine();
      if (line === null) break;
      const tokens = line.split(/\s+/);
      for (const t of tokens) {
        const n = Number(t);
        if (Number.isFinite(n)) out.push(n);
      }
    }
    return out;
  }

  while (true) {
    const tag = nextLine();
    if (!tag || tag === 'END:') break;
    const verNums = readNumbers(2);
    const version = verNums[0] || 1;

    if (tag === 'HEAD') {
      header.info = nextRawLine();
      header.note = nextRawLine();
      header.date = nextRawLine();
      header.user = nextRawLine();
      if (version >= 2) header.encoding = nextRawLine();
    } else if (tag === 'MODL') {
      model.project = nextRawLine();
      model.name = nextRawLine();
    } else if (tag === 'COLR') {
      const nums = readNumbers(4);
      if (nums.length >= 4) {
        const scale = nums[1] <= 1 && nums[2] <= 1 && nums[3] <= 1 ? 255 : 1;
        colors.set(nums[0], {
          r: Math.round(nums[1] * scale),
          g: Math.round(nums[2] * scale),
          b: Math.round(nums[3] * scale)
        });
      }
    } else if (tag === 'CNTB') {
      const name = nextRawLine();
      const t = readNumbers(3);
      const m = readNumbers(1);
      const parent = stack.length ? stack[stack.length - 1] : null;
      const clean = cleanDisplayName(name);
      const seg = clean || name || `group_${rootGroups.length + stack.length + 1}`;
      const path = parent ? `${parent.path}/${seg}` : `/${seg}`;
      const group = {
        rawName: name,
        cleanName: clean,
        path,
        parentName: parent ? parent.cleanName : '',
        parent,
        translation: [t[0] || 0, t[1] || 0, t[2] || 0],
        materialId: m[0] || 0,
        primitives: [],
        children: []
      };
      if (parent) parent.children.push(group);
      else rootGroups.push(group);
      stack.push(group);
    } else if (tag === 'CNTE') {
      if (stack.length) stack.pop();
    } else if (tag === 'PRIM') {
      const kind = readNumbers(1)[0] || 0;
      const matrix = Float32Array.from(readNumbers(12));
      const bbox = Float32Array.from(readNumbers(6));
      let params = null;
      if (kind === 1) params = readNumbers(7);
      else if (kind === 2) params = readNumbers(3);
      else if (kind === 3) params = readNumbers(4);
      else if (kind === 4) params = readNumbers(3);
      else if (kind === 5) params = readNumbers(2);
      else if (kind === 6) params = readNumbers(2);
      else if (kind === 7) params = readNumbers(9);
      else if (kind === 8) params = readNumbers(2);
      else if (kind === 9) params = readNumbers(1);
      else if (kind === 10) params = readNumbers(2);
      else if (kind === 11) {
        const polyCount = readNumbers(1)[0] || 0;
        const polygons = new Array(polyCount);
        for (let p = 0; p < polyCount; p++) {
          const contourCount = readNumbers(1)[0] || 0;
          const contours = new Array(contourCount);
          for (let c = 0; c < contourCount; c++) {
            const vertCount = readNumbers(1)[0] || 0;
            contours[c] = Float32Array.from(readNumbers(vertCount * 6));
          }
          polygons[p] = contours;
        }
        params = polygons;
      }
      if (params !== null && stack.length) {
        stack[stack.length - 1].primitives.push({ kind, matrix, bbox, params });
      }
    }
  }

  return { header, model, colors, rootGroups };
}

export function parseRvm(input, deferFacets = false) {
  const bytes = isModelSource(input) ? input : toUint8Array(input);
  const head = bytes.subarray(0, 8192);
  if (isBinaryRvm(head)) return parseBinaryRvm(bytes, deferFacets);
  if (isTextRvm(head)) return parseTextRvm(bytes);
  throw new Error('Expected a valid AVEVA RVM file.');
}

// ============================================================================
// Primitive Tessellation (Local Space -> Interleaved [px,py,pz,nx,ny,nz] + inds)
// ============================================================================

function createMeshBuilder() {
  const verts = [];
  const inds = [];
  return {
    addVertex(px, py, pz, nx, ny, nz) {
      const idx = verts.length / 6;
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > EPS) {
        nx /= nLen; ny /= nLen; nz /= nLen;
      } else {
        nx = 0; ny = 0; nz = 1;
      }
      verts.push(px, py, pz, nx, ny, nz);
      return idx;
    },
    addTri(a, b, c) {
      inds.push(a, b, c);
    },
    addQuadFlat(p0, p1, p2, p3) {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-10) {
        const vx2 = p3[0] - p0[0], vy2 = p3[1] - p0[1], vz2 = p3[2] - p0[2];
        nx = uy * vz2 - uz * vy2;
        ny = uz * vx2 - ux * vz2;
        nz = ux * vy2 - uy * vx2;
      }
      if (Math.hypot(nx, ny, nz) < 1e-10) return;
      const i0 = this.addVertex(p0[0], p0[1], p0[2], nx, ny, nz);
      const i1 = this.addVertex(p1[0], p1[1], p1[2], nx, ny, nz);
      const i2 = this.addVertex(p2[0], p2[1], p2[2], nx, ny, nz);
      const i3 = this.addVertex(p3[0], p3[1], p3[2], nx, ny, nz);
      inds.push(i0, i1, i2, i0, i2, i3);
    },
    build() {
      if (!verts.length || !inds.length) return null;
      const vArr = new Float32Array(verts);
      const vCount = verts.length / 6;
      const useU16 = vCount <= 65535;
      const iArr = useU16 ? Uint16Array.from(inds) : Uint32Array.from(inds);
      return {
        verts: vArr,
        inds: iArr,
        indexBytes: useU16 ? 2 : 4,
        triangles: Math.floor(iArr.length / 3)
      };
    }
  };
}

function tessellateBox([lx, ly, lz]) {
  const hx = Math.abs(lx) * 0.5;
  const hy = Math.abs(ly) * 0.5;
  const hz = Math.abs(lz) * 0.5;
  if (hx < EPS && hy < EPS && hz < EPS) return null;
  const mb = createMeshBuilder();
  const c000 = [-hx, -hy, -hz], c100 = [hx, -hy, -hz], c110 = [hx, hy, -hz], c010 = [-hx, hy, -hz];
  const c001 = [-hx, -hy, hz], c101 = [hx, -hy, hz], c111 = [hx, hy, hz], c011 = [-hx, hy, hz];
  mb.addQuadFlat(c001, c101, c111, c011); // +Z
  mb.addQuadFlat(c010, c110, c100, c000); // -Z
  mb.addQuadFlat(c100, c110, c111, c101); // +X
  mb.addQuadFlat(c010, c000, c001, c011); // -X
  mb.addQuadFlat(c010, c011, c111, c110); // +Y
  mb.addQuadFlat(c000, c100, c101, c001); // -Y
  return mb.build();
}

function tessellatePyramid([bx, by, tx, ty, ox, oy, h]) {
  const hbx = Math.abs(bx) * 0.5, hby = Math.abs(by) * 0.5;
  const htx = Math.abs(tx) * 0.5, hty = Math.abs(ty) * 0.5;
  const hh = h * 0.5;
  if (Math.abs(h) < EPS && hbx < EPS && htx < EPS) return null;
  const b0 = [-hbx, -hby, -hh], b1 = [hbx, -hby, -hh], b2 = [hbx, hby, -hh], b3 = [-hbx, hby, -hh];
  const t0 = [ox - htx, oy - hty, hh], t1 = [ox + htx, oy - hty, hh], t2 = [ox + htx, oy + hty, hh], t3 = [ox - htx, oy + hty, hh];
  const mb = createMeshBuilder();
  if (hbx > EPS && hby > EPS) mb.addQuadFlat(b3, b2, b1, b0);
  if (htx > EPS && hty > EPS) mb.addQuadFlat(t0, t1, t2, t3);
  mb.addQuadFlat(b0, b1, t1, t0);
  mb.addQuadFlat(b1, b2, t2, t1);
  mb.addQuadFlat(b2, b3, t3, t2);
  mb.addQuadFlat(b3, b0, t0, t3);
  return mb.build();
}

function tessellateCylinder([radius, height], segs) {
  const r = Math.abs(radius);
  const hh = height * 0.5;
  if (r < EPS) return axialLine(height);
  if (Math.abs(height) < EPS) {
    const disk = createMeshBuilder();
    disk.addVertex(0, 0, 0, 0, 0, 1);
    for (let i = 0; i < segs; i++) {
      const a = i * TWO_PI / segs;
      disk.addVertex(r * Math.cos(a), r * Math.sin(a), 0, 0, 0, 1);
      disk.addTri(0, i + 1, (i + 1) % segs + 1);
    }
    return disk.build();
  }
  const n = Math.max(6, segs);
  const mb = createMeshBuilder();

  // Side surface
  const sideStart = 0;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TWO_PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    mb.addVertex(r * ca, r * sa, -hh, ca, sa, 0);
    mb.addVertex(r * ca, r * sa, hh, ca, sa, 0);
  }
  for (let i = 0; i < n; i++) {
    const b0 = sideStart + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    mb.addTri(b0, b1, t1);
    mb.addTri(b0, t1, t0);
  }

  // Top cap (+Z)
  const topCenter = mb.addVertex(0, 0, hh, 0, 0, 1);
  const topRing = topCenter + 1;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TWO_PI;
    mb.addVertex(r * Math.cos(a), r * Math.sin(a), hh, 0, 0, 1);
  }
  for (let i = 0; i < n; i++) mb.addTri(topCenter, topRing + i, topRing + i + 1);

  // Bottom cap (-Z)
  const botCenter = mb.addVertex(0, 0, -hh, 0, 0, -1);
  const botRing = botCenter + 1;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TWO_PI;
    mb.addVertex(r * Math.cos(a), r * Math.sin(a), -hh, 0, 0, -1);
  }
  for (let i = 0; i < n; i++) mb.addTri(botCenter, botRing + i + 1, botRing + i);

  return mb.build();
}

function tessellateSnout([rb, rt, h, ox, oy, bsx, bsy, tsx, tsy], segs) {
  const r0 = Math.max(0, rb);
  const r1 = Math.max(0, rt);
  if (h === 0 && rb === rt && !ox && !oy && !bsx && !bsy && !tsx && !tsy) {
    return tessellateCylinder([rb, 0], segs);
  }
  if ((r0 < EPS && r1 < EPS) || Math.abs(h) < EPS) return null;
  const n = Math.max(6, segs);
  const hh = h * 0.5;
  const tanBsx = Math.tan(Math.max(-1.45, Math.min(1.45, bsx || 0)));
  const tanBsy = Math.tan(Math.max(-1.45, Math.min(1.45, bsy || 0)));
  const tanTsx = Math.tan(Math.max(-1.45, Math.min(1.45, tsx || 0)));
  const tanTsy = Math.tan(Math.max(-1.45, Math.min(1.45, tsy || 0)));

  const botPts = [];
  const topPts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TWO_PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    const bx = r0 * ca, by = r0 * sa;
    const bz = -hh + bx * tanBsx + by * tanBsy;
    const tx = ox + r1 * ca, ty = oy + r1 * sa;
    const tz = hh + (r1 * ca) * tanTsx + (r1 * sa) * tanTsy;
    botPts.push([bx, by, bz, ca, sa]);
    topPts.push([tx, ty, tz, ca, sa]);
  }

  const mb = createMeshBuilder();
  const baseIdx = 0;
  for (let i = 0; i <= n; i++) {
    const bp = botPts[i];
    const tp = topPts[i];
    // Tangent along slant and around circumference for smooth normal
    const sx = tp[0] - bp[0], sy = tp[1] - bp[1], sz = tp[2] - bp[2];
    const tx = -bp[4], ty = bp[3], tz = 0;
    let nx = ty * sz - tz * sy;
    let ny = tz * sx - tx * sz;
    let nz = tx * sy - ty * sx;
    if (Math.hypot(nx, ny, nz) < EPS) { nx = bp[3]; ny = bp[4]; nz = 0; }
    mb.addVertex(bp[0], bp[1], bp[2], nx, ny, nz);
    mb.addVertex(tp[0], tp[1], tp[2], nx, ny, nz);
  }
  for (let i = 0; i < n; i++) {
    const b0 = baseIdx + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    if (r0 > EPS) mb.addTri(b0, b1, t1);
    if (r1 > EPS) mb.addTri(b0, t1, t0);
  }

  // Bottom cap
  if (r0 > EPS) {
    const bnx = tanBsx, bny = tanBsy, bnz = -1;
    const c = mb.addVertex(0, 0, -hh, bnx, bny, bnz);
    const start = c + 1;
    for (let i = 0; i <= n; i++) mb.addVertex(botPts[i][0], botPts[i][1], botPts[i][2], bnx, bny, bnz);
    for (let i = 0; i < n; i++) mb.addTri(c, start + i + 1, start + i);
  }
  // Top cap
  if (r1 > EPS) {
    const tnx = -tanTsx, tny = -tanTsy, tnz = 1;
    const c = mb.addVertex(ox, oy, hh, tnx, tny, tnz);
    const start = c + 1;
    for (let i = 0; i <= n; i++) mb.addVertex(topPts[i][0], topPts[i][1], topPts[i][2], tnx, tny, tnz);
    for (let i = 0; i < n; i++) mb.addTri(c, start + i, start + i + 1);
  }

  return mb.build();
}

function tessellateSphere([radius], segs) {
  const r = Math.abs(radius);
  if (r < EPS) return null;
  const uSegs = Math.max(8, segs);
  const vSegs = Math.max(6, Math.round(uSegs / 2));
  const mb = createMeshBuilder();

  for (let v = 0; v <= vSegs; v++) {
    const phi = (v / vSegs) * Math.PI;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let u = 0; u <= uSegs; u++) {
      const theta = (u / uSegs) * TWO_PI;
      const nx = sp * Math.cos(theta);
      const ny = sp * Math.sin(theta);
      const nz = cp;
      mb.addVertex(r * nx, r * ny, r * nz, nx, ny, nz);
    }
  }
  const stride = uSegs + 1;
  for (let v = 0; v < vSegs; v++) {
    for (let u = 0; u < uSegs; u++) {
      const a = v * stride + u;
      const b = a + stride;
      if (v > 0) mb.addTri(a, b, a + 1);
      if (v < vSegs - 1) mb.addTri(a + 1, b, b + 1);
    }
  }
  return mb.build();
}

function tessellateEllipticalDish([baseRadius, height], segs) {
  const r = Math.abs(baseRadius);
  const h = height;
  if (r < EPS || Math.abs(h) < EPS) return null;
  const uSegs = Math.max(8, segs);
  const vSegs = Math.max(4, Math.round(uSegs / 3));
  const mb = createMeshBuilder();
  const signH = h >= 0 ? 1 : -1;
  const absH = Math.abs(h);

  for (let v = 0; v <= vSegs; v++) {
    const phi = (v / vSegs) * (Math.PI * 0.5);
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const ringR = r * cp;
    const z = h * sp;
    for (let u = 0; u <= uSegs; u++) {
      const theta = (u / uSegs) * TWO_PI;
      const ct = Math.cos(theta), st = Math.sin(theta);
      const nx = absH * cp * ct;
      const ny = absH * cp * st;
      const nz = signH * r * sp;
      mb.addVertex(ringR * ct, ringR * st, z, nx, ny, nz);
    }
  }
  const stride = uSegs + 1;
  for (let v = 0; v < vSegs; v++) {
    for (let u = 0; u < uSegs; u++) {
      const a = v * stride + u;
      const b = a + stride;
      if (signH > 0) {
        mb.addTri(a, a + 1, b);
        if (v < vSegs - 1) mb.addTri(a + 1, b + 1, b);
      } else {
        mb.addTri(a, b, a + 1);
        if (v < vSegs - 1) mb.addTri(a + 1, b, b + 1);
      }
    }
  }

  // Flat base cap at z = 0
  const capN = -signH;
  const center = mb.addVertex(0, 0, 0, 0, 0, capN);
  const start = center + 1;
  for (let u = 0; u <= uSegs; u++) {
    const theta = (u / uSegs) * TWO_PI;
    mb.addVertex(r * Math.cos(theta), r * Math.sin(theta), 0, 0, 0, capN);
  }
  for (let u = 0; u < uSegs; u++) {
    if (signH > 0) mb.addTri(center, start + u + 1, start + u);
    else mb.addTri(center, start + u, start + u + 1);
  }
  return mb.build();
}

function tessellateSphericalDish([baseRadius, height], segs) {
  const r = Math.abs(baseRadius);
  const h = height;
  if (r < EPS || Math.abs(h) < EPS) return null;
  const absH = Math.abs(h);
  const signH = h >= 0 ? 1 : -1;
  const R = (r * r + absH * absH) / (2 * absH);
  const cz = signH * (absH - R);
  const maxTheta = Math.acos(Math.max(-1, Math.min(1, (R - absH) / R)));

  const uSegs = Math.max(8, segs);
  const vSegs = Math.max(4, Math.round(uSegs / 3));
  const mb = createMeshBuilder();

  for (let v = 0; v <= vSegs; v++) {
    const a = (v / vSegs) * maxTheta; // 0 = apex, maxTheta = base rim
    const sa = Math.sin(a), ca = Math.cos(a);
    const ringR = R * sa;
    const z = cz + signH * R * ca;
    for (let u = 0; u <= uSegs; u++) {
      const phi = (u / uSegs) * TWO_PI;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      mb.addVertex(ringR * cp, ringR * sp, z, sa * cp, sa * sp, signH * ca);
    }
  }
  const stride = uSegs + 1;
  for (let v = 0; v < vSegs; v++) {
    for (let u = 0; u < uSegs; u++) {
      const a = v * stride + u;
      const b = a + stride;
      if (signH > 0) {
        if (v > 0) mb.addTri(a, b, a + 1);
        mb.addTri(a + 1, b, b + 1);
      } else {
        if (v > 0) mb.addTri(a, a + 1, b);
        mb.addTri(a + 1, b + 1, b);
      }
    }
  }

  // Base cap at z = 0
  const capN = -signH;
  const center = mb.addVertex(0, 0, 0, 0, 0, capN);
  const start = center + 1;
  for (let u = 0; u <= uSegs; u++) {
    const phi = (u / uSegs) * TWO_PI;
    mb.addVertex(r * Math.cos(phi), r * Math.sin(phi), 0, 0, 0, capN);
  }
  for (let u = 0; u < uSegs; u++) {
    if (signH > 0) mb.addTri(center, start + u + 1, start + u);
    else mb.addTri(center, start + u, start + u + 1);
  }
  return mb.build();
}

function tessellateCircularTorus([majorR, minorR, angle], segs) {
  const R = Math.abs(majorR);
  const r = Math.abs(minorR);
  const ang = Math.abs(angle);
  if (r < EPS || ang < EPS) return null;
  const sweepSegs = Math.max(3, Math.ceil((ang / TWO_PI) * Math.max(8, segs)));
  const tubeSegs = Math.max(6, Math.round(segs * 0.85));
  const mb = createMeshBuilder();

  for (let i = 0; i <= sweepSegs; i++) {
    const u = (i / sweepSegs) * angle;
    const cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= tubeSegs; j++) {
      const v = (j / tubeSegs) * TWO_PI;
      const cv = Math.cos(v), sv = Math.sin(v);
      const radial = R + r * cv;
      const px = radial * cu;
      const py = radial * su;
      const pz = r * sv;
      const nx = cv * cu;
      const ny = cv * su;
      const nz = sv;
      mb.addVertex(px, py, pz, nx, ny, nz);
    }
  }
  const stride = tubeSegs + 1;
  for (let i = 0; i < sweepSegs; i++) {
    for (let j = 0; j < tubeSegs; j++) {
      const a = i * stride + j;
      const b = a + stride;
      mb.addTri(a, b, a + 1);
      mb.addTri(a + 1, b, b + 1);
    }
  }

  // End caps when partial torus
  if (ang < TWO_PI - 1e-3) {
    const sign = angle >= 0 ? 1 : -1;
    // Start cap at u = 0 (normal = (0, -sign, 0))
    const c0 = mb.addVertex(R, 0, 0, 0, -sign, 0);
    const s0 = c0 + 1;
    for (let j = 0; j <= tubeSegs; j++) {
      const v = (j / tubeSegs) * TWO_PI;
      mb.addVertex(R + r * Math.cos(v), 0, r * Math.sin(v), 0, -sign, 0);
    }
    for (let j = 0; j < tubeSegs; j++) {
      if (sign > 0) mb.addTri(c0, s0 + j, s0 + j + 1);
      else mb.addTri(c0, s0 + j + 1, s0 + j);
    }

    // End cap at u = angle (normal = (-sin(angle)*sign, cos(angle)*sign, 0))
    const cu = Math.cos(angle), su = Math.sin(angle);
    const enx = -su * sign, eny = cu * sign;
    const c1 = mb.addVertex(R * cu, R * su, 0, enx, eny, 0);
    const s1 = c1 + 1;
    for (let j = 0; j <= tubeSegs; j++) {
      const v = (j / tubeSegs) * TWO_PI;
      const radial = R + r * Math.cos(v);
      mb.addVertex(radial * cu, radial * su, r * Math.sin(v), enx, eny, 0);
    }
    for (let j = 0; j < tubeSegs; j++) {
      if (sign > 0) mb.addTri(c1, s1 + j + 1, s1 + j);
      else mb.addTri(c1, s1 + j, s1 + j + 1);
    }
  }
  return mb.build();
}

function tessellateRectangularTorus([innerR, outerR, height, angle], segs) {
  const rIn = Math.min(Math.abs(innerR), Math.abs(outerR));
  const rOut = Math.max(Math.abs(innerR), Math.abs(outerR));
  const hh = Math.abs(height) * 0.5;
  const ang = Math.abs(angle);
  if (rOut - rIn < EPS || hh < EPS || ang < EPS) return null;
  const sweepSegs = Math.max(2, Math.ceil((ang / TWO_PI) * Math.max(8, segs)));
  const mb = createMeshBuilder();

  for (let i = 0; i < sweepSegs; i++) {
    const a0 = (i / sweepSegs) * angle;
    const a1 = ((i + 1) / sweepSegs) * angle;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);

    const iB0 = [rIn * c0, rIn * s0, -hh], iT0 = [rIn * c0, rIn * s0, hh];
    const oB0 = [rOut * c0, rOut * s0, -hh], oT0 = [rOut * c0, rOut * s0, hh];
    const iB1 = [rIn * c1, rIn * s1, -hh], iT1 = [rIn * c1, rIn * s1, hh];
    const oB1 = [rOut * c1, rOut * s1, -hh], oT1 = [rOut * c1, rOut * s1, hh];

    mb.addQuadFlat(oB0, oB1, oT1, oT0); // outer wall
    mb.addQuadFlat(iB1, iB0, iT0, iT1); // inner wall
    mb.addQuadFlat(iT0, oT0, oT1, iT1); // top
    mb.addQuadFlat(oB0, iB0, iB1, oB1); // bottom
  }

  if (ang < TWO_PI - 1e-3) {
    mb.addQuadFlat([rIn, 0, -hh], [rOut, 0, -hh], [rOut, 0, hh], [rIn, 0, hh]);
    const c = Math.cos(angle), s = Math.sin(angle);
    mb.addQuadFlat([rOut * c, rOut * s, -hh], [rIn * c, rIn * s, -hh], [rIn * c, rIn * s, hh], [rOut * c, rOut * s, hh]);
  }
  return mb.build();
}

// Some PDMS quads cross themselves. Split at the actual edge intersection
// instead of filling across the two lobes. Leave ordinary concave quads alone.
function splitCrossedQuad(ring, coords, mb, normal) {
  for (let i = 0; i < 2; i++) {
    const [a,b,c,d] = [0,1,2,3].map(j => ring[(j + i) % 4]);
    const x = b.x-a.x, y = b.y-a.y, u = d.x-c.x, v = d.y-c.y;
    const det = x*v-y*u;
    if (Math.abs(det) < 1e-12) continue;
    const t = ((c.x-a.x)*v-(c.y-a.y)*u) / det;
    const s = ((c.x-a.x)*y-(c.y-a.y)*x) / det;
    if (!(0 < t && t < 1 && 0 < s && s < 1)) continue;
    const at = (j, f) => [0,1,2].map(k =>
      coords[6*j+k] * (1-f) + coords[6*((j+1)%4)+k] * f);
    const p = at(i,t), q = at(i+2,s);
    // At large survey offsets a single Float32 rounding step can exceed
    // 0.01 model units. Compare the two intersections at source precision.
    const tolerance = Math.max(1e-6, ...p.map(Math.abs), ...q.map(Math.abs)) * 2 ** -22;
    if (p.some((value, k) => Math.abs(value-q[k]) > tolerance)) continue;
    const mid = mb.addVertex(...p.map((v, k) => (v + q[k]) / 2), ...normal);
    mb.addTri(mid, b.idx, c.idx);
    mb.addTri(mid, d.idx, a.idx);
    return true;
  }
  return false;
}

// A notch touching an outer edge may be encoded by two parallel runs
// traversing the very same interval in the same direction. Join the two
// disjoint remainders and reverse the intervening chain, retaining every point.
function openNotch(ring) {
  const runs = new Map();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (a.x !== b.x && a.y !== b.y) continue;
    const vertical = a.x === b.x;
    const key = vertical ? 'x' + a.x : 'y' + a.y;
    const start = vertical ? a.y : a.x, end = vertical ? b.y : b.x;
    if (start === end) continue;
    let previous = runs.get(key);
    if (!previous) runs.set(key, previous = []);
    for (const edge of previous) {
      const t = (start - edge.start) / (edge.end - edge.start);
      const u = (end - edge.start) / (edge.end - edge.start);
      if ((t < 0 && u > 0 && u < 1) || (t > 0 && t < 1 && u > 1)) {
        const chain = ring.slice(edge.i + 1, i + 1).reverse();
        for (let j = 0; j < chain.length; j++) ring[edge.i + 1 + j] = chain[j];
        return;
      }
    }
    previous.push({ i, start, end });
  }
}

function tessellateFacetGroup(polygons) {
  if (!Array.isArray(polygons) || !polygons.length) return null;
  const mb = createMeshBuilder();

  for (const contours of polygons) {
    if (!contours || !contours.length) continue;
    const first = contours[0];
    if (!first || first.length < 18) continue; // need at least 3 vertices (3 * 6 floats)

    // Compute polygon normal from Newell's method on outer contour
    const vCount0 = Math.floor(first.length / 6);
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < vCount0; i++) {
      const j = (i + 1) % vCount0;
      const ax = first[i * 6], ay = first[i * 6 + 1], az = first[i * 6 + 2];
      const bx = first[j * 6], by = first[j * 6 + 1], bz = first[j * 6 + 2];
      nx += (ay - by) * (az + bz);
      ny += (az - bz) * (ax + bx);
      nz += (ax - bx) * (ay + by);
    }
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-10) {
      // Fallback to first vertex's stored normal
      nx = first[3]; ny = first[4]; nz = first[5];
    } else {
      nx /= nLen; ny /= nLen; nz /= nLen;
    }

    // Fast path: single triangle
    if (contours.length === 1 && vCount0 === 3) {
      const i0 = mb.addVertex(first[0], first[1], first[2], first[3] || nx, first[4] || ny, first[5] || nz);
      const i1 = mb.addVertex(first[6], first[7], first[8], first[9] || nx, first[10] || ny, first[11] || nz);
      const i2 = mb.addVertex(first[12], first[13], first[14], first[15] || nx, first[16] || ny, first[17] || nz);
      mb.addTri(i0, i1, i2);
      continue;
    }

    // Project contours to 2D plane orthogonal to dominant normal axis
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const dropAxis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    const project = (x, y, z) => (
      dropAxis === 0 ? [y, z] : dropAxis === 1 ? [z, x] : [x, y]
    );

    const rings = [];
    for (const cArr of contours) {
      const vc = Math.floor(cArr.length / 6);
      if (vc < 3) continue;
      const ring = [];
      for (let i = 0; i < vc; i++) {
        const px = cArr[i * 6], py = cArr[i * 6 + 1], pz = cArr[i * 6 + 2];
        const vnx = cArr[i * 6 + 3], vny = cArr[i * 6 + 4], vnz = cArr[i * 6 + 5];
        const hasN = Math.hypot(vnx, vny, vnz) > EPS;
        const vIdx = mb.addVertex(px, py, pz, hasN ? vnx : nx, hasN ? vny : ny, hasN ? vnz : nz);
        const [u, v] = project(px, py, pz);
        ring.push({ x: u, y: v, idx: vIdx });
      }
      // Remove duplicate closing vertex
      if (ring.length > 3) {
        const a = ring[0], b = ring[ring.length - 1];
        if (Math.hypot(a.x - b.x, a.y - b.y) < EPS) ring.pop();
      }
      if (ring.length >= 3) rings.push(ring);
    }
    if (!rings.length) continue;

    if (rings.length === 1 && rings[0].length === 4 &&
        splitCrossedQuad(rings[0], first, mb, [nx,ny,nz])) continue;

    if (rings.length === 1 && rings[0].length >= 6) openNotch(rings[0]);

    // Use the complete projected polygon. A fan or nearest-vertex bridge
    // can cover part of a hole even with the expected triangle count.
    const xy = [], holes = [], ids = [];
    for (const ring of rings) {
      if (ids.length) holes.push(ids.length);
      for (const point of ring) {
        xy.push(point.x, point.y);
        ids.push(point.idx);
      }
    }
    const triangles = earcut(xy, holes);
    const reverse = [nx, ny, nz][dropAxis] < 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const a = ids[triangles[i]], b = ids[triangles[i+1]], c = ids[triangles[i+2]];
      if (reverse) mb.addTri(a, c, b);
      else mb.addTri(a, b, c);
    }
  }

  return mb.build();
}

function primitiveCacheKey(kind, params, segs) {
  if (kind === 11 || kind === 10) return null; // Facets and line extents are instance-specific
  if (!Array.isArray(params)) return null;
  return `${kind}:${segs}:${params.join(',')}`;
}

// Zero-area PDMS primitives still carry placement and object metadata.
function pathGeometry(points) {
  const inds = [];
  for (let i = 1; i < points.length; i++) inds.push(i - 1, i);
  if (points.length === 1) inds.push(0);
  return {
    mode: points.length === 1 ? 'points' : 'lines',
    verts: Float32Array.from(points.flatMap(point => [...point, 0, 0, 1])),
    inds: Uint16Array.from(inds), indexBytes: 2, triangles: 0
  };
}

function axialLine(height, bounds) {
  if (bounds && bounds[5] > bounds[2]) return pathGeometry([[0,0,bounds[2]], [0,0,bounds[5]]]);
  if (bounds && bounds[3] > bounds[0] && bounds[4] === bounds[1]) {
    return pathGeometry([Array.from(bounds.slice(0,3)), Array.from(bounds.slice(3))]);
  }
  return pathGeometry(height ? [[0,0,-height/2], [0,0,height/2]] : [[0,0,0]]);
}

function tessellatePrimitive(kind, params, segs, bounds) {
  switch (kind) {
    case 1: return tessellatePyramid(params);
    case 2: return tessellateBox(params);
    case 3: {
      const [a, b, h, angle] = params;
      if (a !== b || h !== 0) return tessellateRectangularTorus(params, segs);
      const count = Math.max(2, Math.ceil(Math.abs(angle) / TWO_PI * segs));
      return pathGeometry(Array.from({length: count + 1}, (_, i) =>
        [a * Math.cos(i * angle / count), a * Math.sin(i * angle / count), 0]));
    }
    case 4: return tessellateCircularTorus(params, segs);
    case 5: return tessellateEllipticalDish(params, segs);
    case 6: return tessellateSphericalDish(params, segs);
    case 7: return tessellateSnout(params, segs);
    case 8: return tessellateCylinder(params, segs);
    case 9: return tessellateSphere(params, segs);
    case 10: return axialLine(params[1], bounds);
    case 11: return tessellateFacetGroup(params);
    default: return null;
  }
}

// ============================================================================
// Coordinate Conversion & High-level RVM + ATT -> P3DM Model Data
// ============================================================================

/**
 * Converts RVM 3x4 row-major Z-up matrix into Three.js 4x4 column-major Y-up matrix.
 * R_zup_to_yup: (x, y, z)_zup -> (x, z, -y)_yup  (det = +1)
 */
function rvmMatrixToThreeYup(m) {
  // m is [r00,r01,r02,tx, r10,r11,r12,ty, r20,r21,r22,tz]
  // Row 0' = Row 0
  // Row 1' = Row 2
  // Row 2' = -Row 1
  return new Float32Array([
    m[0], m[8], -m[4], 0,
    m[1], m[9], -m[5], 0,
    m[2], m[10], -m[6], 0,
    m[3], m[11], -m[7], 1
  ]);
}

function inferPdmsClass(rawType, name, ancestors) {
  const candidates = [rawType, name, ...ancestors.map((a) => a.attType || a.cleanName)].filter(Boolean);
  for (const c of candidates) {
    const s = String(c).trim();
    for (const [re, cls] of PDMS_TYPE_PATTERNS) {
      if (re.test(s)) return cls;
    }
  }
  if (rawType) return String(rawType).trim().toUpperCase().slice(0, 24);
  return 'RvmElement';
}

function pickAttr(attrs, keys) {
  if (!attrs) return '';
  for (const k of keys) {
    if (attrs[k]) return String(attrs[k]).trim();
    const upper = k.toUpperCase();
    for (const [ak, av] of Object.entries(attrs)) {
      if (ak.toUpperCase() === upper && av) return String(av).trim();
    }
  }
  return '';
}

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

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

/**
 * Generates a deterministic 22-character IFC-compatible GlobalId ([0-9A-Za-z_$]{22})
 * from an RVM hierarchical path. Stable across reloads and ATT attachment, URL-safe,
 * and compatible with existing tag_geometry / API validation.
 */
export function stableRvmGuid(path, occurrence = 1) {
  const key = occurrence === 1 ? (path || '/RVM') : `${path || '/RVM'}#${occurrence}`;
  const h1 = hashStr32(key, 0x811c9dc5);
  const h2 = hashStr32(key, 0x9e3779b9);
  const h3 = hashStr32(key + '\0', 0x517cc1b7);
  const h4 = hashStr32('\0' + key, 0x243f6a88);
  const words = [h1, h2, h3, h4];
  let out = 'RVM_';
  // Encode 18 base-64 chars (108 bits) from the 4x32-bit hashes
  let bitBuf = 0;
  let bitCount = 0;
  let byteIdx = 0;
  const totalBytes = words.length * 4;
  while (out.length < 22) {
    while (bitCount < 6 && byteIdx < totalBytes) {
      bitBuf = (bitBuf << 8) | ((words[byteIdx >>> 2] >>> ((3 - (byteIdx & 3)) * 8)) & 0xff);
      bitCount += 8;
      byteIdx++;
    }
    bitCount -= 6;
    out += IFC_GUID_CHARS[(bitBuf >>> bitCount) & 63];
  }
  return out;
}

function stableGuidFromPath(path, seenCounts) {
  const base = path || '/RVM';
  const count = (seenCounts.get(base) || 0) + 1;
  seenCounts.set(base, count);
  return stableRvmGuid(base, count);
}

/**
 * Full pipeline: parses RVM (+ optional ATT), tessellates primitives,
 * centers coordinates if coordinateToOrigin=true, and returns P3DM-ready structures.
 */
export function parseRvmToModelData(rvmInput, {
  attInput = null,
  coordinateToOrigin = true,
  circleSegments = 16,
  onProgress, emitGeometry
} = {}) {
  onProgress?.('Reading RVM structure…', 20);
  const parsed = parseRvm(rvmInput, true);
  const attIndex = attInput ? (onProgress?.('Parsing ATT attributes…', 35), parseAtt(attInput)) : null;

  const geomCache = new Map();
  const geometries = [];
  const elements = [];
  const parts = [];
  const extraMeta = {};
  const seenGuids = new Map();
  let totalTriangles = 0;

  // Flatten groups into elements (each named group with primitives becomes an element;
  // unnamed leaf groups roll up into their nearest named ancestor).
  const collected = [];

  function walk(group, ancestors) {
    const attNode = resolveAttNode(group, attIndex);
    const attAttrs = attNode?.attrs || null;
    const attType = pickAttr(attAttrs, ['TYPE', 'STYP', 'CLASS']);
    const nodeInfo = {
      group,
      attNode,
      attAttrs,
      attType,
      cleanName: group.cleanName || attNode?.cleanName || ''
    };
    const nextAncestors = [...ancestors, nodeInfo];

    if (group.primitives.length) {
      // Find target owner: this group if named, else nearest named ancestor
      let owner = nodeInfo;
      if (!owner.cleanName) {
        for (let i = ancestors.length - 1; i >= 0; i--) {
          if (ancestors[i].cleanName) {
            owner = ancestors[i];
            break;
          }
        }
      }
      collected.push({ owner, prims: group.primitives, ancestors: nextAncestors, materialId: group.materialId });
    }

    for (const child of group.children) {
      walk(child, nextAncestors);
    }
  }

  for (const root of parsed.rootGroups) {
    walk(root, []);
  }

  onProgress?.('Tessellating RVM 3D primitives…', 50);

  // Group collected primitives by owner group object so rolled-up unnamed children merge cleanly
  const ownerEntryMap = new Map();
  const groupIds = new Map();
  const groupPath = (group) => {
    const path = [];
    for (let current = group; current; current = current.parent) {
      if (!groupIds.has(current)) groupIds.set(current, groupIds.size + 1);
      path.push([groupIds.get(current), current.cleanName || current.rawName, '']);
    }
    return path.reverse();
  };
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let idx = 0; idx < collected.length; idx++) {
    const { owner, prims, ancestors, materialId } = collected[idx];
    if (idx % 128 === 0 && collected.length > 0) {
      onProgress?.('Tessellating RVM 3D primitives…', 50 + 28 * (idx / collected.length));
    }

    const localParts = [];
    for (const prim of prims) {
      if (typeof prim.params === 'function') prim.params = prim.params();
      const cacheKey = primitiveCacheKey(prim.kind, prim.params, circleSegments);
      let gIdx = cacheKey !== null ? geomCache.get(cacheKey) : undefined;
      if (gIdx === undefined) {
        const mesh = tessellatePrimitive(prim.kind, prim.params, circleSegments, prim.bbox);
        if (!mesh) continue;
        gIdx = geometries.length;
        geometries.push(emitGeometry ? emitGeometry(mesh) : mesh);
        if (cacheKey !== null) geomCache.set(cacheKey, gIdx);
      }
      const mat4 = rvmMatrixToThreeYup(prim.matrix);
      if (!mat4.every(Number.isFinite)) continue;
      totalTriangles += geometries[gIdx].triangles;
      localParts.push({ gIdx, matrix: mat4 });

      // Update world bounding box using primitive translation (or transformed bbox corners)
      const bb = prim.bbox;
      if (bb && bb.length === 6 && bb.every(Number.isFinite) && (bb[3] > bb[0] || bb[4] > bb[1] || bb[5] > bb[2])) {
        const xs = [bb[0], bb[3]], ys = [bb[1], bb[4]], zs = [bb[2], bb[5]];
        for (const x of xs) {
          for (const y of ys) {
            for (const z of zs) {
              const wx = mat4[0] * x + mat4[4] * y + mat4[8] * z + mat4[12];
              const wy = mat4[1] * x + mat4[5] * y + mat4[9] * z + mat4[13];
              const wz = mat4[2] * x + mat4[6] * y + mat4[10] * z + mat4[14];
              if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
              if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
              if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
            }
          }
        }
      } else {
        const wx = mat4[12], wy = mat4[13], wz = mat4[14];
        if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
      }
    }

    prims.length = 0;
    if (!localParts.length) continue;

    let elemIdx = ownerEntryMap.get(owner.group);
    if (elemIdx === undefined) {
      const guid = stableGuidFromPath(owner.group.path, seenGuids);
      const attrs = owner.attAttrs || {};
      const parentInfo = ancestors.length >= 2 ? ancestors[ancestors.length - 2] : null;
      const parentAttrs = parentInfo?.attAttrs || {};

      // Derive storey (ZONE / SITE / LEVEL) and system (PIPE / PURP / SPEC / ZONE)
      let storey = pickAttr(attrs, ['LEVEL', 'STOREY', 'FLOOR', 'ELEV', 'EL', 'ZONE', 'SITE']);
      let system = pickAttr(attrs, ['SYSTEM', 'PIPE', 'PURP', 'PURPOSE', 'PSPE', 'SPEC', 'DISCIPLINE', 'DISC']);

      for (let i = ancestors.length - 1; i >= 0; i--) {
        const a = ancestors[i];
        const t = (a.attType || '').toUpperCase();
        if (!storey && (t === 'ZONE' || t === 'SITE' || t === 'LEVEL' || t === 'FLOOR')) {
          storey = a.cleanName;
        }
        if (!system && (t === 'PIPE' || t === 'BRAN' || t === 'BRANCH' || t === 'SYSTEM' || t === 'HVAC')) {
          system = a.cleanName;
        }
        if (!system && a.attAttrs) {
          system = pickAttr(a.attAttrs, ['SYSTEM', 'PURP', 'PSPE', 'SPEC']);
        }
      }
      if (!storey && ancestors.length >= 2) storey = ancestors[0].cleanName || '';
      if (!system && ancestors.length >= 2) system = ancestors[Math.min(1, ancestors.length - 1)].cleanName || '';

      const ifcClass = inferPdmsClass(owner.attType, owner.cleanName, ancestors);
      const name = pickAttr(attrs, ['NAME']) ? cleanDisplayName(pickAttr(attrs, ['NAME'])) : (owner.cleanName || guid);
      const tag = pickAttr(attrs, ['TAG', 'TAGNO', 'CODE', 'KKS', 'ITEM', 'NAME'])
        ? cleanDisplayName(pickAttr(attrs, ['TAG', 'TAGNO', 'CODE', 'KKS', 'ITEM', 'NAME']))
        : name;
      const objectType = pickAttr(attrs, ['TYPE', 'STYP', 'SUBTYPE', 'SPEC', 'PSPE', 'FUNC', 'CATREF']) || ifcClass;
      const description = pickAttr(attrs, ['DESC', 'DESCRIPTION', 'FUNC', 'NOTE', 'PURP', 'TITLE']);

      const psets = {};
      psets['RVM.Path'] = owner.group.path;
      if (parsed.model.project) psets['RVM.Project'] = parsed.model.project;
      if (parsed.model.name) psets['RVM.Model'] = parsed.model.name;
      if (materialId != null) {
        psets['RVM.ColorId'] = String(materialId);
        const c = parsed.colors.get(materialId);
        if (c) psets['RVM.Color'] = `rgb(${c.r},${c.g},${c.b})`;
        else if (PDMS_COLORS[materialId]) psets['RVM.Color'] = PDMS_COLORS[materialId];
      }
      for (const [k, v] of Object.entries(attrs)) {
        psets[`ATT.${k}`] = String(v);
      }
      if (parentInfo && parentInfo !== owner) {
        if (parentInfo.cleanName) psets['Parent.Name'] = parentInfo.cleanName;
        for (let i = 0; i < ancestors.length - 2; i++) {
          const ancestor = ancestors[i];
          if (!ancestor.attAttrs) continue;
          for (const [key, value] of Object.entries(ancestor.attAttrs)) {
            psets['ATT' + (i + 1) + ' (' + ancestor.cleanName + ').' + key] = String(value);
          }
        }
        for (const [k, v] of Object.entries(parentAttrs)) {
          const pk = `Parent.${k}`;
          if (!(pk in psets)) psets[pk] = String(v);
          else if (psets[pk] !== String(v)) psets['Parent.ATT.' + k] = String(v);
        }
      }

      elemIdx = elements.length;
      ownerEntryMap.set(owner.group, elemIdx);
      elements.push([guid, ifcClass]);
      extraMeta[guid] = {
        ifcClass,
        name,
        hierarchy: groupPath(owner.group),
        tag,
        objectType,
        description,
        storey,
        system,
        psets
      };
    }

    for (const p of localParts) {
      parts.push({ elemIdx, gIdx: p.gIdx, matrix: p.matrix });
    }
  }

  if (!elements.length) {
    throw new Error('No displayable geometry found in the RVM file.');
  }

  // Center coordinates to origin (same contract as web-ifc COORDINATE_TO_ORIGIN + coordinationMatrix)
  let coordinationMatrix = null;
  if (coordinateToOrigin && Number.isFinite(minX) && Number.isFinite(maxX)) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    if (Math.abs(cx) > 1e-4 || Math.abs(cy) > 1e-4 || Math.abs(cz) > 1e-4) {
      for (const p of parts) {
        p.matrix[12] -= cx;
        p.matrix[13] -= cy;
        p.matrix[14] -= cz;
      }
      coordinationMatrix = [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        -cx, -cy, -cz, 1
      ];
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
      attNodes: attIndex ? attIndex.count : 0
    }
  };
}

/**
 * Extracts revision elements from RVM (+ optional ATT) for revision audit comparison.
 */
export function extractRvmRevisionElements(rvmInput, attInput = null) {
  const parsed = parseRvm(rvmInput);
  const attIndex = attInput ? parseAtt(attInput) : null;
  const values = [];
  const seenGuids = new Map();
  const visitedOwners = new Set();

  function walk(group, ancestors) {
    const attNode = resolveAttNode(group, attIndex);
    const info = { group, attNode, cleanName: group.cleanName || attNode?.cleanName || '' };
    if (group.primitives.length) {
      let owner = info;
      if (!owner.cleanName) {
        for (let i = ancestors.length - 1; i >= 0; i--) {
          if (ancestors[i].cleanName) { owner = ancestors[i]; break; }
        }
      }
      if (!visitedOwners.has(owner.group)) {
        visitedOwners.add(owner.group);
        const id = stableGuidFromPath(owner.group.path, seenGuids);
        const attrs = owner.attNode?.attrs || {};
        const name = cleanDisplayName(pickAttr(attrs, ['NAME']) || owner.cleanName || id);
        const tag = cleanDisplayName(pickAttr(attrs, ['TAG', 'TAGNO', 'CODE', 'KKS', 'NAME']) || name);
        values.push({ id, tag, name });
      }
    }
    const next = [...ancestors, info];
    for (const child of group.children) walk(child, next);
  }

  for (const root of parsed.rootGroups) walk(root, []);
  if (!values.length) {
    throw new Error('No elements with geometry found in the RVM file.');
  }
  return values;
}
