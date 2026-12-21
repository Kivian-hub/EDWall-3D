import path from 'node:path';
import {
  closeSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync,
  renameSync, rmdirSync, rmSync, statSync, writeFileSync
} from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIRECTORY_ENV = 'TECTUM_DATA_DIR';

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// Explicit env wins. Installed copies use a writable per-user directory; dev/ZIP use ./data.
export function resolveDataDirectory({ portalRoot, env = process.env, platform = process.platform, localAppData = env.LOCALAPPDATA, programFiles = env.ProgramFiles } = {}) {
  if (!portalRoot) throw new Error('portalRoot is required');
  const configured = String(env[DATA_DIRECTORY_ENV] || '').trim() || String(env.KLADIS_DATA_DIR || '').trim();
  if (configured) return path.resolve(configured);
  if (platform === 'win32' && localAppData) {
    const roots = ['EDWall-3D', 'Tectum 3D'].map(name => path.join(localAppData, 'Programs', name));
    if (programFiles) roots.push(path.join(programFiles, 'EDWall-3D'), path.join(programFiles, 'Tectum 3D'));
    if (roots.some((root) => isInside(portalRoot, root)) || existsSync(path.join(portalRoot, 'tectum-installed.ini'))) {
      return path.join(localAppData, 'Tectum3D', 'data');
    }
  }
  return path.join(path.resolve(portalRoot), 'data');
}

export function inspectDataDirectory(directory) {
  if (!existsSync(directory)) return { exists: false, empty: true, hasDatabase: false, networkConfig: false };
  if (!statSync(directory).isDirectory()) throw new Error('Data path is not a directory: ' + directory);
  const entries = readdirSync(directory);
  return { exists: true, empty: entries.length === 0, hasDatabase: entries.includes('tags.sqlite'), networkConfig: entries.includes('home-network.json') };
}

export function legacyDataDirectoryCandidates({ portalRoot, dataDirectory = resolveDataDirectory({ portalRoot }), env = process.env, platform = process.platform, localAppData = env.LOCALAPPDATA } = {}) {
  if (!portalRoot) throw new Error('portalRoot is required');
  const candidates = [];
  const add = (candidate) => {
    if (!candidate) return;
    const resolved = path.resolve(candidate);
    if (resolved !== path.resolve(dataDirectory) && !candidates.includes(resolved)) candidates.push(resolved);
  };
  for (const item of String(env.TECTUM_LEGACY_DATA_DIRS || env.KLADIS_LEGACY_DATA_DIRS || '').split(path.delimiter)) add(item.trim());
  add(path.join(portalRoot, 'data'));
  if (platform === 'win32' && localAppData) {
    add(path.join(localAppData, 'Tectum3D', 'data'));
    add(path.join(localAppData, 'Programs', 'EDWall-3D', 'data'));
    add(path.join(localAppData, 'Programs', 'CadLink', 'data'));
    for (const legacy of previousInstallations(localAppData, env)) add(legacy);
  }
  return candidates.filter((candidate) => {
    try {
      if (!statSync(candidate).isDirectory()) return false;
      return hasProjectData(candidate) || existsSync(path.join(candidate, 'home-network.json'));
    } catch { return false; }
  });
}

function previousInstallations(localAppData, env) {
  const dirs = [path.join(localAppData, 'Kladis3D', 'data'), path.join(localAppData, 'Programs', 'Kladis 3D', 'data')];
  if (env.TECTUM_PREVIOUS_INSTALL) dirs.push(path.join(env.TECTUM_PREVIOUS_INSTALL, 'data'));
  return dirs.filter((dir, i) => dirs.findIndex(other => !path.relative(other, dir)) === i);
}

function databaseRoots(directory) {
  const roots = [directory];
  const projects = path.join(directory, 'projects');
  if (existsSync(projects)) {
    if (!lstatSync(projects).isDirectory()) throw new Error('Expected a projects directory: ' + projects);
    for (const name of readdirSync(projects)) {
      const project = path.join(projects, name);
      if (lstatSync(project).isDirectory()) roots.push(project);
    }
  }
  return roots;
}

function hasProjectData(directory) {
  return databaseRoots(directory).some(root =>
    ['tags.sqlite', 'tags.sqlite-wal', 'tags.sqlite-journal'].some(name => existsSync(path.join(root, name))));
}

// Called before creating logs, settings or a fresh database. An installed RC4
// keeps its active directory. It gets one rollback snapshot per new version.
export function upgradeInstalledData({ portalRoot, env = process.env, platform = process.platform, localAppData = env.LOCALAPPDATA, version } = {}) {
  if (platform !== 'win32' || !localAppData || env[DATA_DIRECTORY_ENV]?.trim() || env.KLADIS_DATA_DIR?.trim()) return null;
  const to = resolveDataDirectory({ portalRoot, platform, env, localAppData });
  if (path.relative(path.join(localAppData, 'Tectum3D', 'data'), to)) return null;
  if (version && !/^[a-zA-Z0-9.-]+$/.test(version)) throw new Error('Invalid upgrade version.');
  const marker = version && path.join(to, '.tectum-installed-' + version + '.json');
  if (marker && existsSync(marker)) return null;
  let result = null;
  if (hasProjectData(to)) {
    if (!marker) return null;
    const backup = makeBackup(to, path.join(path.dirname(to), 'data-backups'), new Date());
    result = { from: to, to, backup };
  } else {
    const sources = [path.join(portalRoot, 'data'), ...previousInstallations(localAppData, env)].filter(hasProjectData);
    if (sources.length > 1) throw new Error('Multiple previous data folders. Use scripts/migrate-data-dir.mjs --from to select one.');
    if (sources.length) result = migrateLegacyDataDirectory({ from: sources[0], to, installed: true });
  }
  if (marker) {
    mkdirSync(to, { recursive: true });
    writeFileSync(marker, JSON.stringify({ version, backup: result?.backup ?? null }) + '\n', { flag: 'wx' });
  }
  return result;
}

