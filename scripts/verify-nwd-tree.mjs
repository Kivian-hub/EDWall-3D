import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { parseDbCacheDirectory, readGuidStore, readHierarchy } from '@tectum-3d/nwd-parser';
import { openNwdSession, scanNwdStreams } from '../core/nwd/nwd-session.mjs';

const filename = process.argv[2];
if (!filename) {
  throw new Error('Usage: node --expose-gc --max-old-space-size=7168 scripts/verify-nwd-tree.mjs model.nwd');
}

function summarize(rows) {
  const digest = createHash('sha256');
  let batch = '';
  let nodes = 0;
  let roots = 0;
  let leaves = 0;
  const path = [];
  let deepestPath = [];
  for (const row of rows) {
    const [id, parent, depth, childCount, name] = row;
    assert.equal(id, ++nodes, 'Every source occurrence must be visited once, in preorder');
    if (parent === 0) roots++;
    if (childCount === 0) leaves++;
    path.length = depth;
    path[depth - 1] = { id, name };
    if (depth > deepestPath.length) deepestPath = path.slice();
    batch += JSON.stringify(row) + '\n';
    if (batch.length >= 65536) {
      digest.update(batch);
      batch = '';
    }
  }
  digest.update(batch);
  return { nodes, roots, leaves, maxDepth: deepestPath.length, deepestPath, sha256: digest.digest('hex') };
}

function* sourceRows(bytes) {
  const [directoryStream, ...otherDirectories] = scanNwdStreams(bytes).filter(({ sectionIndex }) => sectionIndex === 1);
  assert.ok(directoryStream && !otherDirectories.length, 'Expected one DbCache directory');
  const inflate = (offset, length) => inflateSync(bytes.subarray(offset, offset + length));
  const directory = parseDbCacheDirectory(inflate(directoryStream.offset, directoryStream.compressedLength));
  const readSegment = (suffix) => {
    const entry = directory.entries.find(({ name }) => name.split('\\').at(-1) === suffix);
    return entry ? inflate(entry.offset, entry.length) : null;
  };
  const hierarchy = readSegment('LcOpNwdLogicalHierarchy');
  const guids = readSegment('LcOpGuidStore');
  assert.ok(hierarchy, 'Missing logical hierarchy in source');
  const raw = readHierarchy(hierarchy, { guids: guids ? readGuidStore(guids) : [] });
  const depths = new Uint32Array(raw.length);
  for (let id = 1; id < raw.length; id++) {
    const { parent, children, name, class: cls } = raw[id];
    const depth = depths[parent.id] + 1;
    depths[id] = depth;
    yield [id, parent.id, depth, children.length, name, cls];
  }
}

function* portalRows(session, parent = 0) {
  const childCount = session.childCount(parent);
  const pageSize = 200;
  for (let offset = 0; offset < childCount; offset += pageSize) {
    const page = session.treeChildren(parent, offset, pageSize);
    assert.equal(page.length, Math.min(pageSize, childCount - offset));
    for (const { id, depth, hasChildren, name, cls } of page) {
      const children = session.childCount(id);
      assert.equal(hasChildren, children > 0);
      yield [id, parent, depth, children, name, cls];
      if (hasChildren) yield* portalRows(session, id);
    }
  }
}

const bytes = readFileSync(filename);
const source = summarize(sourceRows(bytes));
console.log('Source:', JSON.stringify(source));
global.gc?.();
const session = openNwdSession(bytes, { onProgress: (message) => console.log(message) });
const portal = summarize(portalRows(session));
assert.equal(session.stats.nodes, portal.nodes + 1, 'The artificial model root is excluded');
console.log('Portal:', JSON.stringify(portal));
assert.deepEqual(portal, source, 'Source and portal must have the same occurrences, names, branches, and order');
