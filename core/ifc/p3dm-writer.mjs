// P3DM v1: the header depends on final counts. The caller reserves the
// first 24 bytes on disk or prepends the returned header to immutable Blobs.
// The sink consumes each block synchronously before this buffer is reused.
export function p3dmWriter(write) {
  const page = new Uint8Array(1024 * 1024);
  let used = 0, count = 0;
  function flush() {
    if (used) write(page.subarray(0, used));
    used = 0;
  }
  function append(array) {
    const input = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let pos = 0; pos < input.length;) {
      const n = Math.min(input.length - pos, page.length - used);
      page.set(input.subarray(pos, pos + n), used);
      used += n;
      pos += n;
      if (used === page.length) flush();
    }
  }
  const head = new Uint32Array(3);
  const padding = new Uint8Array(2);
  function emitGeometry({verts, inds, indexBytes, mode, triangles}) {
    head[0] = verts.length;
    head[1] = inds.length;
    head[2] = indexBytes + 256 * (mode === 'lines' ? 1 : mode === 'points' ? 2 : mode === 'text' ? 3 : 0);
    append(head);
    append(verts);
    append(inds);
    if (inds.byteLength % 4) append(padding);
    count++;
    return { triangles, mode };
  }
  function finish({geometries, elements, parts, totalTriangles, extraMeta, coordinationMatrix}) {
    if (!count) for (const g of geometries) emitGeometry(g);
    if (count !== geometries.length) throw new Error('Не все блоки геометрии сохранены.');
    const ids = new Uint32Array(2);
    for (const p of parts) {
      ids[0] = p.elemIdx;
      ids[1] = p.gIdx;
      append(ids);
      append(p.matrix);
    }
    const stats = {elements: elements.length, geometries: count, parts: parts.length, triangles: totalTriangles};
    const tail = {
      ...(parts[0]?.rgba !== undefined ? { partRgba: parts.map(p => p.rgba) } : {}),
      ...(coordinationMatrix ? { coordinationMatrix } : {}), stats
    };
    // Keep the JSON compatible with existing readers. Whitespace before
    // each group of properties lets the streaming reader parse it separately.
    const encoder = new TextEncoder();
    let metaSize = 0;
    function json(text) {
      const bytes = encoder.encode(text);
      metaSize += bytes.length;
      if (metaSize > 0xffffffff) throw new Error('Метаданные превышают размер поля P3DM.');
      append(bytes);
    }
    json('{"elements":' + JSON.stringify(elements) + ',"meta":{\n');
    let rows = '';
    for (const key of Object.keys(extraMeta || {})) {
      if (rows.length > 128 * 1024) {
        json(rows + ',\n');
        rows = '';
      }
      rows += (rows ? ',' : '') + JSON.stringify(key) + ':' + JSON.stringify(extraMeta[key]);
    }
    json(rows + '\n},' + JSON.stringify(tail).slice(1));
    flush();
    return {header:new Uint32Array([0x4d443350, 1, count, elements.length, parts.length, metaSize]), stats};
  }
  return { emitGeometry, finish };
}

export function blobWriter() {
  const pages = [];
  const writer = p3dmWriter(page => pages.push(new Blob([page])));
  return {
    emitGeometry: writer.emitGeometry,
    finish(model) {
      const {header, stats} = writer.finish(model);
      return { p3dm: new Blob([header, ...pages]), stats };
    }
  };
}
