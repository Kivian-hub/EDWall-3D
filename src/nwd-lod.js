// Optional coarse NWD display geometry. The simplifier only receives vertex
// positions; normals are kept from the original vertex records. This is a visual
// LOD and does not change the source model, measurements or load budgets.
import { MeshoptSimplifier } from 'meshoptimizer';

let readyPromise = null;
export function prepareNwdLod() {
  if (!MeshoptSimplifier.supported) return Promise.reject(new Error('Mesh simplification is not supported here.'));
  readyPromise ??= Promise.resolve(MeshoptSimplifier.ready).then(() => true);
  return readyPromise;
}

export function simplifyNwdGeometry(geometry, ratio) {
  const r = Number(ratio);
  if (!(r > 0 && r < 1) || geometry.mode) return geometry;
  const { verts, inds } = geometry;
  if (!(inds instanceof Uint32Array) || inds.length < 300 || inds.length % 3 !== 0) return geometry;
  const positions = new Float32Array((verts.length / 6) * 3);
  for (let i = 0, p = 0; p < positions.length; i += 6, p += 3) {
    positions[p] = verts[i]; positions[p + 1] = verts[i + 1]; positions[p + 2] = verts[i + 2];
  }
  const target = Math.max(3, Math.floor(inds.length * r / 3) * 3);
  try {
    const [simplified] = r <= 0.25
      ? MeshoptSimplifier.simplifySloppy(inds, positions, 3, null, target, 0.8)
      : MeshoptSimplifier.simplify(inds, positions, 3, target, 0.1);
    if (!simplified?.length || simplified.length >= inds.length) return geometry;
    return { ...geometry, inds: simplified };
  } catch {
    return geometry;
  }
}
