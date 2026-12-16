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

export function decodeTextAuto(input: Uint8Array | ArrayBuffer): string;
export function isBinaryRvm(input: Uint8Array | ArrayBuffer): boolean;
export function isTextRvm(input: Uint8Array | ArrayBuffer): boolean;
export function isRvmBytes(input: Uint8Array | ArrayBuffer): boolean;
export function isAttBytes(input: Uint8Array | ArrayBuffer): boolean;
export function parseAtt(input: Uint8Array | ArrayBuffer | ModelSource | string): { count: number; [key: string]: unknown };
export function parseRvm(input: Uint8Array | ArrayBuffer | ModelSource, deferFacets?: boolean): {
  header: unknown;
  model: unknown;
  colors: unknown[];
  rootGroups: unknown[];
};
export function stableRvmGuid(path: string, occurrence?: number): string;

export interface RvmModelGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  color: [number, number, number, number];
}

export interface RvmModelData {
  geometries: RvmModelGeometry[];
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
    attNodes: number;
  };
}

export function parseRvmToModelData(
  rvmInput: Uint8Array | ArrayBuffer | ModelSource,
  options?: {
    attInput?: Uint8Array | ArrayBuffer | ModelSource | string | null;
    coordinateToOrigin?: boolean;
  }
): RvmModelData;

export function extractRvmRevisionElements(
  rvmInput: Uint8Array | ArrayBuffer | ModelSource,
  attInput?: Uint8Array | ArrayBuffer | ModelSource | string | null
): Array<{ id: string; tag: string; name: string }>;
