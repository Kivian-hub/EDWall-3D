export function readSqliteSheets(db, rowLimit) {
  db.run('PRAGMA query_only=ON');
  db.run('PRAGMA trusted_schema=OFF');
  const tables = db.exec("SELECT name FROM pragma_table_list WHERE schema='main' AND type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
  return (tables[0]?.values ?? []).flatMap(([name]) => {
    const identifier = '"' + name.replaceAll('"', '""') + '"';
    const [result] = db.exec('SELECT * FROM ' + identifier + ' LIMIT ?', [rowLimit + 1]);
    if (!result) return [];
    if (result.values.length > rowLimit) return [{ sheet: name, data: [], overflow: true }];
    return [{ sheet: name, data: [result.columns, ...result.values] }];
  });
}
