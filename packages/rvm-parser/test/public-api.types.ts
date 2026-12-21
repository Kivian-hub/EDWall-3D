import {
  ModelSource, isModelSource, workerSource,
  decodeTextAuto, isBinaryRvm, isTextRvm, isRvmBytes, isAttBytes,
  parseAtt, parseRvm, stableRvmGuid, parseRvmToModelData, extractRvmRevisionElements,
  type RvmAttNode, type RvmAttIndex, type RvmHeader, type RvmModelInfo, type RvmColor,
  type RvmPrimitive, type RvmPrimitiveParams, type RvmGroup, type RvmParsedFile,
  type RvmModelGeometry, type RvmModelPart, type RvmElementMeta, type RvmModelStats,
  type RvmModelData, type RvmModelDataOptions, type RvmRevisionElement
} from '@tectum-3d/rvm-parser';
import { ModelSource as SubpathModelSource } from '@tectum-3d/rvm-parser/model-source';

const input = new Uint8Array(0);
const source = new ModelSource(0, () => new Uint8Array(0), 1024);
const subpathSource: SubpathModelSource = new SubpathModelSource(0, () => new Uint8Array(0), 1024);
const isSource: boolean = isModelSource(source);
const wrapped: Uint8Array | ModelSource = workerSource<Uint8Array>(input);

const text: string = decodeTextAuto(input);
const textFromString: string = decodeTextAuto('content');
const binary: boolean = isBinaryRvm(input);
const textRvm: boolean = isTextRvm(input);
const rvmBytes: boolean = isRvmBytes(input);
const attBytes: boolean = isAttBytes(input);

const attIndex: RvmAttIndex = parseAtt('NEW /PUMP-101\nEND\n');
const attFromBytes: RvmAttIndex = parseAtt(input);
const attNode: RvmAttNode | undefined = attIndex.nodes[0];
const attCount: number = attIndex.count;
const byPath: Map<string, RvmAttNode> = attIndex.byPath;
const byName: Map<string, RvmAttNode[]> = attIndex.byName;
const attrValue: string | undefined = attNode?.attrs.TYPE;
const nodeIndent: number | undefined = attNode?.indent;
const nodePath: string | undefined = attNode?.path;

const parsed: RvmParsedFile = parseRvm(input, true);
const header: RvmHeader = parsed.header;
const modelInfo: RvmModelInfo = parsed.model;
const colors: Map<number, RvmColor> = parsed.colors;
const color: RvmColor | undefined = colors.get(1);
const red: number | undefined = color?.r;
const root: RvmGroup | undefined = parsed.rootGroups[0];
const group: RvmGroup | undefined = root?.children[0];
const parent: RvmGroup | null | undefined = group?.parent;
const translation: number[] | undefined = group?.translation;
const materialId: number | undefined = group?.materialId;
const primitive: RvmPrimitive | undefined = group?.primitives[0];
const primitiveKind: number | undefined = primitive?.kind;
const primitiveMatrix: Float32Array | undefined = primitive?.matrix;
const bbox: Float32Array | undefined = primitive?.bbox;
const params: RvmPrimitiveParams | undefined = primitive?.params;
if (params) {
  if (typeof params === 'function') {
    const polygons: Float32Array[][] = params();
    void polygons;
  } else if (Array.isArray(params)) {
    const length: number = params.length;
    void length;
  }
}

const guid: string = stableRvmGuid('/SITE/PUMP', 1);
const defaultGuid: string = stableRvmGuid('/SITE/PUMP');

const progress = (message: string, percent: number): void => { void [message, percent]; };
const options: RvmModelDataOptions = {
  attInput: input,
  coordinateToOrigin: false,
  circleSegments: 16,
  onProgress: progress,
  emitGeometry: (geometry: RvmModelGeometry) => geometry
};
const data: RvmModelData = parseRvmToModelData(input, options);
const attAsString: RvmModelData = parseRvmToModelData(input, { attInput: 'attrs' });
const stats: RvmModelStats = data.stats;
const attNodes: number = stats.attNodes;
const elements: Array<[string, string]> = data.elements;
const element: [string, string] = elements[0];
const meta: RvmElementMeta | undefined = data.extraMeta[element[0]];
const elementPsets: Record<string, string> | undefined = meta?.psets;
const geometry: RvmModelGeometry = data.geometries[0];
const geometryVerts: Float32Array = geometry.verts;
const geometryIndices: Uint16Array | Uint32Array = geometry.inds;
const geometryIndexBytes: number = geometry.indexBytes;
const geometryTriangles: number = geometry.triangles;
const geometryMode: 'lines' | 'points' | undefined = geometry.mode;
const part: RvmModelPart = data.parts[0];
const partMatrix: Float32Array = part.matrix;
const totalTriangles: number = data.totalTriangles;
const coordinationMatrix: number[] | null = data.coordinationMatrix;
const revision: RvmRevisionElement[] = extractRvmRevisionElements(input, input);
const revisionWithoutAtt: RvmRevisionElement[] = extractRvmRevisionElements(input);
const revisionId: string | undefined = revision[0]?.id;

void [isSource, subpathSource, wrapped, text, textFromString, binary, textRvm, rvmBytes, attBytes, attFromBytes,
  attCount, byPath, byName, attrValue, nodeIndent, nodePath, header, modelInfo, red, parent,
  translation, materialId, primitiveKind, primitiveMatrix, bbox, guid, defaultGuid, attAsString,
  attNodes, meta, elementPsets, geometryVerts, geometryIndices, geometryIndexBytes,
  geometryTriangles, geometryMode, partMatrix, totalTriangles, coordinationMatrix,
  revisionWithoutAtt, revisionId];
