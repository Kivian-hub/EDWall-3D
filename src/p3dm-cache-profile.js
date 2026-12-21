import { NAVISWORKS_MESH_CACHE_VERSION } from '@edwall-3d/nwd-parser';

// Geometry profile shared by the viewer and the Portable local API. The cache
// key must change whenever mesh generation settings change, or a cached P3DM
// would be mounted with different geometry than a fresh parse would produce.
export const DEFAULT_IFC_EXCLUDE_CLASSES = Object.freeze(['IfcOpeningElement', 'IfcSpace']);

export function isMobileGeometryClient() {
  return (navigator.maxTouchPoints > 0 && window.innerWidth < 960) || /Android|iPhone|iPad/i.test(navigator.userAgent);
}

export function ifcCircleSegments(fileSize, mobile = isMobileGeometryClient()) {
  return mobile
    ? (fileSize >= 8 * 1024 * 1024 ? 8 : 10)
    : (fileSize >= 48 * 1024 * 1024 ? 10 : fileSize >= 8 * 1024 * 1024 ? 12 : 16);
}

export function p3dmCacheVersion(navisworks = false) {
  return navisworks ? `v4-navis${NAVISWORKS_MESH_CACHE_VERSION}` : 'v7';
}

export function p3dmOptionSignature({ cacheVersion, coordinateToOrigin, circleSegments, excludeClasses }) {
  return `${cacheVersion}-${Number(coordinateToOrigin)}-${circleSegments}-${excludeClasses.join('_')}`;
}

export function ifcP3dmProfile({
  fileSize,
  navisworks = false,
  mobile = isMobileGeometryClient(),
  coordinateToOrigin = true,
  excludeClasses = DEFAULT_IFC_EXCLUDE_CLASSES
}) {
  const cacheVersion = p3dmCacheVersion(navisworks);
  const circleSegments = ifcCircleSegments(fileSize, mobile);
  return {
    cacheVersion, coordinateToOrigin, circleSegments, excludeClasses: [...excludeClasses],
    signature: p3dmOptionSignature({ cacheVersion, coordinateToOrigin, circleSegments, excludeClasses })
  };
}

// The local API cannot see the viewer's per-request options, so it probes for
// the profile produced by the default Portable viewer settings.
export function defaultP3dmOptionsForModel(format, sizeBytes, mobile = isMobileGeometryClient()) {
  const navisworks = ['nwd', 'nwf', 'nwc'].includes(format);
  return ifcP3dmProfile({ fileSize: sizeBytes, navisworks, mobile, coordinateToOrigin: true }).signature;
}
