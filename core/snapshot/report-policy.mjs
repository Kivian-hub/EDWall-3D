// Threshold for the single-file snapshot report. Large snapshots use the
// hosted bundle (relative viewer-data.json + model paths) instead.
export const SNAPSHOT_SINGLE_FILE_REPORT_LIMIT = 24 * 1024 * 1024;

export function singleFileReportFits(html) {
  if (typeof html !== 'string') throw new TypeError('Snapshot report HTML must be a string.');
  return new TextEncoder().encode(html).byteLength <= SNAPSHOT_SINGLE_FILE_REPORT_LIMIT;
}

export function isReportModelPath(path) {
  return /^models\/[^/\\:]+\.(?:ifc|nwd|nwc|rvm|att)$/i.test(path) && !/[\u0000-\u001f]/.test(path);
}
