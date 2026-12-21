// One-release compatibility aliases for environment names used before the EDWall-3D rename.
// The new TECTUM_* name always wins. Values are never logged.
export const LEGACY_ENV_PAIRS = Object.freeze([
  // Keep explicit paths. Do not automatically reactivate a legacy LAN listener.
  ['KLADIS_DATA_DIR', 'TECTUM_DATA_DIR'],
  ['KLADIS_ARTIFACTS_DIR', 'TECTUM_ARTIFACTS_DIR'],
  ['KLADIS_BACKUPS_DIR', 'TECTUM_BACKUPS_DIR'],
  ['KLADIS_SCRATCH_DIR', 'TECTUM_SCRATCH_DIR'],
  ['CADLINK_ALLOWED_LAN_HOSTS', 'TECTUM_ALLOWED_LAN_HOSTS'],
  ['CADLINK_ARTIFACTS_DIR', 'TECTUM_ARTIFACTS_DIR'],
  ['CADLINK_BACKUPS_DIR', 'TECTUM_BACKUPS_DIR'],
  ['CADLINK_BI_DIR', 'TECTUM_BI_DIR'],
  ['CADLINK_IFC_ORIGIN', 'TECTUM_IFC_ORIGIN'],
  ['CADLINK_LAN_IDLE_MINUTES', 'TECTUM_LAN_IDLE_MINUTES'],
  ['CADLINK_LAN_TLS_CERT', 'TECTUM_LAN_TLS_CERT'],
  ['CADLINK_LAN_TLS_KEY', 'TECTUM_LAN_TLS_KEY'],
  ['CADLINK_MB_ACCESS_CARD_ID', 'TECTUM_MB_ACCESS_CARD_ID'],
  ['CADLINK_MB_AUTH_CACHE_SEC', 'TECTUM_MB_AUTH_CACHE_SEC'],
  ['CADLINK_MB_COLLECTION_ID', 'TECTUM_MB_COLLECTION_ID'],
  ['CADLINK_MB_IFC_DB_ID', 'TECTUM_MB_IFC_DB_ID'],
  ['CADLINK_MB_NWD_DB_ID', 'TECTUM_MB_NWD_DB_ID'],
  ['CADLINK_MB_URL', 'TECTUM_MB_URL'],
  ['CADLINK_METABASE_ORIGINS', 'TECTUM_METABASE_ORIGINS'],
  ['CADLINK_NWD_FILE', 'TECTUM_NWD_FILE'],
  ['CADLINK_PORT', 'TECTUM_PORT'],
  ['CADLINK_POSTGRES_SOURCES', 'TECTUM_POSTGRES_SOURCES'],
  ['CADLINK_PUBLIC_URL', 'TECTUM_PUBLIC_URL'],
  ['CADLINK_PUBLICATION_DIR', 'TECTUM_PUBLICATION_DIR'],
  ['CADLINK_REGISTRY_DB', 'TECTUM_REGISTRY_DB'],
  ['CADLINK_REGISTRY_JSON', 'TECTUM_REGISTRY_JSON'],
  ['CADLINK_SCRATCH_DIR', 'TECTUM_SCRATCH_DIR'],
  ['CADLINK_UI_QA_DIR', 'TECTUM_UI_QA_DIR'],
  ['CADLINK_VIEWER_DIST', 'TECTUM_VIEWER_DIST'],
  ['CADLINK_VIEWER_ORIGIN', 'TECTUM_VIEWER_ORIGIN'],
  ['CADLINK_VIEWER_PORT', 'TECTUM_VIEWER_PORT'],
  ['CADLINK_WEB_ROOT', 'TECTUM_WEB_ROOT'],
]);

export function installLegacyEnvAliases(env = process.env, warn = (message) => console.warn(message)) {
  const adopted = [];
  const ignored = [];
  for (const [legacy, current] of LEGACY_ENV_PAIRS) {
    if (env[legacy] === undefined) continue;
    if (env[current] === undefined) { env[current] = env[legacy]; adopted.push(current); }
    else if (env[current] !== env[legacy]) ignored.push(current);
  }
  if (adopted.length) warn('[EDWall-3D] Legacy environment aliases accepted for one release: ' + adopted.join(', ') + '. Rename them to TECTUM_*.');
  if (ignored.length) warn('[EDWall-3D] TECTUM_* takes precedence over legacy names for: ' + ignored.join(', '));
  return { adopted, ignored };
}

// Importing this module activates the one-release aliases.
installLegacyEnvAliases();
