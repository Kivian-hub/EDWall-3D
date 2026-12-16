export class ModelSource {
  length: number;
  byteLength: number;
  windowSize: number;
  constructor(size: number, read: (offset: number, length: number) => Uint8Array, windowSize?: number);
  window(offset: number, length?: number): number;
  getUint32(offset: number): number;
  getFloat32(offset: number): number;
  at(offset: number): number | undefined;
  subarray(start: number, end: number): Uint8Array;
}

export function isModelSource(value: unknown): value is ModelSource;
export function workerSource<T>(blob: T): ModelSource | T;

export const NAVISWORKS_EXT_RE: RegExp;
export const NAVISWORKS_MESH_CACHE_VERSION: number;
export const NAVISWORKS_CONVERSION_HINT: string;
export function isNavisworksBytes(input: Uint8Array | ArrayBuffer): boolean;
export function navisworksFormatFromName(filename: string): 'nwd' | 'nwf' | 'nwc' | '';

export interface NwdContainer {
  streams: Array<{ index: number; header: string; offset: number; data: Uint8Array | null }>;
  sawHeader: boolean;
}

export interface NwdComplexityEstimate {
  records: number;
  geometryBytes: number;
  fragmentsBytes: number;
  hierarchyBytes: number;
  totalBytes: number;
}

export interface NwdModelGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  color: [number, number, number, number];
}

export interface NwdModelData {
  geometries: NwdModelGeometry[];
  elements: Array<[string, number, string, string]>;
  parts: Array<{ elemIdx: number; gIdx: number; matrix: number[] }>;
  totalTriangles: number;
  extraMeta: Record<string, Record<string, unknown>>;
  coordinationMatrix: number[] | null;
  stats: {
    elements: number;
    geometries: number;
    parts: number;
    triangles: number;
    skippedNonTriangles?: number;
  };
}

export const NWD_MAX_TRIANGLES: number;
export const NWD_MAX_RECORDS: number;

export function inflateZlib(bytes: Uint8Array | ArrayBuffer | ModelSource, pos?: number): { data: Uint8Array; consumed: number };
export function readNwdContainer(input: Uint8Array | ArrayBuffer | ModelSource): NwdContainer;
export function readNwdDirectory(input: Uint8Array | ArrayBuffer | ModelSource): unknown;
export function parseDbCacheDirectory(data: Uint8Array): unknown;
export function locateModelSegments(container: NwdContainer): Record<string, any> | null;
export function readGuidStore(data: Uint8Array): string[];
export function readHierarchy(data: Uint8Array, options?: { rootName?: string; guids?: string[]; emit?: ((node: unknown) => void) | null; captureProperties?: boolean }): unknown;
export function readFragments(data: Uint8Array, sharedNodes?: unknown): unknown[];
export function readGeometrySegment(chunks: unknown[], tocData: Uint8Array): unknown[];
export function parseGeometryRecord(record: Uint8Array, normalBits: number, options?: { summary?: boolean; render?: boolean }): unknown;
export function buildNwdRenderGeometry(record: unknown, mirroredPose?: boolean | null): NwdModelGeometry | null;
export function estimateNwdComplexity(input: Uint8Array | ArrayBuffer | ModelSource): NwdComplexityEstimate | null;
export function nwdComplexityError(est: NwdComplexityEstimate | null): string | null;
export function extractNwdRevisionElements(input: Uint8Array | ArrayBuffer | ModelSource): Array<{ id: string; tag: string; name: string }>;
export function parseNwdToModelData(input: Uint8Array | ArrayBuffer | ModelSource, options?: { coordinateToOrigin?: boolean }): NwdModelData;
export const parseNwd: typeof parseNwdToModelData;
export function syntheticIfcGuid(name: string, id?: number): string;
export function guidToIfcGlobalId(guidBytes: Uint8Array): string;
export function quaternionMatrix(q: [number, number, number, number]): number[];
export function zupMatrixToYup(m: number[]): number[];
