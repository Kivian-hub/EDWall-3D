import { exactTagKey } from './tag-identity.mjs';
import { somaSchema, somaStore } from '../soma/soma-store.mjs';
import { schemaVersion } from './schema-version.mjs';
import { isPortalPath } from '../../server/local-policy.mjs';
import {
  baseSchema, tagSetsSchema, excelSchema, excelTablesSchema,
  workspaceSchema, presentationSchema, v7Schema, v8AttachmentsSchema, v9PortableSchema, savedSearchSchema, excelWorkbookSchema
} from './schemas.mjs';
import { migrateIdentity,migrateSources } from './identity-migration.mjs';
import { migrateParentMetadata } from './parent-migration.mjs';
import { migrateDocumentModel } from '../documents/document-model-migration.mjs';
import { TagSetError, tagSetQueries } from './tag-sets.mjs';
import { excelImporter } from '../excel/excel-import.mjs';
import { attributeKey, valueOriginQueries, valueOriginSchema } from './value-origins.mjs';
import { fold, statusFromAttributes, tagSearchQueries } from './tag-search.mjs';
import { excelTableQueries, repairRegistryWorkbookCompanions } from '../excel/excel-tables.mjs';
import { datasetQueries, datasetSchema } from '../dataset/dataset-store.mjs';
import { documentQueries, documentSchema, migrateDocumentBlobs } from '../documents/document-index.mjs';
import { nwdTagMatchQueries, pruneMismatchedNwdCodes, reviewLegacyNwdSelections, reviewLegacyTagIdentity } from '../nwd/nwd-tag-matches.mjs';
import { nwdRevisionSchema, nwdRevisionStore } from '../nwd/nwd-revision-store.mjs';
import { savedViewQueries } from './saved-views.mjs';
import { savedSearchQueries } from './saved-searches.mjs';
import { modelColorQueries } from '../ifc/model-colors.mjs';
import { presentationQueries } from './presentations.mjs';
import { exportAuditWorkbookBytes, exportTagsWorkbookBytes } from '../excel/excel-export.mjs';

