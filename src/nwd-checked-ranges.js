// NWD occurrence IDs follow preorder, so every subtree occupies one interval.
export function nwdCheckedRanges(refs) {
  const ordered = [...refs].sort((a, b) => a.id - b.id);
  const ranges = [];
  const ancestors = [];
  let next = 0;
  function append(end) {
    if (!ancestors.length || ancestors.at(-1).excluded || next > end) return;
    const previous = ranges.at(-1);
    if (previous && previous.end + 1 === next) previous.end = end;
    else ranges.push({ start: next, end });
  }
  function close() {
    const end = ancestors.at(-1).end;
    append(end);
    ancestors.pop();
    next = end + 1;
  }
  for (const ref of ordered) {
    while (ancestors.length && ancestors.at(-1).end < ref.id) close();
    append(ref.id - 1);
    next = ref.id;
    ancestors.push({ end: ref.end ?? ref.id, excluded: ref.excluded });
  }
  while (ancestors.length) close();
  return ranges;
}

export function nwdRangeAt(ranges, id) {
  let start = 0;
  let end = ranges.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (ranges[middle].end < id) start = middle + 1;
    else end = middle;
  }
  return ranges[start];
}
