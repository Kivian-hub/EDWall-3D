import {
  ModelSource, isModelSource, workerSource,
  parseNwd, parseNwdToModelData, extractNwdRevisionElements,
  estimateNwdComplexity, nwdComplexityError,
  inflateZlib, readNwdContainer, readNwdDirectory, footerDirectory,
  parseDbCacheDirectory, locateModelSegments, readGuidStore, guidToIfcGlobalId,
  syntheticIfcGuid, readHierarchy, readNwdPropertyChunk, readFragments,
  readNwdMaterial, readNwdAppearance, readMaterialJson, SharedNodeTable,
  readGeometrySegment, parseGeometryRecord, buildNwdRenderGeometry,
  readNwdAffinePose, affinePoseToRowMajor, rowMajorDeterminant, quaternionMatrix,
  zupMatrixToYup, readPartitionHeader, appendNwdText, decodeTokens, decodePacked,
  decodePaletteEntry, Cursor, LcObjectReader, skipDoubles,
  NwdLimitError, NwdParseBudget,
  NWD_DEFAULT_MAX_OUTPUT_BYTES, NWD_DEFAULT_MAX_STREAMS, NWD_DEFAULT_MAX_DECODE_STEPS,
  NWD_MAX_TRIANGLES, NWD_MAX_RECORDS, NAVISWORKS_EXT_RE, NAVISWORKS_MESH_CACHE_VERSION,
  isNavisworksBytes, navisworksFormatFromName,
  type NwdModelData, type NwdModelGeometry, type NwdModelPart, type NwdElementMeta,
  type NwdContainer, type NwdModelSegments, type NwdHierarchyNode, type NwdHierarchyEmitNode,
  type NwdHierarchyEmitResult, type NwdDirectory, type NwdComplexityEstimate,
  type NwdFragment, type NwdGeometryRecord, type NwdGeometrySummary, type NwdParseOptions,
  type NwdPropertyTab, type NwdRevisionElement, type NwdPartitionHeader,
  type NwdModelDataOptions, type NwdInflateResult, type NwdStream
} from '@edwall-3d/nwd-parser';
import { ModelSource as SubpathModelSource } from '@edwall-3d/nwd-parser/model-source';
import { navisworksFormatFromName as subpathFormat } from '@edwall-3d/nwd-parser/navisworks';

const input = new Uint8Array(0);
const options: NwdParseOptions = {
  maxOutputBytes: NWD_DEFAULT_MAX_OUTPUT_BYTES,
  maxStreams: NWD_DEFAULT_MAX_STREAMS,
  maxDecodeSteps: NWD_DEFAULT_MAX_DECODE_STEPS,
  budget: new NwdParseBudget({ maxOutputBytes: 1024, maxStreams: 2, maxDecodeSteps: 100 })
};
const modelOptions: NwdModelDataOptions = { ...options, coordinateToOrigin: false };
const model: NwdModelData = parseNwd(input, modelOptions);
const alias: NwdModelData = parseNwdToModelData(input);
const stats: number = model.stats.skippedNonTriangles;
const count: number = model.stats.elements + model.stats.geometries + model.stats.parts + model.stats.triangles;
const [guid, ifcClass]: [string, string] = model.elements[0];
const geometry: NwdModelGeometry = model.geometries[0];
const verts: Float32Array = geometry.verts;
const inds: Uint32Array = geometry.inds;
const geometryMode: 'lines' | 'points' | 'text' | undefined = geometry.mode;
const part: NwdModelPart = model.parts[0];
const matrix: Float32Array = part.matrix;
const rgba: number = part.rgba;
const meta: NwdElementMeta | undefined = model.extraMeta[guid];
const labels: string[] | undefined = meta?.nwdLabels;
const psets: Record<string, string> | undefined = meta?.psets;
const coordination: number[] | null = model.coordinationMatrix;

const source: ModelSource = new ModelSource(0, () => new Uint8Array(0));
const subpathSource: SubpathModelSource = new SubpathModelSource(0, () => new Uint8Array(0));
const subpathResult: 'nwd' | 'nwf' | 'nwc' | '' = subpathFormat('plant.nwd');
const isSource: boolean = isModelSource(source);
const wrapped = workerSource<Uint8Array>(input);
const bytesOrSource: ModelSource | Uint8Array = wrapped;
const sourceLength: number = source.windowSize + source.byteLength + source.length;
const local: number = source.window(0, 4);
const word: number = source.getUint32(0);
const float: number = source.getFloat32(0);
const byte: number | undefined = source.at(0);
const slice: Uint8Array = source.subarray(0, 0);

const flags: boolean = isNavisworksBytes(input);
const format: 'nwd' | 'nwf' | 'nwc' | '' = navisworksFormatFromName('plant.nwd');
const extMatch: boolean = NAVISWORKS_EXT_RE.test('plant.nwd');
const cacheVersion: number = NAVISWORKS_MESH_CACHE_VERSION;

const container: NwdContainer = readNwdContainer(input);
const firstStream: NwdStream | undefined = container.streams[0];
const streamData: Uint8Array | undefined = firstStream?.data;
const segments: NwdModelSegments | null = locateModelSegments(container);
const directory: NwdDirectory | null = segments ? segments.directory : null;
const entries = directory ? directory.entries : [];
const entryName: string | undefined = entries[0]?.name;
const parsedDirectory: NwdDirectory | null = parseDbCacheDirectory(input);
const slowDirectory: NwdDirectory | null = readNwdDirectory(input, options);
const footer: NwdDirectory | null = footerDirectory(input, options);

