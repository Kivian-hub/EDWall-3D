import { sha256Hex } from '../sha256.mjs';
import { columnLetter, excelFields, tagKey } from '../excel/excel-registry.mjs';

export const valueOriginSchema = `
  CREATE TABLE IF NOT EXISTS excel_import_origins (
    table_id INTEGER PRIMARY KEY REFERENCES excel_tables(id) ON DELETE CASCADE,
    signature TEXT NOT NULL,
    columns_json TEXT NOT NULL,
    stats_json TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS excel_import_signature ON excel_import_origins(signature);
  CREATE TABLE IF NOT EXISTS tag_value_choices (
    tag_code TEXT NOT NULL COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE,
    field_key TEXT NOT NULL,
    table_id INTEGER REFERENCES excel_tables(id) ON DELETE SET NULL,
    row_number INTEGER,
    source_kind TEXT NOT NULL,
    PRIMARY KEY(tag_code,field_key)
  ) STRICT;`;

export const attributeKey = label => 'extra:' + tagKey(label);
const displayField = value => typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : String(value ?? '').trim();
const present = value => value != null && (typeof value !== 'string' || Boolean(value.trim()));

export function registrySignature(input) {
  // A replay of a previously trimmed source would return the wrong tag links.
  const padded = Number.isInteger(input.tagColumn) && input.rows.some(row => {
    const cell = row[input.tagColumn];
    return typeof cell === 'string' && cell.trim() !== cell && cell.trim() !== '';
  });
  return sha256Hex(JSON.stringify([input.source, input.sheet, input.workbookId ?? null, input.headerRow, input.tagColumn,
    input.headers, input.headers.map((_, i) => input.mapping?.[i] ?? 'extra'), Boolean(input.allowPartial),
    input.rows, input.otherSheets ?? [], ...(input.tagIdentity === 'exact' ? ['exact'] : []),
    ...(padded ? ['preserve-tag-spaces'] : [])]));
}

