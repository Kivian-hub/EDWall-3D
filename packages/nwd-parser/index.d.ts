/**
 * Public type declarations for @tectum-3d/nwd-parser.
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

export const NAVISWORKS_EXT_RE: RegExp;
export const NAVISWORKS_MESH_CACHE_VERSION: number;
export function isNavisworksBytes(input: Uint8Array | ArrayBuffer): boolean;
export function navisworksFormatFromName(filename: string): 'nwd' | 'nwf' | 'nwc' | '';

/** A byte source accepted by the high-level readers. */
export type NwdInput = Uint8Array | ArrayBuffer | ModelSource;

export interface NwdStream {
  data: Uint8Array;
  fileOffset: number;
  compressedLength: number;
  sectionIndex: number;
}

export interface NwdContainer {
  streams: NwdStream[];
}

export interface NwdDirectoryEntry {
  name: string;
  flags: number;
  offset: number;
  length: number;
  a: number;
  b: number;
}

export interface NwdDirectory {
  entries: NwdDirectoryEntry[];
}

export interface NwdComplexityEstimate {
  records: number;
  geometryBytes: number;
  /** Estimated triangle count (geometryBytes divided by 12). */
  estTriangles: number;
  estFragments: number;
  hierarchyBytes: number;
}

export interface NwdBounds {
  min: number[];
  max: number[];
}

/**
 * A renderable batch produced by buildNwdRenderGeometry / parseNwdToModelData.
 * `verts` is interleaved: x, y, z, nx, ny, nz per vertex.
 */
export interface NwdModelGeometry {
  verts: Float32Array;
  inds: Uint32Array;
  indexBytes: number;
  triangles: number;
  mode?: 'lines' | 'points' | 'text';
}

export interface NwdModelPart {
  elemIdx: number;
  gIdx: number;
  matrix: Float32Array;
  rgba: number;
}

export interface NwdElementMeta {
  ifcClass: string;
  name: string;
  tag: string;
  objectType: string;
  description: string;
  storey: string;
  system: string;
  psets: Record<string, string>;
  nwdLabels?: string[];
}

export interface NwdModelStats {
  elements: number;
  geometries: number;
  parts: number;
  triangles: number;
  skippedNonTriangles: number;
}

export interface NwdModelData {
  geometries: NwdModelGeometry[];
  elements: Array<[string, string]>;
  parts: NwdModelPart[];
  totalTriangles: number;
  extraMeta: Record<string, NwdElementMeta>;
  coordinationMatrix: number[] | null;
  stats: NwdModelStats;
}

export const NWD_MAX_TRIANGLES: number;
export const NWD_MAX_RECORDS: number;
export const NWD_DEFAULT_MAX_OUTPUT_BYTES: number;
export const NWD_DEFAULT_MAX_STREAMS: number;
export const NWD_DEFAULT_MAX_DECODE_STEPS: number;

export class NwdLimitError extends RangeError {
  constructor(limitName: string, limit: number, actual: number, hint?: string);
  code: 'NWD_LIMIT_EXCEEDED';
  limitName: string;
  limit: number;
  actual: number;
}

export interface NwdParseOptions {
  maxOutputBytes?: number;
  maxStreams?: number;
  maxDecodeSteps?: number;
  budget?: NwdParseBudget;
}

export interface NwdModelDataOptions extends NwdParseOptions {
  coordinateToOrigin?: boolean;
}

export class NwdParseBudget {
  maxOutputBytes: number;
  maxStreams: number;
  maxDecodeSteps: number;
  outputBytes: number;
  streams: number;
  decodeSteps: number;
  constructor(options?: NwdParseOptions);
  beginStream(): void;
  completeStream(bytes: number): void;
  assertOutput(start: number, end: number): void;
}

export interface NwdInflateResult {
  data: Uint8Array;
  consumed: number;
}

export function inflateZlib(bytes: NwdInput, pos?: number, options?: NwdParseOptions): NwdInflateResult;
export function readNwdContainer(input: NwdInput, options?: NwdParseOptions): NwdContainer;
export function readNwdDirectory(input: NwdInput, options?: NwdParseOptions): NwdDirectory | null;
export function footerDirectory(bytes: Uint8Array | ModelSource, options?: NwdParseOptions): NwdDirectory | null;
export function parseDbCacheDirectory(data: Uint8Array | ArrayBuffer): NwdDirectory | null;

