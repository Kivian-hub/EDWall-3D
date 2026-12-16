// Dimensions are world-axis extents in metres, before clipping to the report cube.
export function fitsReportCube(width, height, depth, side) {
  const limit = 2 * side;
  return width <= limit && height <= limit && depth <= limit;
}
