/**
 * Isomorphic Autodesk Navisworks (NWD / NWF / NWC) format helpers.
 * Zero external dependencies — works in Node.js and browser Web Workers.
 *
 * All three formats share the same binary container: an ASCII section header
 * "#LcUStream-V1.1 ..." followed by zlib streams. Geometry parsing is done by
 * the NwcIO converter (see nwcio-convert.mjs); this module only detects files.
 */

export const NAVISWORKS_EXT_RE = /\.(nwd|nwf|nwc)$/i;
export const NAVISWORKS_MESH_CACHE_VERSION = 7;

const LC_MAGIC = '#LcUStream';

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

export function isNavisworksBytes(input) {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < LC_MAGIC.length) return false;
  for (let i = 0; i < LC_MAGIC.length; i++) {
    if (bytes[i] !== LC_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

export function navisworksFormatFromName(filename) {
  const match = String(filename || '').match(NAVISWORKS_EXT_RE);
  return match ? match[1].toLowerCase() : '';
}

export const NAVISWORKS_CONVERSION_HINT =
  'Встроенный парсер не смог прочитать эту модель Navisworks (например, NWF со ссылками или неподдерживаемая версия формата). ' +
  'Конвертируйте файл в IFC конвертером NwcIO: в серверном режиме положите конвертер в папку runtime\\nwcio (или задайте NWCIO_PATH); ' +
  'в portable-режиме перетащите файл на «Конвертер NWD\\Конвертировать.cmd» из папки релиза ' +
  'и добавьте полученный .ifc в проект.';