let guids: Uint8Array[] = [];
if (segments?.guidStore) guids = readGuidStore(segments.guidStore.data);
const globalId: string = guidToIfcGlobalId(new Uint8Array(16));
const synthetic: string = syntheticIfcGuid('name', 1);
const syntheticWithoutId: string = syntheticIfcGuid('name');

const nodes: NwdHierarchyNode[] = readHierarchy(input, { rootName: 'Model', guids });
const node: NwdHierarchyNode = nodes[0];
const child: NwdHierarchyNode | null = node.children[0] ?? null;
const nodeParent: NwdHierarchyNode | null = node.parent;
const elementGuid: Uint8Array | null = node.elementGuid;
const nodeGlobalId: string | null = node.ifcGlobalId;
let emitted: NwdHierarchyEmitResult = readHierarchy(input, {
  captureProperties: true,
  emit: (occurrence: NwdHierarchyEmitNode) => {
    const parent: number = occurrence.parent;
    const depth: number = occurrence.depth;
    const refs: number | number[] | undefined = occurrence.propertyRefs;
    void [parent, depth, refs];
  }
});
const plainEmitResult: NwdHierarchyNode[] = readHierarchy(input, { rootName: 'Model' });
const tabsMap: Map<number, NwdPropertyTab> = readNwdPropertyChunk(input, 1, [0]);
const tab: NwdPropertyTab | undefined = tabsMap.get(0);
const tabValue: string | number | null | undefined = tab?.properties[0]?.value;

let fragments: NwdFragment[] = [];
let shared: SharedNodeTable | null = null;
let records: Array<NwdGeometryRecord | null> = [];
if (segments) {
  if (segments.sharedNodes) shared = new SharedNodeTable(segments.sharedNodes.data);
  if (segments.fragments) fragments = readFragments(segments.fragments.data, shared);
  if (segments.toc) records = readGeometrySegment(segments.chunks, segments.toc.data);
}
const fragment: NwdFragment | undefined = fragments[0];
const fragmentMatrix = fragment?.matrix;
const firstRecord: NwdGeometryRecord | null | undefined = records[0];
const parsedRecord: NwdGeometryRecord | NwdGeometrySummary = parseGeometryRecord(input, 16);
const summary: NwdGeometryRecord | NwdGeometrySummary = parseGeometryRecord(input, 8, { summary: true, render: false });
if (firstRecord) {
  const rendered: NwdModelGeometry = buildNwdRenderGeometry(firstRecord, null);
  const rawVertices: number[][] | Float32Array = firstRecord.vertices;
  const rawIndices: number[] | Uint32Array = firstRecord.indices;
  const normals: number[][] | null = firstRecord.normals;
  void [rendered, rawVertices, rawIndices, normals];
}

const cursor = new Cursor(input, 0);
const remaining: number = cursor.remaining;
const tokens: number[] = decodeTokens(cursor, 1, 1, false);
const packed: number[] = decodePacked(cursor, 1, 8);
const palette: number[] = decodePaletteEntry(1, 2, 3, 8);
const reader = new LcObjectReader(input, 'segment');
const nextId: number = reader.next;
const pointerValue: number | null = reader.pointer([54], () => 1);
skipDoubles(reader, 2);
const material: number = readNwdMaterial(reader);
const appearance: number = readNwdAppearance(reader, () => 1, shared);
const dropped: { dropped: true } = readMaterialJson(reader);
const affine = readNwdAffinePose(reader, () => [0, 0, 0]);
const rowMajor: number[] = affinePoseToRowMajor(affine.basis, affine.translation, 1);
const determinant: number = rowMajorDeterminant(rowMajor);
const quaternion: number[] = quaternionMatrix([0, 0, 0, 1]);
const yup: Float32Array = zupMatrixToYup(rowMajor);
const partition: NwdPartitionHeader = readPartitionHeader(input);
const sourcePath: string | null = partition.sourcePath;
const loader: string = partition.loaderPlugin;
appendNwdText(meta ?? { ifcClass: '', name: '', tag: '', objectType: '', description: '', storey: '', system: '', psets: {} }, 'text');

const estimate: NwdComplexityEstimate | null = estimateNwdComplexity(input);
const estimateError: Error | null = nwdComplexityError(estimate);
const revision: NwdRevisionElement[] = extractNwdRevisionElements(input);
const inflated: NwdInflateResult = inflateZlib(input, 0, options);
const limit = new NwdLimitError('maxOutputBytes', 1, 2);
const limitName: string = limit.limitName;
const actual: number = limit.actual;
const limitCode: 'NWD_LIMIT_EXCEEDED' = limit.code;

void [stats, count, ifcClass, verts, inds, geometryMode, matrix, rgba, labels, psets, coordination, subpathSource, subpathResult,
  isSource, bytesOrSource, sourceLength, local, word, float, byte, slice, flags, format, extMatch,
  cacheVersion, streamData, entries, entryName, parsedDirectory, slowDirectory, footer, globalId,
  synthetic, syntheticWithoutId, child, nodeParent, elementGuid, nodeGlobalId, emitted,
  plainEmitResult, tabValue, fragmentMatrix, parsedRecord, summary, remaining, tokens, packed,
  palette, nextId, pointerValue, material, appearance, dropped, affine, determinant, quaternion,
  yup, sourcePath, loader, estimateError, revision, inflated, limitName, actual, limitCode];
