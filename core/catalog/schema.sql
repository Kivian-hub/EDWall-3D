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
