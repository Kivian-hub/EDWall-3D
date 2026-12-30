import { CanvasTexture, DoubleSide, LineBasicMaterial, MeshLambertMaterial, PointsMaterial } from 'three';

// Cache ownership is per viewer. Label textures belong to their point materials.
export function createMaterialCache(palette) {
  const materials = new Map();
  const paintMaterials = new Map();
  const translucentMaterials = new Map();

  function materialFor(ifcClass, layerOpacity = 1, rgba) {
    const baseColor = rgba === undefined ? (palette[ifcClass] ?? '#8aa7b5') : rgba >>> 8;
    const alpha = Math.round(layerOpacity * (rgba === undefined ? 255 : rgba & 255));
    if (alpha === 255) {
      if (!materials.has(baseColor)) {
        materials.set(baseColor, new MeshLambertMaterial({
          color: baseColor,
          side: DoubleSide
        }));
      }
      return materials.get(baseColor);
    }
    const opKey = `${baseColor}@${alpha}`;
    if (!translucentMaterials.has(opKey)) {
      translucentMaterials.set(opKey, new MeshLambertMaterial({
        color: baseColor,
        opacity: alpha / 255,
        transparent: true,
        depthWrite: false,
        side: DoubleSide
      }));
    }
    return translucentMaterials.get(opKey);
  }

  // Keep colour, selection and opacity consistent across solids, lines and markers.
  const primitiveMaterials = new Map();
  function displayMaterial(part, source) {
    if (part.isMesh) return source;
    const label = part.userData.label;
    const key = JSON.stringify([part.type, source.id, label]);
    if (primitiveMaterials.has(key)) return primitiveMaterials.get(key);
    const options = { color: source.color, opacity: source.opacity, transparent: source.transparent,
      depthWrite: source.depthWrite, depthTest: source.depthTest };
    let material;
    if (part.isLine) material = new LineBasicMaterial(options);
    else {
      let size = 4;
      if (label) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.font = 'bold 32px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, 128, 138, 250);
        options.map = new CanvasTexture(canvas);
        options.alphaTest = 0.2;
        size = Math.min(200, Math.max(96, label.length * 9));
      }
      material = new PointsMaterial({ ...options, size, sizeAttenuation: false });
    }
    primitiveMaterials.set(key, material);
    return material;
  }

  function paintedMaterial(color) {
    if (!paintMaterials.has(color)) {
      paintMaterials.set(color, new MeshLambertMaterial({ color, side: DoubleSide }));
    }
    return paintMaterials.get(color);
  }

  function disposeMaterials() {
    for (const cache of [primitiveMaterials, materials, paintMaterials, translucentMaterials]) {
      for (const material of cache.values()) {
        material.map?.dispose();
        material.dispose();
      }
      cache.clear();
    }
  }

  return { materialFor, displayMaterial, paintedMaterial, disposeMaterials };
}
