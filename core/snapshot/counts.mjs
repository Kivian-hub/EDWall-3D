// Snapshot counts come from the frozen snapshot database itself, never from the
// live UI's filtered lists (which can be paged, filtered or temporarily unlinked).
export function readSnapshotCounts(db) {
  const count = (sql, label) => {
    let row;
    try { row = db.prepare(sql).get(); }
    catch (error) { throw new Error('Cannot read snapshot ' + label + ' count: ' + error.message, { cause: error }); }
    const value = Number(row?.count);
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid snapshot ' + label + ' count.');
    return value;
  };
  return {
    tags: count('SELECT count(*) AS count FROM tags', 'tag'),
    documents: count('SELECT count(DISTINCT name) AS count FROM project_documents', 'document'),
    objects: count('SELECT count(*) AS count FROM tag_geometry', 'object')
  };
}
