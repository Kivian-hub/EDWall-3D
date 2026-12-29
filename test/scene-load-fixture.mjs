// Geometric grids with distinct placements for every synthetic element.
// NWD uses the local training DbCache stream, not a vendor export.
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { locateModelSegments, parseDbCacheDirectory, readNwdContainer } from '@edwall-3d/nwd-parser';
import { twoPumps } from './scene-register.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

export const sceneSizes = [100, 1000, 10000];

export function gridPosition(index, count, revision = 0) {
  const side = Math.ceil(Math.sqrt(count));
  return [4 * (index % side) + (index === count - 1 ? revision : 0), 4 * Math.floor(index / side)];
}

export function ifcGrid(count, revision = 0) {
  const rows = [twoPumps.buffer.toString().split('#14=')[0]];
  const ids = [];
  for (let i = 0; i < count; i++) {
    const id = 14 + i * 4;
    const [x, y] = gridPosition(i, count, revision);
    const tag = 'P-' + String(i + 1).padStart(6, '0');
    const guid = '2' + String(i + 1).padStart(21, '0');
    rows.push(`#${id}=IFCCARTESIANPOINT((${x}.,${y}.,0.));`,
      `#${id+1}=IFCAXIS2PLACEMENT3D(#${id},$,$);`,
      `#${id+2}=IFCLOCALPLACEMENT($,#${id+1});`,
      `#${id+3}=IFCBUILDINGELEMENTPROXY('${guid}',$,'${tag}',$,'PUMP',#${id+2},#13,'${tag}',.NOTDEFINED.);`);
    ids.push('#' + (id + 3));
  }
  rows.push(`#${14 + count * 4}=IFCRELCONTAINEDINSPATIALSTRUCTURE('396OEGix53Q9zquka_s_lG',$,$,$,(${ids.join(',')}),#7);`,
    'ENDSEC;', 'END-ISO-10303-21;');
  return Buffer.from(rows.join('\n'));
}

export function nwdGrid(count, revision = 0) {
  const bytes = nwdWithProperties({ extraLeaves: count - 1 });
  const source = readNwdContainer(bytes);
  const fragment = locateModelSegments(source).fragments;
  const template = Buffer.from(fragment.data);
  // One fragment contains five typed pointers and a translation in feet.
  assert.equal(template.length, 224);
  assert.equal(template.readInt32LE(44), 14);
  const stream = Buffer.alloc(8 + 216 * count);
  stream.writeInt32LE(count);
  for (let i = 0; i < count; i++) {
    const at = i * 216;
    template.copy(stream, at + 4, 4, 220);
    for (const offset of [4, 40, 72, 84, 148]) {
      stream.writeInt32LE(template.readInt32LE(offset) + i * 5, at + offset);
    }
    stream.writeInt32LE(i + 2, at + 36);
    const [x, y] = gridPosition(i, count, revision);
    stream.writeDoubleLE(x / 0.3048, at + 48);
    stream.writeDoubleLE(y / 0.3048, at + 56);
  }
  const compressed = deflateSync(stream);
  const directory = source.streams.find(s => s.sectionIndex === 1);
  const table = Buffer.from(directory.data);
  const delta = compressed.length - fragment.compressedLength;
  let pos = 8;
  for (const { offset, length } of parseDbCacheDirectory(table).entries) {
    const nameLength = table.readInt32LE(pos);
    pos = (pos + 8 + ((nameLength + 3) & ~3) + 7) & ~7;
    if (offset === fragment.fileOffset) table.writeBigInt64LE(BigInt(length + delta), pos + 8);
    if (offset > fragment.fileOffset) table.writeBigInt64LE(BigInt(offset + delta), pos);
    pos += 24;
  }
  return Buffer.concat([bytes.subarray(0, fragment.fileOffset), compressed,
    bytes.subarray(fragment.fileOffset + fragment.compressedLength, directory.fileOffset), deflateSync(table),
    bytes.subarray(directory.fileOffset + directory.compressedLength)]);
}
