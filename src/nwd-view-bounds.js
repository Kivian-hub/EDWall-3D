import { Box3, Vector3 } from 'three';

export function nwdOverviewBounds(boxes) {
  const bounds = new Box3();
  for (const box of boxes) bounds.union(box);
  // Only a small, spatially detached group can be left outside the default frame.
  const fringe = Math.floor(boxes.length / 100);
  if (!fringe) return bounds;

  const axes = ['x', 'y', 'z'];
  const centers = axes.map((axis) => Float64Array.from(boxes, (box) => (box.min[axis] + box.max[axis]) / 2).sort());
  const last = boxes.length - 1;
  const gapLimit = 2 * Math.max(10, ...centers.map((values) => values[last - fringe] - values[fringe]));
  const frame = new Box3(new Vector3(-Infinity, -Infinity, -Infinity), new Vector3(Infinity, Infinity, Infinity));
  for (const [index, axis] of axes.entries()) {
    const values = centers[index];
    let lowGap = gapLimit;
    let highGap = gapLimit;
    for (let i = 0; i < fringe; i++) {
      const low = values[i + 1] - values[i];
      if (low > lowGap) {
        lowGap = low;
        frame.min[axis] = values[i] + low / 2;
      }
      const high = values[last - i] - values[last - i - 1];
      if (high > highGap) {
        highGap = high;
        frame.max[axis] = values[last - i] - high / 2;
      }
    }
  }
  if (frame.containsBox(bounds)) return bounds;

  const main = new Box3();
  let outside = 0;
  for (const box of boxes) {
    if (frame.intersectsBox(box)) main.union(box);
    else if (++outside > fringe) return bounds;
  }
  return main;
}
