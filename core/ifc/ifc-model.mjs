import { placementReader } from './placement-reader.mjs';
import { adaptIfcPlacements } from './ifc-placements.mjs';
import { syntheticIfcGuid } from '@edwall-3d/nwd-parser';
import {
  GEOM_LINE_STRIP, GEOM_POINTS, IFCPRODUCT, IFCPOLYLINE, IFCRELASSOCIATESCLASSIFICATION, IFCRELCONTAINEDINSPATIALSTRUCTURE, IFCRELASSIGNSTOGROUP, IFCRELDEFINESBYPROPERTIES,
  IFCRELDEFINESBYTYPE, IFCRELAGGREGATES, IFCRELNESTS, IFCRELASSOCIATESMATERIAL,
  IFCPOLYLOOP, IFCRECTANGLEPROFILEDEF, IFCRECTANGLEHOLLOWPROFILEDEF, IFCAXIS2PLACEMENT2D, IFCCARTESIANPOINT, IFCLENGTHMEASURE,
  IFCMATERIALPROFILESET, IFCMATERIALPROFILEWITHOFFSETS, IFCMATERIALPROFILE
} from 'web-ifc';

export function ifcGeometrySettings(header, circleSegments, coordinateToOrigin) {
  // Large civil profiles need finer subdivision than building services.
  const civil = /FILE_SCHEMA\s*\(\s*\(\s*'IFC4X3/i.test(new TextDecoder().decode(header));
  return { TAPE_SIZE: 8 * 1024 * 1024, EXPORT_POLYLINES: true, COORDINATE_TO_ORIGIN: coordinateToOrigin,
    CIRCLE_SEGMENTS: civil ? Math.max(circleSegments, 96) : circleSegments };
}

function propValue(raw) {
  const value = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
  const text = String(value ?? '');
  return text.trim() ? text : '';
}

// A repeated GlobalId must never bind an existing link to an arbitrary
// occurrence. Give every member a separate local key, including the first.
export function duplicateIfcKeys(api, modelId) {
  const ids = api.GetLineIDsWithType(modelId, IFCPRODUCT, true);
  const first = new Map(), duplicate = new Map();
  for (let i = 0; i < ids.size(); i++) {
    const id = ids.get(i);
    const guid = api.GetRawLineData(modelId, id).arguments[0]?.value;
    if (!guid) continue;
    if (!first.has(guid)) first.set(guid, id);
    else {
      duplicate.set(first.get(guid), guid);
      duplicate.set(id, guid);
    }
  }
  const used = new Set(first.keys());
  for (const [id, guid] of duplicate) {
    let salt = 0, key;
    do { key = syntheticIfcGuid('IFC:' + guid + ':' + salt++, id); } while (used.has(key));
    duplicate.set(id, key);
    used.add(key);
  }
  return duplicate;
}

export function extractRelations(api, modelId) {
  const storeyByExpress = new Map();
  const containerByExpress = new Map();
  const systemByExpress = new Map();
  const psetsByExpress = new Map(); // expressID -> { "Pset.Prop": value }

  // 1. Spatial containment (IfcBuildingStorey / IfcSpace -> elements)
  try {
    const relIds = api.GetLineIDsWithType(modelId, IFCRELCONTAINEDINSPATIALSTRUCTURE, false);
    for (let i = 0; i < relIds.size(); i++) {
      const rel = api.GetLine(modelId, relIds.get(i));
      const containerId = rel?.RelatingStructure?.value;
      if (!containerId) continue;
      let containerName = '';
      try {
        const container = api.GetLine(modelId, containerId);
        containerName = propValue(container?.Name) || propValue(container?.LongName);
      } catch {}
      if (!Array.isArray(rel.RelatedElements)) continue;
      for (const ref of rel.RelatedElements) {
        if (!ref?.value) continue;
        containerByExpress.set(ref.value, containerId);
        if (containerName) storeyByExpress.set(ref.value, containerName);
      }
    }
  } catch {}

  // 2. Systems / Groups (IfcSystem / IfcDistributionSystem)
  try {
    const relIds = api.GetLineIDsWithType(modelId, IFCRELASSIGNSTOGROUP, false);
    for (let i = 0; i < relIds.size(); i++) {
      const rel = api.GetLine(modelId, relIds.get(i));
      const grpId = rel?.RelatingGroup?.value;
      if (!grpId) continue;
      let grpName = '';
      try {
        const grp = api.GetLine(modelId, grpId);
        grpName = propValue(grp?.Name) || propValue(grp?.ObjectType);
      } catch {}
      if (!grpName || !Array.isArray(rel.RelatedObjects)) continue;
      for (const ref of rel.RelatedObjects) {
        if (ref?.value) {
          const names = systemByExpress.get(ref.value) || [];
          if (!names.includes(grpName)) names.push(grpName);
          systemByExpress.set(ref.value, names);
        }
      }
    }
  } catch {}

  const parentByExpress = new Map();
  for (const type of [IFCRELAGGREGATES, IFCRELNESTS]) {
    const ids = api.GetLineIDsWithType(modelId, type, false);
    for (let i = 0; i < ids.size(); i++) {
      const rel = api.GetLine(modelId, ids.get(i));
      const parent = rel?.RelatingObject?.value;
      if (!parent) continue;
      for (const child of rel.RelatedObjects || []) {
        if (child?.value) parentByExpress.set(child.value, parent);
      }
    }
  }

  const read = id => api.GetLine(modelId, id);
  function each(type, callback) {
    const ids = api.GetLineIDsWithType(modelId, type, false);
    for (let i = 0; i < ids.size(); i++) callback(read(ids.get(i)));
  }
  function append(id, key, value) {
    if (!id || !value) return;
    let bag = psetsByExpress.get(id);
    if (!bag) psetsByExpress.set(id, bag = Object.create(null));
    let field = key;
    for (let n = 2; Object.hasOwn(bag, field); n++) field = key + ' [' + n + ']';
    bag[field] = value;
  }
  const definitions = new Map();
  function properties(ref) {
    if (!ref?.value) return [];
    if (definitions.has(ref.value)) return definitions.get(ref.value);
    const set = read(ref.value);
    const entries = [];
    for (const item of set?.HasProperties || set?.Quantities || []) {
      const p = read(item.value);
      const name = p?.Name?.value;
      if (!name) continue;
      const key = (propValue(set.Name) || 'Pset') + '.' + name;
      const list = p.EnumerationValues || p.ListValues || p.DefiningValues;
      const quantity = Object.keys(p).find(k => /^(Length|Area|Volume|Count|Weight|Time|Number)Value$/.test(k));
      const value = Array.isArray(list) ? list.map(propValue).filter(Boolean).join(', ')
        : propValue(p.NominalValue ?? p.SetPointValue ?? p[quantity]);
      if (value) entries.push([key, value]);
      for (const field of ['LowerBoundValue','UpperBoundValue','DefinedValues']) {
        const raw = p[field];
        const text = Array.isArray(raw) ? raw.map(propValue).join(', ') : propValue(raw);
        if (text) entries.push([key + '.' + field, text]);
      }
    }
    definitions.set(ref.value, entries);
    return entries;
  }
  each(IFCRELDEFINESBYPROPERTIES, rel => {
    const defs = rel?.RelatingPropertyDefinition;
    for (const def of Array.isArray(defs) ? defs : [defs]) {
      const pairs = properties(def);
      for (const target of rel?.RelatedObjects || []) {
        for (const [key, value] of pairs) append(target.value, key, value);
      }
    }
  });
  const materials = new Map();
  function materialNames(ref, seen = new Set()) {
    if (!ref?.value || seen.has(ref.value)) return [];
    seen.add(ref.value);
    const m = read(ref.value);
    const children = m?.Materials || m?.MaterialLayers || m?.MaterialProfiles || m?.MaterialConstituents ||
      [m?.Material || m?.ForLayerSet || m?.ForProfileSet].filter(Boolean);
    return children.length ? children.flatMap(child => materialNames(child, seen)) : [propValue(m?.Name)].filter(Boolean);
  }
  each(IFCRELASSOCIATESMATERIAL, rel => {
    const names = materialNames(rel?.RelatingMaterial);
    for (const target of rel?.RelatedObjects || []) {
      if (!materials.has(target.value)) materials.set(target.value, []);
      materials.get(target.value).push(...names);
      for (const name of names) append(target.value, 'IFC.Material', name);
    }
  });
  each(IFCRELASSOCIATESCLASSIFICATION, rel => {
    const ref = rel?.RelatingClassification?.value;
    if (!ref) return;
    const item = read(ref);
    for (const target of rel.RelatedObjects || []) {
      for (const key of ['Name', 'Identification', 'ItemReference', 'Location', 'Description']) {
        append(target.value, 'IFC.Classification.' + key, propValue(item?.[key]));
      }
    }
  });
  each(IFCRELDEFINESBYTYPE, rel => {
    const type = rel?.RelatingType?.value && read(rel.RelatingType.value);
    if (!type) return;
    const pairs = (type.HasPropertySets || []).flatMap(properties);
    for (const target of rel.RelatedObjects || []) {
      for (const field of ['Name','Tag','GlobalId','Description','PredefinedType','ElementType']) {
        append(target.value, 'Тип.' + field, propValue(type[field]));
      }
      for (const [key, value] of pairs) append(target.value, 'Тип.' + key, value);
      for (const name of materials.get(type.expressID) || []) append(target.value, 'Тип.IFC.Material', name);
    }
  });
  return { storeyByExpress, systemByExpress, psetsByExpress, parentByExpress, containerByExpress };
}

function ifcHierarchy(api, modelId, parentByExpress, containerByExpress) {
  const labels = new Map();
  return (sourceId, name, kind) => {
    const path = [[sourceId, name, kind]];
    const seen = new Set([sourceId]);
    let id = sourceId;
    while (id && path.length < 256) {
      id = parentByExpress.get(id) ?? containerByExpress.get(id);
      if (!id || seen.has(id)) break;
      seen.add(id);
      if (!labels.has(id)) {
        let label = '', type = '';
        try {
          const line = api.GetLine(modelId, id);
          type = api.GetNameFromTypeCode(line.type) || '';
          label = propValue(line.Name) || propValue(line.LongName);
        } catch { /* Keep unnamed or unreadable ancestors addressable by Express ID. */ }
        labels.set(id, [id, label || type || '#' + id, type]);
      }
      path.push(labels.get(id));
    }
    return path.reverse();
  };
}

// Give the triangulator a non-collinear first corner. Rotating the ring
// preserves its edges, winding, point references and the source file.
function rotateFlatCorner(api, id, loop, points) {
  const ring = loop.arguments[0];
  if (ring.length !== 4) return false;
  const xyz = ring.map(({value}) => {
    if (!points.has(value)) {
      const coords = api.GetRawLineData(id, value).arguments[0];
      points.set(value, coords.map(c => Number(c.value)));
    }
    return points.get(value);
  });
  function flat(i) {
    const p = xyz[i], a = xyz[(i+3)%4], b = xyz[(i+1)%4];
    const x = a[0]-p[0], y = a[1]-p[1], z = a[2]-p[2];
    const u = b[0]-p[0], v = b[1]-p[1], w = b[2]-p[2];
    return (y*w-z*v)**2 + (z*u-x*w)**2 + (x*v-y*u)**2 <= 1e-8 * (x*x+y*y+z*z) * (u*u+v*v+w*w);
  }
  if (!flat(0) || flat(1)) return false;
  ring.push(ring.shift());
  api.WriteRawLineData(id, loop);
  return true;
}

export function prepareIfcGeometry(api, id) {
  const result = { rotated: 0, placements: 0, profiles: 0 };
  const loops = api.GetLineIDsWithType(id, IFCPOLYLOOP, false);
  const points = new Map();
  for (let i = 0; i < loops.size(); i++) {
    const loop = api.GetRawLineData(id, loops.get(i));
    if (rotateFlatCorner(api, id, loop, points)) result.rotated++;
    if (points.size > 100000) points.clear();
  }
  let next = api.GetMaxExpressID(id) + 1;
  const handle = value => ({type: 5, value});
  let origin;
  const profiles = api.GetLineIDsWithType(id, IFCRECTANGLEPROFILEDEF, true);
  for (let i = 0; i < profiles.size(); i++) {
    const profile = api.GetLine(id, profiles.get(i));
    if (![IFCRECTANGLEHOLLOWPROFILEDEF, IFCRECTANGLEPROFILEDEF].includes(profile?.type)) continue;
    if (profile.Position != null) continue;
    // An omitted optional 2D placement means the local identity.
    if (!origin) {
      const point = api.CreateIfcEntity(id, IFCCARTESIANPOINT,
        [api.CreateIfcType(id, IFCLENGTHMEASURE, 0), api.CreateIfcType(id, IFCLENGTHMEASURE, 0)]);
      point.expressID = next;
      api.WriteLine(id, point);
      origin = handle(next++);
      api.WriteRawLineData(id, { ID: next, type: IFCAXIS2PLACEMENT2D, arguments: [origin, null] });
      origin = handle(next++);
    }
    // Web-IFC reads STEP measures as decimal strings. The browser WASM
    // binding requires numeric internalValue when serialising real fields.
    for (const field of Object.values(profile)) {
      if (field?.type === 4 && typeof field.internalValue === 'string') field.value = Number(field.internalValue);
    }
    profile.Position = origin;
    api.WriteLine(id, profile);
    result.placements++;
  }
  const sets = api.GetLineIDsWithType(id, IFCMATERIALPROFILESET, false);
  for (let i = 0; i < sets.size(); i++) {
    const set = api.GetRawLineData(id, sets.get(i));
    let changed = false;
    for (const ref of set.arguments[2] || []) {
      const profile = api.GetRawLineData(id, ref.value);
      if (profile.type !== IFCMATERIALPROFILEWITHOFFSETS) continue;
      const offsets = profile.arguments[6];
      if (!offsets?.length || !offsets.every(v => Number(v.value) === 0)) continue;
      // Only zero offsets are equivalent to the base profile for style lookup.
      api.WriteRawLineData(id, { ID: next, type: IFCMATERIALPROFILE, arguments: profile.arguments.slice(0,6) });
      ref.value = next++;
      changed = true;
      result.profiles++;
    }
    if (changed) api.WriteRawLineData(id, set);
  }
  return result;
}

export function readIfcModel(api, modelId, {
  skipSet = new Set(['IFCOPENINGELEMENT','IFCSPACE']), useSourceColors = false, progress = () => {}, emitGeometry
} = {}) {
  let lastReport = 0;

  const { storeyByExpress, systemByExpress, psetsByExpress, parentByExpress, containerByExpress } = extractRelations(api, modelId);
  const hierarchyPath = ifcHierarchy(api, modelId, parentByExpress, containerByExpress);
  const duplicateKeys = duplicateIfcKeys(api, modelId);
  const placement = placementReader(api,modelId);
  const repairs = prepareIfcGeometry(api, modelId);
  const aliases = adaptIfcPlacements(api,modelId,repairs);
  const geomIndexById = new Map();
  const geometries = [];
  const elements = [];
  const elemIndexByGuid = new Map();
  const parts = [];
  const extraMeta = Object.create(null); // guid -> { name, tag, objectType, description, ifcClass, storey, system, psets }
  let totalTriangles = 0;
  // Web-IFC chooses its translation on the first solid. Lines emitted
  // earlier still use world coordinates, so defer rounding their origins.
  const pendingOrigins = [];
  let centered = false;

  progress('Разбор 3D-геометрии IFC…', 50);
  api.StreamAllMeshes(modelId, (flat, index, count) => {
    if (count > 0 && performance.now() - lastReport >= 200) {
      lastReport = performance.now();
      progress('Разбор 3D-геометрии IFC…', 50 + 28 * index / count);
    }
    const line = api.GetLine(modelId, flat.expressID);
    const sourceId = aliases.get(flat.expressID) ?? flat.expressID;
    const guid = duplicateKeys.get(sourceId) || line?.GlobalId?.value;
    if (!guid) return;
    const ifcClass = aliases.has(flat.expressID) ? 'IfcSolidStratum' : typeof line.type === 'number' ? (api.GetNameFromTypeCode(line.type) || '') : '';
    if (skipSet.has(ifcClass.toUpperCase())) return;

    const localParts = [];
    const fallbackAxes = [];
    for (let i = 0; i < flat.geometries.size(); i++) {
      const item = flat.geometries.get(i);
      let mode = item.geomType === GEOM_LINE_STRIP ? 'lines' : item.geomType === GEOM_POINTS ? 'points' : undefined;
      let gIdx = geomIndexById.get(item.geometryExpressID);
      let axisFallback = false;
      if (gIdx === undefined) {
        const raw = api.GetGeometry(modelId, item.geometryExpressID);
        try {
          let verts = api.GetVertexArray(raw.GetVertexData(), raw.GetVertexDataSize());
          let inds = api.GetIndexArray(raw.GetIndexData(), raw.GetIndexDataSize());
          // For an axis-only wall with openings Web-IFC can return the
          // uncentred product transform and an empty solid for its polyline.
          if (!verts.length && !localParts.length) {
            const curve = api.GetRawLineData(modelId, item.geometryExpressID);
            if (curve?.type === IFCPOLYLINE) {
              axisFallback = true;
              const points = curve.arguments[0];
              verts = new Float32Array(points.length * 6);
              for (const [j, point] of points.entries()) {
                const coords = api.GetRawLineData(modelId, point.value).arguments[0];
                verts.set([Number(coords[0].value), Number(coords[1].value), Number(coords[2]?.value ?? 0), 0, 0, 1], j*6);
              }
              inds = Uint32Array.from(points, (_, j) => j);
              mode = 'lines';
            }
          }
          if (mode === 'lines') {
            const pairs = new Uint32Array(Math.max(0, inds.length - 1) * 2);
            for (let j = 1; j < inds.length; j++) {
              pairs[2*j-2] = inds[j-1];
              pairs[2*j-1] = inds[j];
            }
            inds = pairs;
          }
          if (!verts.length || !inds.length) continue;
          const vertexCount = Math.floor(verts.length / 6);
          if (!verts.every(Number.isFinite) || inds.some(v => v >= vertexCount)) {
            throw new Error('Некорректная геометрия IFC #' + sourceId);
          }
          const useU16 = vertexCount <= 65535;
          const packedIndices = useU16 ? Uint16Array.from(inds) : inds;
          gIdx = geometries.length;
          if (!axisFallback) geomIndexById.set(item.geometryExpressID, gIdx);
          const mesh = {
            verts,
            inds: packedIndices,
            indexBytes: useU16 ? 2 : 4,
            mode, triangles: mode ? 0 : Math.floor(inds.length / 3)
          };
          geometries.push(emitGeometry ? emitGeometry(mesh) : mesh);
        } finally {
          raw.delete();
        }
      }
      totalTriangles += geometries[gIdx].triangles;
      const transform = item.flatTransformation;
      const part = { gIdx, matrix: Float32Array.from(transform) };
      if (!centered && geometries[gIdx].mode) {
        const origin = api.GetCoordinationMatrix(modelId);
        centered = Boolean(origin[12] || origin[13] || origin[14]);
        if (!centered) pendingOrigins.push([part.matrix,transform.slice(12,15)]);
      }
      if (!part.matrix.every(Number.isFinite)) throw new Error('Некорректное положение IFC #' + sourceId);
      if (useSourceColors) {
        const { x, y, z, w } = item.color;
        part.rgba = [x, y, z, w].reduce((packed, channel) =>
          packed * 256 + Math.round(Math.min(1, Math.max(0, channel)) * 255), 0);
      }
      (axisFallback ? fallbackAxes : localParts).push(part);
    }

    if (!localParts.length) localParts.push(...fallbackAxes);
    if (!localParts.length) return;
    let elemIdx = elemIndexByGuid.get(guid);
    if (elemIdx === undefined) {
      elemIdx = elements.length;
      elemIndexByGuid.set(guid, elemIdx);
      elements.push([guid, ifcClass]);
      const psets = { ...psetsByExpress.get(sourceId) };
      if (duplicateKeys.has(sourceId)) {
        psets['IFC.GlobalId'] = line.GlobalId.value;
        psets['IFC.ExpressID'] = String(sourceId);
        psets['IFC.Проверка'] = 'Повтор GlobalId в исходнике. Для выбора назначен локальный идентификатор.';
      }
      for (const field of ['PredefinedType', 'LongName', 'CompositionType', 'OverallHeight', 'OverallWidth', 'OperationType', 'PartitioningType']) {
        const value = propValue(line[field]);
        if (value) psets['IFC.' + field] = value;
      }
      const parentId = parentByExpress.get(sourceId);
      if (parentId && parentId !== sourceId) {
        const parent = api.GetLine(modelId, parentId);
        const parentName = propValue(parent?.Name);
        if (parentName) psets['Parent.Name'] = parentName;
        for (const [key, value] of Object.entries(psetsByExpress.get(parentId) || {})) {
          psets['Parent.' + key] = value;
        }
      }
      extraMeta[guid] = {
        ...(psets['EDWall.Project'] ? {placement:placement(line.ObjectPlacement)} : {}),
        ifcClass,
        name: propValue(line.Name),
        hierarchy: hierarchyPath(sourceId, propValue(line.Name) || propValue(line.Tag) || ifcClass || '#' + sourceId, ifcClass),
        tag: propValue(line.Tag),
        objectType: propValue(line.ObjectType),
        description: propValue(line.Description),
        storey: storeyByExpress.get(sourceId) || '',
        system: systemByExpress.get(sourceId)?.join(', ') || '',
        psets
      };
    }
    for (const p of localParts) {
      parts.push({ elemIdx, ...p });
    }
  });

  if (!elements.length) throw new Error('В файле IFC не найдено геометрии для отображения.');

  let coordinationMatrix = null;
  try {
    const rawCoord = api.GetCoordinationMatrix(modelId);
    if (rawCoord && rawCoord.length === 16) {
      const arr = Array.from(rawCoord);
      if (arr.every(Number.isFinite)) coordinationMatrix = arr;
    }
  } catch {}

  if (coordinationMatrix) {
    for (const [matrix,xyz] of pendingOrigins) {
      for (let j=0;j<3;j++) matrix[12+j] = xyz[j] + coordinationMatrix[12+j];
    }
  }
  return { geometries, elements, parts, totalTriangles, extraMeta, coordinationMatrix, repairs };
}