function fileDigest(file, chunk) {
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  try {
    let n;
    while ((n = readSync(fd, chunk))) hash.update(chunk.subarray(0, n));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

function verifyCopy(source, copy, chunk = Buffer.allocUnsafe(1024 * 1024)) {
  const files = readdirSync(source).sort();
  if (JSON.stringify(files) !== JSON.stringify(readdirSync(copy).sort())) throw new Error('Data changed during migration. Close the old application and retry.');
  for (const name of files) {
    const old = path.join(source, name);
    const next = path.join(copy, name);
    const stat = lstatSync(old);
    if (stat.isDirectory() && lstatSync(next).isDirectory()) verifyCopy(old, next, chunk);
    else if (!stat.isFile() || !lstatSync(next).isFile() || fileDigest(old, chunk) !== fileDigest(next, chunk)) {
      throw new Error('Data changed during migration. Close the old application and retry.');
    }
  }
}

// Inspect only the staged copy. SQLite may rebuild its -shm file during recovery.
function checkInstalledCopy(directory) {
  let checked = 0;
  for (const root of databaseRoots(directory)) {
    const file = path.join(root, 'tags.sqlite');
    if (!existsSync(file)) {
      if (existsSync(file + '-wal') || existsSync(file + '-journal')) throw new Error('Missing legacy database: ' + file);
      continue;
    }
    if (!statSync(file).size) throw new Error('Empty legacy database: ' + file);
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Legacy database integrity check failed.');
      }
      checked++;
    } finally { db.close(); }
  }
  if (!checked) throw new Error('No legacy project database found.');
  // Preserve originals in the backup. Broader modes require a fresh opt-in.
  writeFileSync(path.join(directory, 'home-network.json'), '{"autoDetectLan":false}\n');
  writeFileSync(path.join(directory, 'network-policy.json'), '{"mode":"local","allowlist":[]}\n');
}

function copyDirectory(source, destination) {
  if (!lstatSync(source).isDirectory()) throw new Error('Legacy source must remain a directory.');
  // The staging root already exists (mkdtemp). Copy its children exclusively:
  // recent Node releases reject an existing destination with errorOnExist.
  for (const entry of readdirSync(source)) {
    cpSync(path.join(source, entry), path.join(destination, entry), {
      recursive: true, preserveTimestamps: true, force: false, errorOnExist: true,
      filter(file) {
        const stat = lstatSync(file);
        if (!stat.isDirectory() && !stat.isFile()) throw new Error('Unsupported link or special file in legacy data: ' + file);
        return true;
      }
    });
  }
}

function makeBackup(source, backupRoot, now) {
  mkdirSync(backupRoot, { recursive: true });
  if (!lstatSync(backupRoot).isDirectory()) throw new Error('Backup directory cannot be a link.');
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const pending = mkdtempSync(path.join(backupRoot, '.pending-'));
  const backup = path.join(backupRoot, path.basename(source) + '-' + stamp + '-' + pending.slice(-6));
  try {
    copyDirectory(source, pending);
    verifyCopy(source, pending);
    renameSync(pending, backup);
    return backup;
  } finally {
    if (existsSync(pending)) rmSync(pending, { recursive: true, force: true });
  }
}

// Snapshot an inactive source including SQLite WALs and sidecars. Check the
// source again after copying and publish only by a final same-volume rename.
export function migrateLegacyDataDirectory({ from, to, now = new Date(), installed = false }) {
  const source = path.resolve(from);
  const target = path.resolve(to);
  const backupRoot = path.join(path.dirname(target), 'data-backups');
  if (isInside(source, target) || isInside(target, source) || isInside(backupRoot, source) || isInside(backupRoot, target)) {
    throw new Error('Source, target and backup directories must not overlap.');
  }
  if (!existsSync(source) || !lstatSync(source).isDirectory()) throw new Error('Legacy data directory not found: ' + source);
  if (!inspectDataDirectory(target).empty) throw Object.assign(new Error('Destination data directory is not empty; choose a source explicitly.'), { code: 'DATA_DIR_CONFLICT' });
  const backup = makeBackup(source, backupRoot, now);
  const temp = mkdtempSync(target + '.migrating-');
  try {
    copyDirectory(backup, temp);
    verifyCopy(backup, temp);
    if (installed) checkInstalledCopy(temp);
    verifyCopy(source, backup);
    writeFileSync(path.join(temp, '.tectum-data-migration.json'), JSON.stringify({ from: source, migratedAt: now.toISOString(), backup }, null, 2) + '\n');
    if (existsSync(target)) rmdirSync(target); // Only removes an empty destination.
    renameSync(temp, target);
    return { from: source, to: target, backup };
  } finally {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
  }
}
