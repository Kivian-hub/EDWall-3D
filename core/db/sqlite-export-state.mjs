// Cheap state fingerprint used to check that the worker's shadow sql.js
// connection followed every mutation of the main connection. It is not a
// content hash: it catches a missed write/DDL cheaply, while the browser
// tests compare complete exported bytes for the same state.
export const SQLITE_EXPORT_STATE_SQL = `SELECT total_changes() AS totalChanges,
  (SELECT schema_version FROM pragma_schema_version) AS schemaVersion,
  (SELECT page_count FROM pragma_page_count) AS pageCount,
  (SELECT user_version FROM pragma_user_version) AS userVersion`;

export function sameSqliteExportState(left, right) {
  return Boolean(left && right) &&
    left.totalChanges === right.totalChanges &&
    left.schemaVersion === right.schemaVersion &&
    left.pageCount === right.pageCount &&
    left.userVersion === right.userVersion;
}
