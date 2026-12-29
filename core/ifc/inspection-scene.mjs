import { Matrix4, Vector3 } from 'three';

// Inspect the same triangle meshes and placements used by the viewer. An exact
// tag is necessary, but the caller still needs a reviewed element identifier.
export function inspectionScene(model, revision) {
  if (typeof revision !== 'string' || !revision.trim()) throw Error('Missing model revision');
  const records = model.elements.map(([elementId]) => {
    const meta = model.extraMeta[elementId];
    if (!meta.tag || meta.psets?.['IFC.GlobalId']) throw Error('Missing tag or ambiguous element identifier');
    return { elementId, sourceCode: meta.tag, triangles: 0,
      min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  });
  const point = new Vector3();
  for (const part of model.parts) {
    const mesh = model.geometries[part.gIdx];
    if (!mesh.triangles || mesh.mode) continue;
    const matrix = new Matrix4().fromArray(part.matrix);
    if (!matrix.elements.every(Number.isFinite) || !matrix.determinant()) throw Error('Invalid model placement');
    const entry = records[part.elemIdx];
    entry.triangles += mesh.triangles;
    for (const i of mesh.inds) {
      point.fromArray(mesh.verts, 6 * i).applyMatrix4(matrix);
      for (let axis = 0; axis < 3; axis++) {
        const value = point.getComponent(axis);
        entry.min[axis] = Math.min(entry.min[axis], value);
        entry.max[axis] = Math.max(entry.max[axis], value);
      }
    }
  }
  if (!records.length || new Set(records.map(row => row.elementId)).size !== records.length ||
      records.some(row => !row.triangles || row.min.some((n, i) => !Number.isFinite(n) ||
        !Number.isFinite(row.max[i]) || n >= row.max[i]))) {
    throw Error('Expected one or more solid objects with unique identifiers');
  }
  return { schema: 'edwall.inspection.scene.v1', synthetic: true, modelRevision: revision, unit: 'm',
    frame: 'viewer', elements: records.sort((a,b) => a.elementId < b.elementId ? -1 : 1) };
}