export interface NwdModelSegments {
  directory: NwdDirectory;
  hierarchy: NwdStream | null;
  fragments: NwdStream | null;
  guidStore: NwdStream | null;
  sharedNodes: NwdStream | null;
  chunks: NwdStream[];
  toc: NwdStream | null;
}

export function locateModelSegments(container: NwdContainer): NwdModelSegments | null;
export function readGuidStore(data: Uint8Array | ArrayBuffer): Uint8Array[];
export function readNwdPropertyChunk(data: Uint8Array | ArrayBuffer, count: number, indexes: Iterable<number>): Map<number, NwdPropertyTab>;

export interface NwdProperty {
  name: string;
  value: string | number | null;
}

export interface NwdPropertyTab {
  name: string;
  properties: NwdProperty[];
  appearance?: boolean;
}

export interface NwdHierarchyNode {
  id: number;
  name: string;
  class: string;
  tag: number;
  x: number;
  hidden: boolean;
  parent: NwdHierarchyNode | null;
  children: NwdHierarchyNode[];
  isElement: boolean;
  element: NwdHierarchyNode | null;
  elementGuid: Uint8Array | null;
  ifcGlobalId: string | null;
}

export interface NwdHierarchyEmitNode {
  name: string;
  class: string;
  tag: number;
  x: number;
  depth: number;
  parent: number;
  firstX: boolean;
  guid: string | null;
  propertyRefs?: number | number[];
}

export interface NwdHierarchyEmitResult {
  count: number;
  propertyCounts: number[];
  externalSlots: number;
  inlineTabs: NwdPropertyTab[];
}

export interface NwdHierarchyOptions {
  rootName?: string;
  guids?: Uint8Array[];
  emit?: ((node: NwdHierarchyEmitNode) => void) | null;
  captureProperties?: boolean;
}

export function readHierarchy(data: Uint8Array | ArrayBuffer, options?: NwdHierarchyOptions & { emit?: null }): NwdHierarchyNode[];
export function readHierarchy(data: Uint8Array | ArrayBuffer, options: NwdHierarchyOptions & { emit: (node: NwdHierarchyEmitNode) => void }): NwdHierarchyEmitResult;
export function readHierarchy(data: Uint8Array | ArrayBuffer, options?: NwdHierarchyOptions): NwdHierarchyNode[] | NwdHierarchyEmitResult;

export type NwdVec3 = [number, number, number];

export interface NwdFragment {
  seq: number;
  record: number;
  primitiveCount: number;
  rgba: number;
  translation: number[];
  rotation: number[];
  scale: number;
  matrix: [NwdVec3, NwdVec3, NwdVec3, NwdVec3] | null;
  bounds: NwdBounds;
}

export function readFragments(data: Uint8Array | ArrayBuffer, sharedNodes?: SharedNodeTable | null): NwdFragment[];

export interface NwdGeometrySummary {
  bounds: NwdBounds;
  triangles: number;
  nonSolid?: boolean;
}

/** A decoded geometry record; `vertices` is flat (render mode) after readGeometrySegment. */
export interface NwdGeometryRecord {
  isLines?: boolean;
  isPoints?: boolean;
  isText?: boolean;
  isParametric?: boolean;
  degenerate?: boolean;
  rcs?: boolean;
  flatVertices?: boolean;
  text?: string;
  vertices: number[][] | Float32Array;
  indices: number[] | Uint32Array;
  lineIndices: number[] | Uint32Array | null;
  normals: number[][] | null;
  bounds: NwdBounds;
  primitiveCount: number;
  triangles?: number;
  nonSolid?: boolean;
}

export interface NwdGeometryParseOptions {
  summary?: boolean;
  render?: boolean;
}

export function parseGeometryRecord(record: Uint8Array | ArrayBuffer, normalBits: 8 | 16, options?: NwdGeometryParseOptions): NwdGeometryRecord | NwdGeometrySummary;
export function buildNwdRenderGeometry(record: NwdGeometryRecord, mirroredPose?: ArrayLike<number> | null): NwdModelGeometry;

