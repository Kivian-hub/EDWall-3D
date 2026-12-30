import { BufferGeometry, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from 'three';

// One scene owns the markers, line buffers and pending point of its ruler.
export function createMeasurements(scene, element, draw, projectPoint) {
  const measureGroup = new Group();
  measureGroup.renderOrder = 10;
  scene.add(measureGroup);

  const measureDotGeo = new SphereGeometry(0.045, 14, 14);
  const measureDotMat = new MeshBasicMaterial({ color: '#38e8c6', depthTest: false });
  const measureLineMat = new LineBasicMaterial({ color: '#5df5d8', depthTest: false });

  let measureMode = false;
  let measurePending = null;
  let measureCallback = null;
  let measurements = [];

  function clearMeasurements() {
    for (const child of [...measureGroup.children]) {
      if (child.isLine && child.geometry) child.geometry.dispose();
      measureGroup.remove(child);
    }
    measurePending = null;
    measurements = [];
    measureCallback?.(null);
    draw();
  }

  function addMeasurePoint(point) {
    const dot = new Mesh(measureDotGeo, measureDotMat);
    dot.position.copy(point);
    measureGroup.add(dot);
    if (!measurePending) {
      measurePending = { point: point.clone(), dot };
      measureCallback?.({ pending: true, a: point.toArray(), count: measurements.length });
      draw();
      return;
    }
    const a = measurePending.point;
    const b = point.clone();
    const lineGeo = new BufferGeometry().setFromPoints([a, b]);
    const line = new Line(lineGeo, measureLineMat);
    measureGroup.add(line);
    const distance = a.distanceTo(b);
    const entry = {
      a: a.toArray(),
      b: b.toArray(),
      mid: a.clone().add(b).multiplyScalar(0.5),
      distance,
      dx: Math.abs(b.x - a.x),
      dy: Math.abs(b.y - a.y),
      dz: Math.abs(b.z - a.z)
    };
    measurements.push(entry);
    measurePending = null;
    measureCallback?.({ ...entry, count: measurements.length, measurements });
    draw();
  }

  const api = {
    measurementState() {
      if (!measurePending && !measurements.length) return null;
      const revision = this.issueScene()?.revision;
      if (!revision) return null;
      const points = measurements.flatMap(({a,b}) => [[...a],[...b]]);
      if (measurePending) points.push(measurePending.point.toArray());
      return {revision,points};
    },
    restoreMeasurements(record) {
      if (record && (record.revision !== this.issueScene()?.revision || !Array.isArray(record.points)
          || record.points.length > 400 || !record.points.every(v => Array.isArray(v) && v.length===3
              && v.every(n => Number.isFinite(n) && Math.abs(n)<=1e9)))) return false;
      clearMeasurements();
      for (const coords of record?.points ?? []) addMeasurePoint(new Vector3().fromArray(coords));
      return true;
    },
    getMeasurements: () => measurements.map((m) => ({ ...m, screen: projectPoint(m.mid) })),
    setMeasureMode(enabled, callback) {
      measureMode = Boolean(enabled);
      if (callback !== undefined) measureCallback = callback;
      if (!measureMode && measurePending) {
        measureGroup.remove(measurePending.dot);
        measurePending = null;
        draw();
      }
      element.style.cursor = measureMode ? 'crosshair' : 'grab';
    },
    clearMeasurements,
  };

  return {
    api,
    add: addMeasurePoint,
    get enabled() { return measureMode; },
    dispose() {
      measureDotGeo.dispose();
      measureDotMat.dispose();
      measureLineMat.dispose();
    }
  };
}
