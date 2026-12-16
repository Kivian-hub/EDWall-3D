export const baseSchema = `
CREATE TABLE tags (
  code TEXT PRIMARY KEY COLLATE BINARY,
  ifc_name TEXT NOT NULL,
  ifc_class TEXT NOT NULL,
  category TEXT NOT NULL,
  storey TEXT NOT NULL,
  module TEXT NOT NULL,
  pbs TEXT NOT NULL,
  discipline TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json))
) STRICT;

CREATE TABLE tag_geometry (
  global_id TEXT PRIMARY KEY CHECK (length(global_id) = 22),
  tag_code TEXT NOT NULL REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE INDEX tag_geometry_tag ON tag_geometry(tag_code);
`;

export const savedSearchSchema = `
CREATE TABLE saved_searches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  criteria_json TEXT NOT NULL CHECK (json_valid(criteria_json))
) STRICT;
`;

export const tagSetsSchema = `
CREATE TABLE tag_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE tag_set_members (
  set_id INTEGER NOT NULL REFERENCES tag_sets(id) ON DELETE CASCADE,
  tag_code TEXT NOT NULL COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (set_id, tag_code),
  UNIQUE (set_id, position)
) STRICT;

CREATE INDEX tag_set_members_tag ON tag_set_members(tag_code);
`;

export const excelSchema = `
ALTER TABLE tags ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
ALTER TABLE tags ADD COLUMN excel_source TEXT NOT NULL DEFAULT '';
ALTER TABLE tags ADD COLUMN excel_attributes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(excel_attributes_json));
`;

export const excelTablesSchema = `
CREATE TABLE excel_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id INTEGER REFERENCES tag_sets(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  source_file TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  header_row INTEGER NOT NULL CHECK (header_row > 0),
  columns_json TEXT NOT NULL CHECK (json_valid(columns_json)),
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;

CREATE TABLE excel_table_rows (
  table_id INTEGER NOT NULL REFERENCES excel_tables(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  tag_code TEXT COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE SET NULL,
  cells_json TEXT NOT NULL CHECK (json_valid(cells_json)),
  PRIMARY KEY (table_id, row_number)
) STRICT;

CREATE INDEX excel_table_rows_tag ON excel_table_rows(tag_code);
`;

export const workspaceSchema = `
ALTER TABLE tag_sets ADD COLUMN rules_json TEXT;

CREATE TABLE saved_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  state_json TEXT NOT NULL CHECK (json_valid(state_json))
) STRICT;
`;

export const presentationSchema = `
CREATE TABLE model_colors (
  tag_code TEXT PRIMARY KEY COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE,
  color TEXT NOT NULL
) STRICT;

CREATE TABLE presentations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE presentation_steps (
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  view_id INTEGER NOT NULL REFERENCES saved_views(id) ON DELETE CASCADE,
  PRIMARY KEY (presentation_id, position)
) STRICT;

CREATE INDEX presentation_steps_by_view ON presentation_steps(view_id);
`;

export const v7Schema = `
ALTER TABLE tags ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(links_json));
CREATE TABLE IF NOT EXISTS custom_models (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  filename TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
`;

export const v8AttachmentsSchema = `
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('tag', 'decision')),
  entity_id TEXT NOT NULL,
  original_name TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX IF NOT EXISTS attachments_entity ON attachments(entity_type, entity_id);
`;

export const v9PortableSchema = `
CREATE TABLE IF NOT EXISTS link_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ifc_key TEXT NOT NULL,
  registry_key TEXT NOT NULL DEFAULT 'code',
  options_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options_json)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS import_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  source_file TEXT NOT NULL DEFAULT '',
  sheet_name TEXT NOT NULL DEFAULT '',
  header_row INTEGER NOT NULL DEFAULT 1,
  tag_column INTEGER NOT NULL DEFAULT 0,
  mapping_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(mapping_json)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS project_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS tag_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tag_code TEXT NOT NULL COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE,
  field TEXT NOT NULL,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
CREATE INDEX IF NOT EXISTS tag_history_tag ON tag_history(tag_code, id DESC);
`;

export const excelWorkbookSchema = `
CREATE TABLE excel_workbooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contents BLOB NOT NULL
) STRICT;
ALTER TABLE excel_tables ADD COLUMN workbook_id INTEGER REFERENCES excel_workbooks(id) ON DELETE SET NULL;
CREATE TABLE nwd_tag_matches (
  tag_code TEXT PRIMARY KEY COLLATE BINARY REFERENCES tags(code) ON UPDATE CASCADE ON DELETE CASCADE,
  candidates_json TEXT NOT NULL CHECK (json_valid(candidates_json)),
  selected INTEGER,
  candidate_count INTEGER NOT NULL
) STRICT;
`;
