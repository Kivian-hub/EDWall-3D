/**
 * Public type declarations for @edwall-3d/rvm-parser.
 * Every runtime export of ./index.mjs is declared below.
 */

export class ModelSource {
  length: number;
  byteLength: number;
  windowSize: number;
  constructor(size: number, read: (offset: number, length: number) => Uint8Array, windowSize?: number);
  /** Loads the window that contains `offset` and returns the offset inside it. */
  window(offset: number, length?: number): number;
  getUint32(offset: number): number;
  getFloat32(offset: number): number;
  at(offset: number): number | undefined;
  subarray(start: number, end: number): Uint8Array;
}

export function isModelSource(value: unknown): value is ModelSource;
export function workerSource<T>(blob: T): ModelSource | T;

export function decodeTextAuto(input: Uint8Array | ArrayBuffer | string): string;
export function isBinaryRvm(input: Uint8Array | ArrayBuffer): boolean;
export function isTextRvm(input: Uint8Array | ArrayBuffer): boolean;
export function isRvmBytes(input: Uint8Array | ArrayBuffer): boolean;
export function isAttBytes(input: Uint8Array | ArrayBuffer): boolean;

export interface RvmAttNode {
  rawName: string;
  cleanName: string;
  path: string;
  parentPath: string;
  parentName: string;
  indent: number;
  attrs: Record<string, string>;
}

export interface RvmAttIndex {
  nodes: RvmAttNode[];
  byPath: Map<string, RvmAttNode>;
  byName: Map<string, RvmAttNode[]>;
  count: number;
}

export function parseAtt(input: Uint8Array | ArrayBuffer | ModelSource | string): RvmAttIndex;

export interface RvmHeader {
  info: string;
  note: string;
  date: string;
  user: string;
  encoding: string;
}

export interface RvmModelInfo {
  project: string;
  name: string;
}

export interface RvmColor {
  r: number;
  g: number;
  b: number;
}

/**
 * Primitive parameters, in the order explained in the README. A deferred facet
 * group (binary parse with deferFacets=true) carries a thunk instead of polygons.
 */
export type RvmPrimitiveParams = number[] | Float32Array[][] | (() => Float32Array[][]);

export interface RvmPrimitive {
  kind: number;
  matrix: Float32Array;
  bbox: Float32Array;
  params: RvmPrimitiveParams;
}

export interface RvmGroup {
  rawName: string;
  cleanName: string;
  path: string;
  parentName: string;
  parent: RvmGroup | null;
  translation: number[];
  materialId: number;
  primitives: RvmPrimitive[];
  children: RvmGroup[];
}

export interface RvmParsedFile {
  header: RvmHeader;
  model: RvmModelInfo;
  colors: Map<number, RvmColor>;
  rootGroups: RvmGroup[];
}

export function parseRvm(input: Uint8Array | ArrayBuffer | ModelSource, deferFacets?: boolean): RvmParsedFile;
export function stableRvmGuid(path: string, occurrence?: number): string;

/**
 * A renderable batch. `verts` is interleaved: x, y, z, nx, ny, nz per vertex.
 * `inds` uses 16-bit indices when the batch has at most 65535 vertices (indexBytes=2),
 * otherwise 32-bit indices (indexBytes=4).
 */
export interface RvmModelGeometry {
  verts: Float32Array;
  inds: Uint16Array | Uint32Array;
  indexBytes: number;
  triangles: number;
  mode?: 'lines' | 'points';
}

export interface RvmModelPart {
  elemIdx: number;
  gIdx: number;
  matrix: Float32Array;
}

export interface RvmElementMeta {
  ifcClass: string;
  name: string;
  tag: string;
  objectType: string;
  description: string;
  storey: string;
  system: string;
  psets: Record<string, string>;
  hierarchy: [id: number, name: string, type: string][];
}

export interface RvmModelStats {
  elements: number;
  geometries: number;
  parts: number;
  triangles: number;
  attNodes: number;
}

export interface RvmModelData {
  geometries: RvmModelGeometry[];
  elements: Array<[string, string]>;
  parts: RvmModelPart[];
  totalTriangles: number;
  extraMeta: Record<string, RvmElementMeta>;
  coordinationMatrix: number[] | null;
  stats: RvmModelStats;
}

export interface RvmModelDataOptions {
  attInput?: Uint8Array | ArrayBuffer | ModelSource | string | null;
  coordinateToOrigin?: boolean;
  circleSegments?: number;
  onProgress?: (message: string, percent: number) => void;
  emitGeometry?: (geometry: RvmModelGeometry) => RvmModelGeometry;
}

export function parseRvmToModelData(
  rvmInput: Uint8Array | ArrayBuffer | ModelSource,
  options?: RvmModelDataOptions
): RvmModelData;

export interface RvmRevisionElement {
  id: string;
  tag: string;
  name: string;
}

export function extractRvmRevisionElements(
  rvmInput: Uint8Array | ArrayBuffer | ModelSource,
  attInput?: Uint8Array | ArrayBuffer | ModelSource | string | null
): RvmRevisionElement[];
