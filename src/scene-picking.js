import { Box3, Frustum, Matrix4, Raycaster, Sphere, Vector2, Vector3 } from 'three';
import { withOriginals } from './geometry-stream.js';

const reachesPlane = (plane, box, farthest) => {
  const n = plane.normal;
  const {min,max} = box;
  return plane.constant + n.x*((n.x >= 0) === farthest ? max.x : min.x) +
    n.y*((n.y >= 0) === farthest ? max.y : min.y) + n.z*((n.z >= 0) === farthest ? max.z : min.z) >= 0;
};

// The section sliders use whole percentages of the complete model extent.
// Round outwards so even a small selection fits between two distinct planes.
export function enclosingSection(selection, model) {
  const result = {};
  for (const axis of ['x', 'y', 'z']) {
    const min = model.min[axis], span = model.max[axis] - min;
    const percent = value => Math.max(0, Math.min(100, 100 * (value - min) / span));
    const key = 'min' + axis.toUpperCase();
    result[key] = span > 0 ? Math.min(99, Math.floor(percent(selection.min[axis]))) : 0;
    result[axis] = span > 0 ? Math.max(result[key] + 1, Math.ceil(percent(selection.max[axis]))) : 100;
  }
  return result;
}

// Section planes are axis aligned. Only reject a whole instance when the
// complete bounds are outside. A cut through a part can still be inspected.
export function outsideSection(entries, planes) {
  return Boolean(planes.length && entries?.length &&
    entries.every(entry => planes.some(plane => !reachesPlane(plane, entry.bounds, true))));
}

// A page fetch may outlive a scene. Read the revision again after resolving geometry.
export function createScenePicker({ renderer, controls, loadedModels, dimmedMaterial, getRevision, isDisposed, getRegion }) {
  const mouse = new Vector2();
  const pickHitPoint = new Vector3();
  const pickPartSphere = new Sphere();
  const pickBounds = new Box3();
  async function pickHit(event, camera) {
    const ray = new Raycaster();
    const revision = getRevision();
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    mouse.set((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(mouse, camera);
    const tolerance = 4 * (camera.isOrthographicCamera
      ? (camera.top - camera.bottom) / camera.zoom
      : 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360)) / rect.height;
    ray.params.Line.threshold = ray.params.Points.threshold = tolerance;
    const candidates = [];
    for (const layer of loadedModels.values()) {
      if (!layer.visible || !ray.ray.intersectsBox(pickBounds.copy(layer.bounds).expandByScalar(tolerance))) continue;
      for (const entry of layer.entries) {
        if (!entry.visible) continue;
        const bounds = entry.hasAnnotations ? pickBounds.copy(entry.bounds).expandByScalar(tolerance) : entry.bounds;
        if (bounds.containsPoint(ray.ray.origin)) {
          candidates.push({ entry, distSq: 0 });
        } else if (ray.ray.intersectBox(bounds, pickHitPoint)) {
          candidates.push({ entry, distSq: ray.ray.origin.distanceToSquared(pickHitPoint) });
        }
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.distSq - b.distSq);
    const planes = renderer.clippingPlanes;
    let bestHit = null;
    let bestDistSq = Infinity;
    for (const { entry, distSq } of candidates) {
      if (distSq > bestDistSq) break;
      const parts = entry.parts.length === 1 ? entry.parts : entry.parts.filter((part) => {
        if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
        pickPartSphere.copy(part.geometry.boundingSphere).applyMatrix4(part.matrixWorld);
        if (!part.isMesh) pickPartSphere.radius += tolerance;
        return ray.ray.intersectsSphere(pickPartSphere);
      });
      if (!parts.length) continue;
      const result = withOriginals(parts,()=>ray.intersectObjects(parts,false));
      const hits = Array.isArray(result) ? result : await result;
      if (isDisposed() || revision !== getRevision()) return;
      const reportRegion = getRegion();
      for (const hit of hits) {
        if (hit.distance * hit.distance >= bestDistSq) break;
        if (reportRegion && hit.object.material === dimmedMaterial && !reportRegion.containsPoint(hit.point)) continue;
        if (!planes.length || planes.every((plane) => plane.distanceToPoint(hit.point) >= 0)) {
          bestHit = hit;
          bestDistSq = hit.distance * hit.distance;
          break;
        }
      }
    }
    return bestHit;
  }

  function objectsInRectangle(rect, bounds, camera) {
    const width = rect.right - rect.left, height = rect.bottom - rect.top;
    const screen = new Matrix4().set(
      bounds.width/width, 0, 0, (bounds.width-rect.left-rect.right)/width,
      0, bounds.height/height, 0, (rect.top+rect.bottom-bounds.height)/height,
      0, 0, 1, 0,
      0, 0, 0, 1);
    camera.updateMatrixWorld();
    screen.multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    const frustum = new Frustum().setFromProjectionMatrix(screen);
    const ids = new Set();
    for (const layer of loadedModels.values()) {
      if (!layer.visible || !frustum.intersectsBox(layer.bounds)) continue;
      for (const entry of layer.entries) {
        if (entry.visible && frustum.planes.every(plane=>reachesPlane(plane,entry.bounds,rect.crossing)) &&
          renderer.clippingPlanes.every(plane=>reachesPlane(plane,entry.bounds,true))) ids.add(entry.guid);
      }
    }
    return [...ids];
  }

  return { pickHit, objectsInRectangle };
}
