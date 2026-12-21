import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { parseDbCacheDirectory, readNwdContainer } from '@tectum-3d/nwd-parser';

function serialize(write) {
  const chunks = [];
  let length = 0;
  let id = 100;
  function bytes(buffer) {
    chunks.push(buffer);
    length += buffer.length;
  }
  function align(width) {
    bytes(Buffer.alloc((width - length % width) % width));
  }
  function i32(value) {
    const buffer = Buffer.alloc(4);
    buffer.writeInt32LE(value);
    bytes(buffer);
  }
  function str(value) {
    if (value === null) return i32(-1);
    const buffer = Buffer.from(value);
    i32(buffer.length);
    bytes(buffer);
    align(4);
  }
  function ptr(type, body) {
    const pointerId = id++;
    i32(pointerId);
    i32(type);
    body();
    return pointerId;
  }
  function named(display, internal) {
    ptr(52, () => { str(display); str(internal); });
  }
  function tab(title, fields) {
    ptr(86, () => {
      str(null);
      named(title, title);
      i32(0);
      i32(fields.length);
      for (const [label, value] of fields) {
        named(label, label);
        i32(typeof value === 'number' ? 2 : 4);
        if (typeof value === 'number') i32(value);
        else str(value);
      }
    });
  }
  write({ i32, str, ptr, named, tab, implicitRoot: () => i32(id++) });
  align(8);
  return deflateSync(Buffer.concat(chunks));
}

export function nwdWithProperties({ extraLevels = 0, extraLeaves = 0, linkedBranchDepth = 0, pdmsId, extraProperties=[] } = {}) {
  const input = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const container = readNwdContainer(input);
  const directory = container.streams.find(({ sectionIndex }) => sectionIndex === 1);
  const table = Buffer.from(directory.data);
  const entries = parseDbCacheDirectory(table).entries;

  const hierarchy = serialize(({ i32, str, ptr, named, tab, implicitRoot }) => {
    i32(2); i32(1); i32(1); // Two property streams with one root each.
    implicitRoot(); i32(linkedBranchDepth ? 2 : 1);
    const plantRef = ptr(53, () => {
      str('TestPlant'); named('TestPlant', 'TestGroup');
      i32(0); i32(0); i32(1); i32(0);
      function writeChildren(level) {
        if (level < extraLevels) {
          i32(1);
          ptr(53, () => {
            const name = `Group ${level + 1}`;
            str(name); named(name, 'TestGroup');
            i32(0); i32(0); i32(0);
            writeChildren(level + 1);
          });
          return;
        }
        i32(1 + extraLeaves);
        ptr(22, () => {
          str('V-101'); named('V-101', 'TestElement');
          i32(0); i32(1); i32(2); i32(0);
          tab('Встроенные', [['Код', 'V-101']]);
        });
        for (let i = 0; i < extraLeaves; i++) {
          ptr(22, () => {
            const name = i < 2 ? 'Repeated name' : `Element ${i + 1}`;
            str(name); named(name, 'TestElement');
            i32(0); i32(0); i32(0);
          });
        }
      }
      writeChildren(0);
    });
    function writeLinkedBranch(depth) {
      ptr(53, () => {
        const name = `Linked group ${depth}`;
        str(name); named(name, 'TestGroup');
        i32(0); i32(0); i32(0); i32(1);
        if (depth === linkedBranchDepth) {
          i32(1); i32(plantRef);
        } else writeLinkedBranch(depth + 1);
      });
    }
    if (linkedBranchDepth) writeLinkedBranch(1);
    i32(1);
  });
  const groupProps = serialize(({ tab }) => tab('PDMS', [['Тип', 'ZONE']]));
  const leafProps = serialize(({ tab }) => tab('PDMS', [['Тип', 'EQUI'], ['Масса, кг', 0], ['Материал', 'Сталь'],
    ...extraProperties,...(pdmsId ? [['ID',pdmsId]] : [])]));
  const toc = serialize(({ i32 }) => { i32(2); i32(groupProps.length); i32(leafProps.length); });
  const propertySegment = Buffer.concat([Buffer.alloc(4), groupProps, leafProps, toc]);

  const first = entries[0].offset;
  const output = [input.subarray(0, first)];
  let pos = 8;
  let offset = first;
  for (const entry of entries) {
    const { name, length } = entry;
    const properties = name.endsWith('LcOaPartitionProps');
    const bytes = properties ? propertySegment : name.endsWith('LcOpNwdLogicalHierarchy') ? hierarchy :
      input.subarray(entry.offset, entry.offset + length);
    const nameLength = table.readInt32LE(pos);
    pos = (pos + 8 + ((nameLength + 3) & ~3) + 7) & ~7;
    table.writeBigInt64LE(BigInt(offset), pos);
    table.writeBigInt64LE(BigInt(bytes.length), pos + 8);
    if (properties) table.writeInt32LE(toc.length, pos + 20);
    pos += 24;
    offset += bytes.length;
    output.push(bytes);
  }
  const last = entries.at(-1);
  output.push(input.subarray(last.offset + last.length, directory.fileOffset), deflateSync(table),
    input.subarray(directory.fileOffset + directory.compressedLength));
  return Buffer.concat(output);
}
