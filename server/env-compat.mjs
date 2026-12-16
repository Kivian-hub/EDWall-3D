// One-release compatibility aliases for environment names used before the Kladis 3D rename.
// The new KLADIS_* name always wins. Values are never logged.
export const LEGACY_ENV_PAIRS = Object.freeze([
  ['CADLINK_ALLOWED_LAN_HOSTS', 'KLADIS_ALLOWED_LAN_HOSTS'],
  ['CADLINK_ARTIFACTS_DIR', 'KLADIS_ARTIFACTS_DIR'],
  ['CADLINK_BACKUPS_DIR', 'KLADIS_BACKUPS_DIR'],
  ['CADLINK_BI_DIR', 'KLADIS_BI_DIR'],
  ['CADLINK_IFC_ORIGIN', 'KLADIS_IFC_ORIGIN'],
  ['CADLINK_LAN_IDLE_MINUTES', 'KLADIS_LAN_IDLE_MINUTES'],
  ['CADLINK_LAN_TLS_CERT', 'KLADIS_LAN_TLS_CERT'],
  ['CADLINK_LAN_TLS_KEY', 'KLADIS_LAN_TLS_KEY'],
  ['CADLINK_MB_ACCESS_CARD_ID', 'KLADIS_MB_ACCESS_CARD_ID'],
  ['CADLINK_MB_AUTH_CACHE_SEC', 'KLADIS_MB_AUTH_CACHE_SEC'],
  ['CADLINK_MB_COLLECTION_ID', 'KLADIS_MB_COLLECTION_ID'],
  ['CADLINK_MB_IFC_DB_ID', 'KLADIS_MB_IFC_DB_ID'],
  ['CADLINK_MB_NWD_DB_ID', 'KLADIS_MB_NWD_DB_ID'],
  ['CADLINK_MB_URL', 'KLADIS_MB_URL'],
  ['CADLINK_METABASE_ORIGINS', 'KLADIS_METABASE_ORIGINS'],
  ['CADLINK_NWD_FILE', 'KLADIS_NWD_FILE'],
  ['CADLINK_PORT', 'KLADIS_PORT'],
  ['CADLINK_POSTGRES_SOURCES', 'KLADIS_POSTGRES_SOURCES'],
  ['CADLINK_PUBLIC_URL', 'KLADIS_PUBLIC_URL'],
  ['CADLINK_PUBLICATION_DIR', 'KLADIS_PUBLICATION_DIR'],
  ['CADLINK_REGISTRY_DB', 'KLADIS_REGISTRY_DB'],
  ['CADLINK_REGISTRY_JSON', 'KLADIS_REGISTRY_JSON'],
  ['CADLINK_SCRATCH_DIR', 'KLADIS_SCRATCH_DIR'],
  ['CADLINK_UI_QA_DIR', 'KLADIS_UI_QA_DIR'],
  ['CADLINK_VIEWER_DIST', 'KLADIS_VIEWER_DIST'],
  ['CADLINK_VIEWER_ORIGIN', 'KLADIS_VIEWER_ORIGIN'],
  ['CADLINK_VIEWER_PORT', 'KLADIS_VIEWER_PORT'],
  ['CADLINK_WEB_ROOT', 'KLADIS_WEB_ROOT'],
]);

export function installLegacyEnvAliases(env = process.env, warn = (message) => console.warn(message)) {
  const adopted = [];
  const ignored = [];
  for (const [legacy, current] of LEGACY_ENV_PAIRS) {
    if (env[legacy] === undefined) continue;
    if (env[current] === undefined) { env[current] = env[legacy]; adopted.push(current); }
    else ignored.push(current);
  }
  if (adopted.length) warn('[Kladis 3D] Legacy environment aliases accepted for one release: ' + adopted.join(', ') + '. Rename them to KLADIS_*.');
  if (ignored.length) warn('[Kladis 3D] KLADIS_* takes precedence over legacy names for: ' + ignored.join(', '));
  return { adopted, ignored };
}

// Importing this module activates the one-release aliases.
installLegacyEnvAliases();