function migrate(db, seedData) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version === 0) {
      db.exec(baseSchema);
      if (seedData && Array.isArray(seedData.tags) && seedData.tags.length) {
        const classes = seedData.classes || {};
        const scanProperties = seedData.scanProperties || {};
        const insertTag = db.prepare('INSERT INTO tags VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        const insertGeometry = db.prepare('INSERT INTO tag_geometry (global_id, tag_code) VALUES (?, ?)');
        for (const row of seedData.tags) {
          const [category, pbs, discipline] = classes[row.ifc_class]
            ?? [row.ifc_class, 'Прочие системы', 'Прочее'];
          insertTag.run(
            row.tag, row.ifc_name, row.ifc_class, category, row.storey,
            'Техническое помещение', pbs, discipline,
            JSON.stringify(scanProperties[row.global_id] ?? {})
          );
          if (row.global_id) insertGeometry.run(row.global_id, row.tag);
        }
      }
    }
    if (version < 2) db.exec(tagSetsSchema);
    if (version < 3) db.exec(excelSchema);
    if (version < 4) db.exec(excelTablesSchema);
    if (version < 5) db.exec(workspaceSchema);
    if (version < 6) db.exec(presentationSchema);
    if (version < 7) {
      db.exec(v7Schema);
      db.exec('PRAGMA user_version = 7');
    }
    if (version < 8) {
      const cols = new Set(db.prepare('PRAGMA table_info(custom_models)').all().map((c) => c.name));
      if (!cols.has('size_bytes')) db.exec("ALTER TABLE custom_models ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0");
      if (!cols.has('mesh_filename')) db.exec("ALTER TABLE custom_models ADD COLUMN mesh_filename TEXT NOT NULL DEFAULT ''");
      if (!cols.has('mesh_size_bytes')) db.exec("ALTER TABLE custom_models ADD COLUMN mesh_size_bytes INTEGER NOT NULL DEFAULT 0");
      if (!cols.has('mesh_status')) db.exec("ALTER TABLE custom_models ADD COLUMN mesh_status TEXT NOT NULL DEFAULT 'pending'");
      if (!cols.has('mesh_error')) db.exec("ALTER TABLE custom_models ADD COLUMN mesh_error TEXT NOT NULL DEFAULT ''");
      if (!cols.has('element_count')) db.exec("ALTER TABLE custom_models ADD COLUMN element_count INTEGER NOT NULL DEFAULT 0");
      if (!cols.has('triangle_count')) db.exec("ALTER TABLE custom_models ADD COLUMN triangle_count INTEGER NOT NULL DEFAULT 0");
      db.exec(v8AttachmentsSchema);
      db.exec('PRAGMA user_version = 8');
    }
    if (version < 9) {
      db.exec(v9PortableSchema);
      db.exec('PRAGMA user_version = 9');
    }
    if (version < 10) {
      const cols = new Set(db.prepare('PRAGMA table_info(custom_models)').all().map((c) => c.name));
      if (!cols.has('att_filename')) db.exec("ALTER TABLE custom_models ADD COLUMN att_filename TEXT NOT NULL DEFAULT ''");
      if (!cols.has('att_size_bytes')) db.exec("ALTER TABLE custom_models ADD COLUMN att_size_bytes INTEGER NOT NULL DEFAULT 0");
      db.exec('PRAGMA user_version = 10');
    }
    if (version < 11) {
      db.exec("ALTER TABLE tag_sets ADD COLUMN nwd_nodes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(nwd_nodes_json))");
      db.exec('PRAGMA user_version = 11');
    }
    if (version < 12) {
      db.exec(savedSearchSchema);
      db.exec('PRAGMA user_version = 12');
    }
    if (version < 13) {
      db.exec(excelWorkbookSchema);
      db.exec('PRAGMA user_version = 13');
    }
    if (version < 14) {
      pruneMismatchedNwdCodes(db);
      db.exec('PRAGMA user_version = 14');
    }
    if (version < 15) {
      db.exec(nwdRevisionSchema);
      reviewLegacyNwdSelections(db);
      db.exec('PRAGMA user_version = 15');
    }
    if (version < 16) {
      db.exec(valueOriginSchema);
      db.exec('PRAGMA user_version = 16');
    }
    if (version < 17) {
      db.exec(datasetSchema);
      db.exec('PRAGMA user_version = 17');
    }
    if (version < 18) {
      repairRegistryWorkbookCompanions(db);
      db.exec('PRAGMA user_version = 18');
    }
    if (version < 19) {
      reviewLegacyTagIdentity(db);
      db.exec('PRAGMA user_version = 19');
    }
    if (version < 20) {
      db.exec(documentSchema);
      db.exec('PRAGMA user_version = 20');
    }
    if (version < 21) migrateIdentity(db);
    if (version < 22) migrateSources(db);
    if (version < 23) db.exec(`
      CREATE TABLE IF NOT EXISTS tag_set_geometry (
        set_id INTEGER PRIMARY KEY REFERENCES tag_sets(id) ON DELETE CASCADE,
        ids TEXT NOT NULL CHECK (json_valid(ids))
      ) STRICT;
      PRAGMA user_version=23;`);
    if (version < 24) {
      db.exec(somaSchema);
      db.exec('PRAGMA user_version=24');
    }
    if (version < 25) migrateParentMetadata(db);
    if (version < 26) migrateDocumentModel(db);
    // Optional, additive side table. Older catalogs retain their original document rows.
    db.exec('CREATE TABLE IF NOT EXISTS document_link_register (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT');
    db.exec('CREATE TABLE IF NOT EXISTS document_pdf_review (id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL CHECK(json_valid(payload))) STRICT');
    if (version > schemaVersion) throw new Error('Откройте проект в более новой версии EDWall-3D.');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

const summary = `
  SELECT code, excel_attributes_json, ifc_name AS ifcName, ifc_class AS ifcClass, display_name AS displayName, category,
         storey, module, pbs, discipline,
         COALESCE(json_extract(attributes_json, '$.nwd_branch'), json_extract(attributes_json, '$."Ветка NWD"')) AS nwdBranch,
         COALESCE(json_extract(attributes_json, '$.nwd_object_name'), json_extract(attributes_json, '$."Имя объекта в NWD"')) AS nwdName,
         COALESCE(json_extract(attributes_json, '$.nwd_branch_count'), json_extract(attributes_json, '$."Объектов в ветке"')) AS nwdExpected,
         (SELECT json_group_array(global_id) FROM tag_geometry WHERE tag_code = tags.code) AS geometryIds
    FROM tags`;

const decodeSummary = ({ excel_attributes_json, geometryIds, nwdBranch, nwdName, nwdExpected, ...row }) => ({
  ...row,
  ...(typeof nwdBranch === 'string' && nwdBranch.trim() ? {
    nwdBranch, nwdName: typeof nwdName === 'string' ? nwdName : '',
    ...(Number.isInteger(nwdExpected) && { nwdExpected })
  } : {}),
  geometryIds: JSON.parse(geometryIds || '[]').filter(Boolean),
  status: statusFromAttributes(JSON.parse(excel_attributes_json || '[]'))
});

const validGuid = (id) => typeof id === 'string' && /^[0-9A-Za-z_$]{22}$/.test(id.trim());
const statusKeys = new Set(['статус', 'состояние', 'готовность', 'статус готовности', 'status', 'state']);

function cleanLinks(raw) {
  if (!Array.isArray(raw) || raw.length > 25) throw new TagSetError(400, 'Некорректный список ссылок.');
  return raw.map((item) => {
    const label = typeof item?.label === 'string' ? item.label.trim().slice(0, 120) : '';
    const url = typeof item?.url === 'string' ? item.url.trim().slice(0, 500) : '';
    if (!label || !url) throw new TagSetError(400, 'Укажите название и адрес ссылки.');
    if (!isPortalPath(url)) {
      throw new TagSetError(400, 'Разрешён только путь внутри EDWall-3D, например /api/attachments/1/file.');
    }
    return { label, url };
  });
}

function setStatusInExcelAttributes(excelAttributes, nextStatus) {
  const copy = [...excelAttributes];
  const idx = copy.findIndex((a) => statusKeys.has(fold(a.label)));
  if (idx >= 0) {
    if (nextStatus) copy[idx] = { ...copy[idx], value: nextStatus };
    else copy.splice(idx, 1);
  } else if (nextStatus) {
    copy.push({ label: 'Статус', value: nextStatus });
  }
  return copy;
}

const modelSelectCols = `
  id, name, filename, uploaded_at AS uploadedAt,
  size_bytes AS sizeBytes, mesh_filename AS meshFilename, mesh_size_bytes AS meshSizeBytes,
  mesh_status AS meshStatus, mesh_error AS meshError,
  element_count AS elementCount, triangle_count AS triangleCount,
  att_filename AS attFilename, att_size_bytes AS attSizeBytes
`;

export function createCatalog(db, { seedData = null, documentBlobStore = null } = {}) {
  try {
    db.exec('PRAGMA foreign_keys = ON');
    if (db.isNode) db.exec('PRAGMA journal_mode = WAL');
    migrate(db, seedData);
    if (documentBlobStore) migrateDocumentBlobs(db, documentBlobStore);
    const nwdRevisions = nwdRevisionStore(db);

    const list = db.prepare(summary + ' ORDER BY code');
    const byCode = db.prepare(summary + ' WHERE code = ?');
    const one = db.prepare(summary.replace('SELECT code',
      'SELECT attributes_json, excel_source, links_json, code') + ' WHERE code = ?');
    const reverse = db.prepare('SELECT tag_code AS code FROM tag_geometry WHERE global_id = ?');
    const importIfcTag = db.prepare(`
      INSERT INTO tags (code, display_name, ifc_name, ifc_class, category, storey, module, pbs, discipline, attributes_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?)
      ON CONFLICT(code) DO UPDATE SET attributes_json = json_patch(excluded.attributes_json, tags.attributes_json),
        module = CASE WHEN tags.module = '' AND coalesce(tags.excel_source,'') = '' THEN excluded.module ELSE tags.module END,
        discipline = CASE WHEN tags.discipline = '' AND coalesce(tags.excel_source,'') = '' THEN excluded.discipline ELSE tags.discipline END
    `);
    const importIfcGeometry = db.prepare('INSERT OR IGNORE INTO tag_geometry (global_id, tag_code) VALUES (?, ?)');
    const updateTagStmt = db.prepare(`
      UPDATE tags SET display_name = ?, category = ?, module = ?, pbs = ?, discipline = ?, storey = ?,
                      excel_attributes_json = ?, links_json = ?
       WHERE code = ?
    `);
    const deleteGeom = db.prepare('DELETE FROM tag_geometry WHERE global_id = ?');
    const deleteGeomByTag = db.prepare('DELETE FROM tag_geometry WHERE tag_code = ?');
    const insertGeom = db.prepare('INSERT OR REPLACE INTO tag_geometry (global_id, tag_code) VALUES (?, ?)');
    const listModels = db.prepare(`SELECT ${modelSelectCols} FROM custom_models ORDER BY id DESC`);
    const findModel = db.prepare(`SELECT ${modelSelectCols} FROM custom_models WHERE id = ?`);
    const insertModel = db.prepare(
      `INSERT INTO custom_models (name, filename, size_bytes, mesh_status) VALUES (?, ?, ?, 'pending') RETURNING ${modelSelectCols}`
    );
    const updateModelMesh = db.prepare(`
      UPDATE custom_models
         SET mesh_filename = ?, mesh_size_bytes = ?, mesh_status = ?, mesh_error = ?,
             element_count = ?, triangle_count = ?
       WHERE id = ?
    `);
    const updateModelAtt = db.prepare(`
      UPDATE custom_models
         SET att_filename = ?, att_size_bytes = ?
       WHERE id = ?
    `);
    const removeModel = db.prepare('DELETE FROM custom_models WHERE id = ?');

    const listAttachmentsStmt = db.prepare(`
      SELECT id, entity_type AS entityType, entity_id AS entityId, original_name AS originalName,
             filename, mime_type AS mimeType, size_bytes AS sizeBytes, uploaded_at AS uploadedAt
        FROM attachments
       WHERE entity_type = ? AND entity_id = ?
       ORDER BY id DESC
    `);
    const listAllAttachmentsStmt = db.prepare(`
      SELECT id, entity_type AS entityType, entity_id AS entityId, original_name AS originalName,
             filename, mime_type AS mimeType, size_bytes AS sizeBytes, uploaded_at AS uploadedAt
        FROM attachments
       ORDER BY id DESC
    `);
    const findAttachmentStmt = db.prepare(`
      SELECT id, entity_type AS entityType, entity_id AS entityId, original_name AS originalName,
             filename, mime_type AS mimeType, size_bytes AS sizeBytes, uploaded_at AS uploadedAt
        FROM attachments
       WHERE id = ?
    `);
    const insertAttachmentStmt = db.prepare(`
      INSERT INTO attachments (entity_type, entity_id, original_name, filename, mime_type, size_bytes)
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id, entity_type AS entityType, entity_id AS entityId, original_name AS originalName,
                filename, mime_type AS mimeType, size_bytes AS sizeBytes, uploaded_at AS uploadedAt
    `);
    const removeAttachmentStmt = db.prepare('DELETE FROM attachments WHERE id = ?');

    // v9 tables: history, link rules, import profiles, project settings
    const insertHistoryStmt = db.prepare(`
      INSERT INTO tag_history (tag_code, field, old_value, new_value, source)
      VALUES (?, ?, ?, ?, ?)
    `);
    const listHistoryStmt = db.prepare(`
      SELECT id, tag_code AS tagCode, field, old_value AS oldValue, new_value AS newValue,
             source, changed_at AS changedAt
        FROM tag_history
       WHERE tag_code = ?
       ORDER BY id DESC
       LIMIT 50
    `);

    const listLinkRulesStmt = db.prepare(`
      SELECT id, name, ifc_key AS ifcKey, registry_key AS registryKey, options_json AS optionsJson, updated_at AS updatedAt
        FROM link_rules ORDER BY id DESC
    `);
    const insertLinkRuleStmt = db.prepare(`
      INSERT INTO link_rules (name, ifc_key, registry_key, options_json)
      VALUES (?, ?, ?, ?)
      RETURNING id, name, ifc_key AS ifcKey, registry_key AS registryKey, options_json AS optionsJson, updated_at AS updatedAt
    `);
    const updateLinkRuleStmt = db.prepare(`
      UPDATE link_rules SET name = ?, ifc_key = ?, registry_key = ?, options_json = ?, updated_at = datetime('now')
       WHERE id = ?
      RETURNING id, name, ifc_key AS ifcKey, registry_key AS registryKey, options_json AS optionsJson, updated_at AS updatedAt
    `);
    const deleteLinkRuleStmt = db.prepare('DELETE FROM link_rules WHERE id = ?');

    const listProfilesStmt = db.prepare(`
      SELECT id, name, source_file AS sourceFile, sheet_name AS sheetName, header_row AS headerRow,
             tag_column AS tagColumn, mapping_json AS mappingJson, updated_at AS updatedAt
        FROM import_profiles ORDER BY name_key
    `);
    const findProfileByNameStmt = db.prepare('SELECT id FROM import_profiles WHERE name_key = ?');
    const insertProfileStmt = db.prepare(`
      INSERT INTO import_profiles (name, name_key, source_file, sheet_name, header_row, tag_column, mapping_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING id, name, source_file AS sourceFile, sheet_name AS sheetName, header_row AS headerRow,
                tag_column AS tagColumn, mapping_json AS mappingJson, updated_at AS updatedAt
    `);
    const updateProfileStmt = db.prepare(`
      UPDATE import_profiles
         SET name = ?, name_key = ?, source_file = ?, sheet_name = ?, header_row = ?,
             tag_column = ?, mapping_json = ?, updated_at = datetime('now')
       WHERE id = ?
      RETURNING id, name, source_file AS sourceFile, sheet_name AS sheetName, header_row AS headerRow,
                tag_column AS tagColumn, mapping_json AS mappingJson, updated_at AS updatedAt
    `);
    const deleteProfileStmt = db.prepare('DELETE FROM import_profiles WHERE id = ?');

    const getSettingStmt = db.prepare('SELECT value_json AS valueJson FROM project_settings WHERE key = ?');
    const setSettingStmt = db.prepare(`
      INSERT INTO project_settings (key, value_json, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')
    `);
    const allSettingsStmt = db.prepare('SELECT key, value_json AS valueJson FROM project_settings');

    const search = tagSearchQueries(db);
    const tagSets = tagSetQueries(db, search.rules);
    const datasets = datasetQueries(db, (id, options, coverage) => excelTables.selectSourceRows(id, options, coverage));
    const documents = documentQueries(db, { blobStore: documentBlobStore });
    const origins = valueOriginQueries(db);
    const excelTables = excelTableQueries(db, ids=>{
      datasets.removeSources(ids);
      origins.detach(ids);
    });
    const importExcel = excelImporter(db, tagSets, excelTables, origins, documents);

    function recordChanges(code, before, after, source, previousAttributes, nextAttributes) {
      const previous = JSON.parse(previousAttributes);
      const currentValues = new Map(nextAttributes.map(a => [attributeKey(a.label), a.value]));
      const previousValues = new Map(previous.map(a => [attributeKey(a.label), a.value]));
      for (const key of new Set([...previousValues.keys(), ...currentValues.keys()])) {
        if (previousValues.get(key) !== currentValues.get(key)) origins.manual(code, key, source);
      }
      const tracked = ['displayName', 'category', 'module', 'pbs', 'discipline', 'storey', 'status'];
      for (const field of tracked) {
        const prev = String(before[field] ?? '');
        const next = String(after[field] ?? '');
        if (prev !== next) {
          insertHistoryStmt.run(code, field, prev, next, source);
          if (field !== 'status') origins.manual(code, field, source);
        }
      }
    }

    function readTag(code) {
      const row = one.get(code);
      if (!row) return null;
      const { attributes_json, excel_source, links_json, ...columns } = row;
      return {
        ...decodeSummary(columns),
        attributes: JSON.parse(attributes_json || '{}'),
        excelAttributes: JSON.parse(columns.excel_attributes_json || '[]'),
        excelSource: excel_source,
        links: JSON.parse(links_json || '[]'),
        attachments: listAttachmentsStmt.all('tag', columns.code),
        history: listHistoryStmt.all(columns.code)
      };
    }

    const decodeRule = (r) => r ? { ...r, options: JSON.parse(r.optionsJson || '{}') } : null;
    const decodeProfile = (p) => p ? { ...p, mapping: JSON.parse(p.mappingJson || '{}') } : null;

    return {
      db,
      datasets,
      documents,
      tags: () => {
        const bindings = nwdRevisions.bindings();
        return list.all().map(decodeSummary).map(tag => bindings.has(tag.code) ? {...tag,nwdBindings:bindings.get(tag.code)} : tag);
      },
      nwdRevisions,
      tag: readTag,
      valueOrigins: code => origins.read(readTag(code)),
      chooseValue(code, choice) {
        const group = origins.read(readTag(code))?.fields.find(f=>f.key===choice?.key);
        const cell = group?.cells.find(c=>c.tableId===choice.tableId && c.row===choice.row && !c.legacy);
        if (!cell || group.key==='code' || cell.value == null) throw new TagSetError(400,'Выберите исходную ячейку поля.');
        db.exec('BEGIN IMMEDIATE');
        try {
          origins.choose(code,group,cell);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return readTag(code);
      },
      updateTag(code, patch) {
        const current = one.get(code);
        if (!current) throw new TagSetError(404, 'Тег не найден.');
        const beforeSummary = decodeSummary(current);
        const cleanStr = (val, fallback, max = 200) =>
          val === undefined ? fallback : (typeof val === 'string' ? val.trim().slice(0, max) : fallback);
        const displayName = cleanStr(patch?.displayName, current.displayName, 200);
        const category = cleanStr(patch?.category, current.category, 120) || current.category;
        const module = cleanStr(patch?.module, current.module, 120);
        const pbs = cleanStr(patch?.pbs, current.pbs, 120);
        const discipline = cleanStr(patch?.discipline, current.discipline, 120);
        const storey = cleanStr(patch?.storey, current.storey, 120);
        let excelAttributes = JSON.parse(current.excel_attributes_json || '[]');
        if (patch?.status !== undefined) {
          const nextStatus = typeof patch.status === 'string' ? patch.status.trim().slice(0, 120) : '';
          excelAttributes = setStatusInExcelAttributes(excelAttributes, nextStatus);
        }
        const links = patch?.links !== undefined ? cleanLinks(patch.links) : JSON.parse(current.links_json || '[]');
        updateTagStmt.run(
          displayName, category, module, pbs, discipline, storey,
          JSON.stringify(excelAttributes), JSON.stringify(links), current.code
        );
        const nextStatus = statusFromAttributes(excelAttributes);
        recordChanges(current.code, beforeSummary, {
          displayName, category, module, pbs, discipline, storey, status: nextStatus
        }, 'manual', current.excel_attributes_json, excelAttributes);
        return readTag(current.code);
      },
      batchUpdateTags(codes, patch) {
        if (!Array.isArray(codes) || !codes.length || codes.length > 5000) {
          throw new TagSetError(400, 'Укажите от 1 до 5000 тегов для массового обновления.');
        }
        if (!patch || typeof patch !== 'object') {
          throw new TagSetError(400, 'Укажите поля для обновления.');
        }
        const unique = [...new Set(codes.filter((c) => typeof c === 'string' && c.trim()).map(exactTagKey))];
        if (!unique.length) throw new TagSetError(400, 'Список тегов пуст.');
        const fields = ['category', 'module', 'pbs', 'discipline', 'storey', 'status'];
        const hasAny = fields.some((f) => patch[f] !== undefined);
        if (!hasAny) throw new TagSetError(400, 'Не выбрано ни одного поля для изменения.');

        const updatedCodes = [];
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const code of unique) {
            const current = one.get(code);
            if (!current) continue;
            const beforeSummary = decodeSummary(current);
            const pick = (key, cur) => patch[key] === undefined ? cur : String(patch[key] ?? '').trim().slice(0, 120);
            const category = pick('category', current.category) || current.category;
            const module = pick('module', current.module);
            const pbs = pick('pbs', current.pbs);
            const discipline = pick('discipline', current.discipline);
            const storey = pick('storey', current.storey);
            let excelAttributes = JSON.parse(current.excel_attributes_json || '[]');
            if (patch.status !== undefined) {
              const nextStatus = String(patch.status ?? '').trim().slice(0, 120);
              excelAttributes = setStatusInExcelAttributes(excelAttributes, nextStatus);
            }
            updateTagStmt.run(
              current.displayName, category, module, pbs, discipline, storey,
              JSON.stringify(excelAttributes), current.links_json || '[]', current.code
            );
            recordChanges(current.code, beforeSummary, {
              displayName: current.displayName, category, module, pbs, discipline, storey,
              status: statusFromAttributes(excelAttributes)
            }, 'batch', current.excel_attributes_json, excelAttributes);
            updatedCodes.push(current.code);
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return { updated: updatedCodes.length, codes: updatedCodes };
      },
      linkGeometry(code, globalId) {
        const current = one.get(code);
        if (!current) throw new TagSetError(404, 'Тег не найден.');
        if (!validGuid(globalId)) throw new TagSetError(400, 'Некорректный GlobalId (требуется 22 символа IFC).');
        const guid = globalId.trim();
        insertGeom.run(guid, current.code);
        return readTag(current.code);
      },
      unlinkGeometry(globalId) {
        if (!validGuid(globalId)) throw new TagSetError(400, 'Некорректный GlobalId.');
        const guid = globalId.trim();
        const prev = reverse.get(guid);
        deleteGeom.run(guid);
        return { globalId: guid, previousCode: prev?.code ?? null };
      },
      applyGeometryLinks(links, { replaceExisting = false } = {}) {
        if (!Array.isArray(links) || !links.length || links.length > 50000) {
          throw new TagSetError(400, 'Укажите список связей для применения.');
        }
        db.exec('BEGIN IMMEDIATE');
        let linked = 0;
        let skipped = 0;
        try {
          if (replaceExisting) {
            const touched = new Set();
            for (const item of links) {
              const code = typeof item?.code === 'string' ? exactTagKey(item.code) : '';
              if (code && !touched.has(code)) {
                const row = one.get(code);
                if (row) {
                  deleteGeomByTag.run(row.code);
                  touched.add(code);
                }
              }
            }
          }
          for (const item of links) {
            const code = typeof item?.code === 'string' ? exactTagKey(item.code) : '';
            const row = one.get(code);
            if (!row) { skipped++; continue; }
            const ids = Array.isArray(item.globalIds) ? item.globalIds : (item.globalId ? [item.globalId] : []);
            for (const gid of ids) {
              if (!validGuid(gid)) { skipped++; continue; }
              const owner = reverse.get(gid.trim());
              if (!replaceExisting && owner && owner.code !== row.code) { skipped++; continue; }
              insertGeom.run(gid.trim(), row.code);
              linked++;
            }
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return { linked, skipped };
      },
      relinkGeometry(items) {
        if (!Array.isArray(items) || !items.length || items.length > 5000) {
          throw new TagSetError(400, 'Укажите список связей для обновления.');
        }
        db.exec('BEGIN IMMEDIATE');
        let updated = 0;
        try {
          const seen = new Set();
          const conflict = () => { throw new TagSetError(409, 'Связи изменились. Повторите сравнение ревизий.'); };
          for (const item of items) {
            const code = typeof item?.code === 'string' ? exactTagKey(item.code) : '';
            const row = one.get(code);
            if (!row || seen.has(code)) conflict();
            seen.add(code);
            const list = input => {
              const ids = Array.isArray(input) ? input : input ? [input] : [];
              if (!ids.length || !ids.every(validGuid)) conflict();
              const clean = ids.map(id => id.trim()).sort();
              if (new Set(clean).size !== clean.length) conflict();
              return clean;
            };
            const before = list(item.before), after = list(item.after);
            const current = JSON.parse(row.geometryIds || '[]').filter(Boolean).sort();
            const equal = (a,b) => a.length === b.length && a.every((id,i)=>id===b[i]);
            if (equal(before,after)) continue;
            if (equal(current,after)) continue;
            if (item.expected !== undefined && (!Array.isArray(item.expected) || !item.expected.every(validGuid) ||
                !equal(current,[...item.expected].sort()))) conflict();
            if (!item.expected && !equal(current,before)) conflict();
            for (const id of [...before,...after]) {
              const owner = reverse.get(id);
              if (owner && owner.code !== row.code) conflict();
            }
            const retained = current.filter(id=>!before.includes(id));
            const next = [...new Set([...retained,...after])].sort();
            if (equal(current,next)) continue;
            for (const id of before) if (!after.includes(id)) deleteGeom.run(id);
            for (const id of after) if (!current.includes(id)) insertGeom.run(id,row.code);
            insertHistoryStmt.run(row.code, 'GlobalId', current.join(', '), next.join(', '), 'IFC');
            updated++;
          }
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return { updated };
      },
      async exportTagsWorkbook(codes, coverage, all = list.all().map(decodeSummary), lang = 'ru') {
        const codeSet = Array.isArray(codes) && codes.length ? new Set(codes) : null;
        const selected = (codeSet ? all.filter((r) => codeSet.has(r.code)) : all)
          .map(tag => ({ ...tag, nwdLinked: coverage?.linked.has(tag.code), unverified: coverage?.unverified.has(tag.code) }));
        return exportTagsWorkbookBytes(selected, lang);
      },
      async exportAuditWorkbook(differences, lang = 'ru') {
        if (!Array.isArray(differences)) throw new TagSetError(400, 'Некорректные данные аудита.');
        return exportAuditWorkbookBytes(differences, lang);
      },
      linkRules: {
        list: () => listLinkRulesStmt.all().map(decodeRule),
        save(value, id) {
          const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 120) : 'Правило связывания';
          const ifcKey = typeof value?.ifcKey === 'string' ? value.ifcKey.trim().slice(0, 200) : '';
          if (!ifcKey) throw new TagSetError(400, 'Выберите поле IFC.');
          const registryKey = typeof value?.registryKey === 'string' && value.registryKey.trim()
            ? value.registryKey.trim().slice(0, 120) : 'code';
          const optionsJson = JSON.stringify(value?.options && typeof value.options === 'object' ? value.options : {});
          if (id) {
            const row = updateLinkRuleStmt.get(name || 'Правило', ifcKey, registryKey, optionsJson, id);
            if (!row) throw new TagSetError(404, 'Правило не найдено.');
            return decodeRule(row);
          }
          return decodeRule(insertLinkRuleStmt.get(name || 'Правило', ifcKey, registryKey, optionsJson));
        },
        remove(id) {
          if (!deleteLinkRuleStmt.run(id).changes) throw new TagSetError(404, 'Правило не найдено.');
        }
      },
      importProfiles: {
        list: () => listProfilesStmt.all().map(decodeProfile),
        save(value) {
          const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 100) : '';
          if (!name) throw new TagSetError(400, 'Введите название профиля импорта.');
          const nameKey = name.toLocaleLowerCase('ru');
          const sourceFile = String(value?.sourceFile ?? '').slice(0, 255);
          const sheetName = String(value?.sheetName ?? '').slice(0, 100);
          const headerRow = Math.max(1, Number(value?.headerRow) || 1);
          const tagColumn = Math.max(0, Number(value?.tagColumn) || 0);
          const mappingJson = JSON.stringify(value?.mapping && typeof value.mapping === 'object' ? value.mapping : {});
          const existing = findProfileByNameStmt.get(nameKey);
          if (existing) {
            return decodeProfile(updateProfileStmt.get(name, nameKey, sourceFile, sheetName, headerRow, tagColumn, mappingJson, existing.id));
          }
          return decodeProfile(insertProfileStmt.get(name, nameKey, sourceFile, sheetName, headerRow, tagColumn, mappingJson));
        },
        remove(id) {
          if (!deleteProfileStmt.run(id).changes) throw new TagSetError(404, 'Профиль не найден.');
        }
      },
      settings: {
        getAll() {
          const out = {};
          for (const row of allSettingsStmt.all()) {
            try { out[row.key] = JSON.parse(row.valueJson); } catch { out[row.key] = null; }
          }
          return out;
        },
        get(key, fallback = null) {
          const row = getSettingStmt.get(String(key));
          if (!row) return fallback;
          try { return JSON.parse(row.valueJson); } catch { return fallback; }
        },
        set(key, value) {
          const k = typeof key === 'string' ? key.trim().slice(0, 80) : '';
          if (!k) throw new TagSetError(400, 'Не указан ключ настройки.');
          setSettingStmt.run(k, JSON.stringify(value ?? null));
          return value;
        }
      },
      qualityReport({ linked = new Set(), unverified = new Set() } = {}, all = list.all().map(decodeSummary)) {
        const total = all.length;
        let with3d = 0;
        let missingCategory = 0;
        let missingModule = 0;
        const groups=new Map(), distinctGeometry=new Set();
        let multipleObjects=0;
        let missingStatus = 0;
        const byStatus = {};
        const byCategory = {};
        const without3d = [];
        const unverifiedTags = [];
        for (const t of all) {
          for(const guid of t.geometryIds)distinctGeometry.add(guid);
          if(t.geometryIds.length>1)multipleObjects++;
          if (t.geometryIds.length || linked.has(t.code)) with3d++;
          else {
            const group = unverified.has(t.code) ? unverifiedTags : without3d;
            group.push({ code: t.code, name: t.displayName || t.ifcName, category: t.category });
          }
          if (!t.category) missingCategory++;
          if (!t.module) missingModule++;
          const key=JSON.stringify([t.module||'',t.discipline||'']);
          if (!groups.has(key)) groups.set(key,{module:t.module,discipline:t.discipline,count:0,objects:0});
          groups.get(key).count++;
          groups.get(key).objects+=t.geometryIds.length;
          if (!t.status) missingStatus++;
          const st = t.status || 'Без статуса';
          byStatus[st] = (byStatus[st] || 0) + 1;
          const cat = t.category || 'Без класса';
          byCategory[cat] = (byCategory[cat] || 0) + 1;
        }
        return {
          total,
          with3d,
          without3dCount: without3d.length,
          unverifiedCount: unverifiedTags.length,
          unverified: unverifiedTags,
          coveragePct: total ? Math.round((with3d / total) * 100) : 0,
          missingCategory,
          missingModule,
          geometryCount:distinctGeometry.size,multipleObjects,
          byModuleDiscipline:[...groups.values()],
          missingStatus,
          byStatus,
          byCategory,
          without3d
        };
      },
      models: {
        list: () => listModels.all(),
        get: (id) => findModel.get(id) ?? null,
        add: (name, filename, sizeBytes = 0) => insertModel.get(name, filename, sizeBytes),
        updateMesh(id, { meshFilename = '', meshSizeBytes = 0, meshStatus = 'ready', meshError = '', elementCount = 0, triangleCount = 0 }) {
          updateModelMesh.run(meshFilename, meshSizeBytes, meshStatus, meshError, elementCount, triangleCount, id);
          return findModel.get(id) ?? null;
        },
        updateAtt(id, { attFilename = '', attSizeBytes = 0 }) {
          updateModelAtt.run(attFilename, attSizeBytes, id);
          return findModel.get(id) ?? null;
        },
        remove(id) {
          const existing = findModel.get(id);
          if (!existing) throw new TagSetError(404, 'Модель не найдена.');
          removeModel.run(id);
          return existing;
        },
        storageStats() {
          const rows = listModels.all();
          let ifcBytes = 0;
          let meshBytes = 0;
          for (const r of rows) {
            ifcBytes += (r.sizeBytes || 0) + (r.attSizeBytes || 0);
            meshBytes += r.meshSizeBytes || 0;
          }
          return { count: rows.length, ifcBytes, meshBytes };
        }
      },
      attachments: {
        list: (entityType, entityId) => listAttachmentsStmt.all(entityType, String(entityId)),
        listAll: () => listAllAttachmentsStmt.all(),
        get: (id) => findAttachmentStmt.get(id) ?? null,
        add(entityType, entityId, originalName, filename, mimeType, sizeBytes) {
          if (!['tag', 'decision'].includes(entityType)) throw new TagSetError(400, 'Некорректный тип сущности.');
          if (!String(entityId).trim()) throw new TagSetError(400, 'Не указан код сущности.');
          return insertAttachmentStmt.get(entityType, entityType === 'tag' ? String(entityId) : String(entityId).trim(), originalName, filename, mimeType, sizeBytes);
        },
        remove(id) {
          const existing = findAttachmentStmt.get(id);
          if (!existing) throw new TagSetError(404, 'Вложение не найдено.');
          removeAttachmentStmt.run(id);
          return existing;
        }
      },
      geometry: (globalId) => reverse.get(globalId),
      importIfc(items) {
        if (!Array.isArray(items) || !items.length) throw new TagSetError(400, 'Нет элементов IFC для импорта.');
        let added = 0, linked = 0, conflicts = 0;
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const row of items) {
            const code = typeof row?.code === 'string' ? exactTagKey(row.code) : '';
            const ids = [...new Set(Array.isArray(row?.globalIds) ? row.globalIds.filter(validGuid).map((id) => id.trim()) : [])];
            if (!code || !ids.length) continue;
            const existing = byCode.get(code);
            const available = ids.filter((id) => {
              const owner = reverse.get(id);
              if (!owner || owner.code === existing?.code) return true;
              conflicts++;
              return false;
            });
            if (!available.length) continue;
            const attrs = Object.fromEntries(Object.entries(row.attributes || {}).filter(([, value]) => typeof value === 'string'));
            const ifcClass = String(row.ifcClass || '');
            importIfcTag.run(code, code, String(row.ifcName || code), ifcClass, ifcClass, String(row.storey || ''),
              String(row.module || ''), String(row.discipline || ''), JSON.stringify({ IFC: attrs }));
            if (!existing) added++;
            for (const id of available) linked += importIfcGeometry.run(id, existing?.code || code).changes;
          }
          if (added) documents.reindex();
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return { added, linked, conflicts };
      },
      search,
      tagSets,
      savedViews: savedViewQueries(db),
      savedSearches: savedSearchQueries(db),
      modelColors: modelColorQueries(db, excelTables.codes),
      presentations: presentationQueries(db),
      excelTables,
      soma: somaStore(db),
      nwdTagMatches: nwdTagMatchQueries(db),
      importExcel(value) {
        const result = importExcel(value);
        const { codes = [], ...imported } = result;
        return { ...imported, tags: codes.map((code) => decodeSummary(byCode.get(code))) };
      },
      checkpoint() {
        if (db.isNode) {
          try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
        }
      },
      exportBytes: () => typeof db.export === 'function' ? db.export() : null,
      close: () => db.close()
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