export function valueOriginQueries(db) {
  const addImport = db.prepare('INSERT INTO excel_import_origins VALUES (?,?,?,?)');
  const existing = db.prepare(`SELECT o.table_id AS tableId, t.set_id AS setId, o.stats_json AS stats
    FROM excel_import_origins o JOIN excel_tables t ON t.id=o.table_id
    WHERE o.signature=? ORDER BY o.table_id DESC LIMIT 1`);
  const setChoice = db.prepare(`INSERT INTO tag_value_choices VALUES (?,?,?,?,?)
    ON CONFLICT(tag_code,field_key) DO UPDATE SET table_id=excluded.table_id, row_number=excluded.row_number, source_kind=excluded.source_kind`);
  const choices = db.prepare('SELECT field_key, table_id, row_number, source_kind FROM tag_value_choices WHERE tag_code=?');
  const sheets = db.prepare(`SELECT DISTINCT t.id, t.source_file AS file, t.sheet_name AS sheet,
    t.imported_at AS importedAt, t.columns_json AS original, o.columns_json AS mapping, o.signature
    FROM excel_table_rows r JOIN excel_tables t ON t.id=r.table_id LEFT JOIN excel_import_origins o ON o.table_id=t.id
    WHERE r.tag_code=? ORDER BY t.id DESC`);
  const rows = db.prepare('SELECT row_number AS row, cells_json FROM excel_table_rows WHERE table_id=? AND tag_code=? ORDER BY row_number');
  const tagValues = db.prepare('SELECT excel_attributes_json AS attrs,display_name AS displayName,module,category,pbs,discipline,storey FROM tags WHERE code=?');
  const updateExtra = db.prepare('UPDATE tags SET excel_attributes_json=? WHERE code=?');
  const mapped = new Map(Object.keys(excelFields).map(key=>[key,db.prepare(
    'UPDATE tags SET '+(key==='displayName'?'display_name':key)+'=? WHERE code=?')]));
  function assign(code,key,value,label) {
    if (mapped.has(key)) mapped.get(key).run(displayField(value),code);
    else if (key.startsWith('extra:')) {
      const attrs = JSON.parse(tagValues.get(code).attrs);
      const attr=attrs.find(a=>attributeKey(a.label)===key);
      if (attr) attr.value=value;
      else attrs.push({label,value});
      updateExtra.run(JSON.stringify(attrs),code);
    }
  }
  function conflict(code,key,label){
    const previous=tagValues.get(code);
    const before=mapped.has(key)?previous[key]:JSON.parse(previous.attrs).find(a=>attributeKey(a.label)===key)?.value;
    if (present(before)) db.prepare("INSERT INTO tag_history(tag_code,field,old_value,new_value,source) VALUES(?,?,?,'','source-review')")
      .run(code,key,displayField(before));
    setChoice.run(code,key,null,null,'conflict');
    assign(code,key,null,label);
  }
  return {
    quarantine(tableId,rowNumber) {
      for(const row of db.prepare('SELECT tag_code,field_key FROM tag_value_choices WHERE table_id=? AND row_number=?').all(tableId,rowNumber))
        conflict(row.tag_code,row.field_key,row.field_key.slice(6));
    },
    detach(ids) {
      for (const row of db.prepare('SELECT tag_code,field_key FROM tag_value_choices WHERE table_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)))
        conflict(row.tag_code,row.field_key,row.field_key.slice(6));
    },
    choose(code,group,cell) {
      assign(code,group.key,cell.value,group.label);
      setChoice.run(code,group.key,cell.tableId,cell.row,'preferred');
    },
    preserve(code,record,registry) {
      const selected=new Map(choices.all(code).map(c=>[c.field_key,c]));
      if (!selected.size) return;
      const tag=tagValues.get(code);
      const attrs=new Map(JSON.parse(tag.attrs).map(a=>[attributeKey(a.label),a.value]));
      record.chosenCells=record.chosenCells.filter(([i])=>{
        const {target,label}=registry.columns[i];
        const key=target==='extra'?attributeKey(label):target;
        const old=selected.get(key);
        if (!old) return true;
        const isExtra=target==='extra';
        const previous=isExtra?attrs.get(key):tag[key];
        const next=isExtra?record.attributes.find(a=>attributeKey(a.label)===key)?.value:record.fields[key];
        if (old.source_kind==='sheet' && previous===next && !record.disputed.has(i)) return true;
        if (old.source_kind==='sheet') conflict(code,key,label);
        if (isExtra) {
          const entry=record.attributes.find(a=>attributeKey(a.label)===key);
          if (entry) entry.value=old.source_kind==='sheet'?null:previous;
        } else delete record.fields[key];
        return false;
      });
    },
    replay(signature) {
      const stored = existing.get(signature);
      return stored && { tableId: stored.tableId, setId: stored.setId, stats: JSON.parse(stored.stats) };
    },
    save(tableId, signature, registry, stats) {
      const fields = registry.columns.map(({ target, label }, i) => ({ target, label, column: columnLetter(i),
        key: target === 'tag' ? 'code' : target === 'extra' ? attributeKey(label) : target }));
      addImport.run(tableId, signature, JSON.stringify(fields.filter(f => f.target !== 'skip')), JSON.stringify(stats));
      for (const { code, chosenCells, disputed } of registry.records) {
        for (const [column, row] of chosenCells) {
          const field=fields[column];
          if (disputed.has(column)) conflict(code,field.key,field.label);
          else setChoice.run(code,field.key,tableId,row,'sheet');
        }
      }
    },
    manual(code, key, mode) { setChoice.run(code, key, null, null, mode); },
    read(tag) {
      if (!tag) return null;
      const byKey = new Map();
      const selected = new Map(choices.all(tag.code).map(c => [c.field_key, c]));
      const attrs = new Map(tag.excelAttributes.map(a => [attributeKey(a.label), a]));
      function field(key, fallback) {
        if (!byKey.has(key)) {
          const extra = attrs.get(key);
          const source = selected.get(key)?.source_kind;
          byKey.set(key, { key, label: extra?.label ?? excelFields[key] ?? fallback,
            current: extra?.value ?? tag[key] ?? null, origin: ['manual','batch','conflict','preferred'].includes(source) ? source : 'unknown', cells: [] });
        }
        return byKey.get(key);
      }
      for (const attr of attrs.values()) field(attributeKey(attr.label), attr.label);
      const signatures = new Set();
      for (const source of sheets.all(tag.code)) {
        if (source.signature && signatures.has(source.signature)) continue;
        if (source.signature) signatures.add(source.signature);
        const original = JSON.parse(source.original);
        const cols = source.mapping ? JSON.parse(source.mapping) : (original.columns ?? original).map(c => ({
          column: c.letter, label: c.label, key: c.isTag ? 'code' : attrs.has(attributeKey(c.label)) ? attributeKey(c.label) : 'legacy:' + c.letter + ':' + c.label
        }));
        let moduleIndex = cols.findIndex(c => c.key === 'module');
        if (source.mapping && moduleIndex === -1) {
          moduleIndex = cols.findIndex(c => c.target === 'extra' && ['МОДУЛЬ','УСТАНОВКА'].includes(tagKey(c.label)));
        }
        for (const entry of rows.all(source.id, tag.code)) {
          const values = JSON.parse(entry.cells_json);
          for (const [i, col] of cols.entries()) {
            const value = values[i];
            if (!present(value) && !source.mapping) continue;
            const group = field(col.key, col.key === 'code' ? 'Код тега' : col.label);
            const choice = selected.get(col.key);
            const applied = choice?.table_id === source.id && choice.row_number === entry.row &&
              (col.target === 'extra' ? (typeof value === 'string' ? value.trim() : value) === group.current
                : displayField(value) === group.current);
            if (applied && choice.source_kind !== 'preferred') group.origin = 'sheet';
            group.cells.push({ value, file: source.file, sheet: source.sheet, row: entry.row, column: col.column,
              heading: col.label, tableId: source.id, at: source.importedAt,
              module: displayField(values[moduleIndex]), applied: Boolean(applied), legacy: !source.mapping });
          }
        }
      }
      const review = db.prepare('SELECT r.source_code AS sourceCode,r.row_number AS row,t.id AS tableId,t.source_file AS file,t.sheet_name AS sheet FROM identity_review r JOIN excel_tables t ON t.id=r.table_id WHERE r.previous_code=?').all(tag.code);
      return { fields: [...byKey.values()], ...(review.length && {review}) };
    }
  };
}