export interface NwdGeometryChunk {
  data: Uint8Array;
  compressedLength: number;
}

export function readGeometrySegment(chunks: readonly NwdGeometryChunk[], tocData: Uint8Array | ArrayBuffer): Array<NwdGeometryRecord | null>;

export interface NwdRevisionElement {
  id: string;
  tag: string;
  name: string;
}

export function estimateNwdComplexity(input: NwdInput, options?: NwdParseOptions): NwdComplexityEstimate | null;
export function nwdComplexityError(est: NwdComplexityEstimate | null): Error | null;
export function extractNwdRevisionElements(input: NwdInput, options?: NwdParseOptions): NwdRevisionElement[];
export function parseNwdToModelData(input: NwdInput, options?: NwdModelDataOptions): NwdModelData;
export const parseNwd: typeof parseNwdToModelData;

export function syntheticIfcGuid(name: string, id?: number): string;
export function guidToIfcGlobalId(guidBytes: Uint8Array): string;
export function quaternionMatrix(q: [number, number, number, number]): number[];
export function zupMatrixToYup(m: ArrayLike<number>): Float32Array;

/* Low-level format helpers (also exported from the package entry point). */

export class Cursor {
  constructor(data: Uint8Array | ArrayBuffer, pos?: number);
  data: Uint8Array;
  pos: number;
  dv: DataView;
  readonly remaining: number;
  i32(): number;
  u32(): number;
  f32(): number;
  f64(): number;
  byte(): number;
  pad(alignment: number): void;
  skip(bytes: number): void;
  expect(expected: number, rule: string): void;
}

export function decodeTokens(c: Cursor, count: number, fresh: number, axisCodes: boolean): number[];
export function decodePacked(c: Cursor, count: number, width: number): number[];
export function decodePaletteEntry(x: number, y: number, z: number, bits: number): number[];

export interface LcObjectPointerOptions {
  allowNull?: boolean;
  allowBackReference?: boolean;
}

export class LcObjectReader {
  constructor(data: Uint8Array | ArrayBuffer, segment: string);
  data: Uint8Array;
  dv: DataView;
  segment: string;
  pos: number;
  depth: number;
  readonly next: number;
  fail(rule: string): Error;
  take(length: number, what: string): number;
  i32(): number;
  peekI32(): number;
  f32(): number;
  align8(what: string): void;
  f64(): number;
  i64(): bigint;
  string(): string | null;
  skipPadded(length: number): void;
  count(minBytesPerItem: number): number;
  implicitRoot(): void;
  nextIsPointer(classId: number): boolean;
  nextWordsAre(words: readonly number[]): boolean;
  pointer<T>(allowedClasses: readonly number[], readBody: (classId: number) => T, options?: LcObjectPointerOptions): T | null;
  end(): void;
}

export function skipDoubles(reader: LcObjectReader, count: number): void;
export function readMaterialJson(reader: LcObjectReader): { dropped: true };

export class SharedNodeTable {
  constructor(data: Uint8Array | ArrayBuffer);
  data: Uint8Array;
  entries: Array<{ classId: number } | null> | null;
  tryReadMaterial(reader: LcObjectReader): boolean;
  readEntries(): void;
}

export function readNwdMaterial(reader: LcObjectReader): number;
export function readNwdAppearance<T>(reader: LcObjectReader, readBody: (classId: number) => T, sharedNodes?: SharedNodeTable | null): number;
export function appendNwdText(meta: NwdElementMeta, text: string): void;

export interface NwdAffinePose {
  basis: [NwdVec3, NwdVec3, NwdVec3];
  translation: NwdVec3;
}

export function readNwdAffinePose(reader: LcObjectReader, readTranslation: () => NwdVec3): NwdAffinePose;
export function affinePoseToRowMajor(basis: [NwdVec3, NwdVec3, NwdVec3], translation: readonly number[], unitScale?: number): number[];
export function rowMajorDeterminant(m: ArrayLike<number>): number;

export interface NwdPartitionHeader {
  sourcePath: string | null;
  loaderPlugin: string;
}

export function readPartitionHeader(data: Uint8Array | ArrayBuffer): NwdPartitionHeader;
