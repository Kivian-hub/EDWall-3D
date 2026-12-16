import path from 'node:path';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const DATA_DIRECTORY_ENV = 'KLADIS_DATA_DIR';

function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Explicit env wins. Installed copies use a writable per-user directory; dev/ZIP use ./data.
export function resolveDataDirectory({ portalRoot, env = process.env, platform = process.platform, localAppData = env.LOCALAPPDATA, programFiles = env.ProgramFiles } = {}) {
  if (!portalRoot) throw new Error('portalRoot is required');
  const configured = typeof env[DATA_DIRECTORY_ENV] === 'string' ? env[DATA_DIRECTORY_ENV].trim() : '';
  if (configured) return path.resolve(configured);
  if (platform === 'win32' && localAppData) {
    const roots = [path.join(localAppData, 'Programs', 'Kladis 3D')];
    if (programFiles) roots.push(path.join(programFiles, 'Kladis 3D'));
    if (roots.some((root) => isInside(portalRoot, root))) return path.join(localAppData, 'Kladis3D', 'data');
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
  for (const item of String(env.KLADIS_LEGACY_DATA_DIRS || '').split(path.delimiter)) add(item.trim());
  add(path.join(portalRoot, 'data'));
  if (platform === 'win32' && localAppData) {
    add(path.join(localAppData, 'Kladis3D', 'data'));
    add(path.join(localAppData, 'Programs', 'Kladis 3D', 'data'));
    add(path.join(localAppData, 'Programs', 'CadLink', 'data'));
  }
  return candidates.filter((candidate) => {
    try {
      if (!statSync(candidate).isDirectory()) return false;
      return existsSync(path.join(candidate, 'tags.sqlite')) || existsSync(path.join(candidate, 'home-network.json'));
    } catch { return false; }
  });
}

// Copies without ever writing to the source. Existing non-empty target is never overwritten.
export function migrateLegacyDataDirectory({ from, to, now = new Date() }) {
  const source = path.resolve(from);
  const target = path.resolve(to);
  if (source === target) throw new Error('Source and target data directories are the same.');
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error('Legacy data directory not found: ' + source);
  const before = inspectDataDirectory(target);
  if (!before.empty) throw Object.assign(new Error('Destination data directory is not empty; choose a source explicitly.'), { code: 'DATA_DIR_CONFLICT' });
  const backupRoot = path.join(path.dirname(target), 'data-backups');
  mkdirSync(backupRoot, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const backup = path.join(backupRoot, path.basename(source) + '-' + stamp);
  cpSync(source, backup, { recursive: true, preserveTimestamps: true });
  const temp = target + '.migrating-' + randomUUID();
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    cpSync(source, temp, { recursive: true, preserveTimestamps: true });
    if (existsSync(target)) rmSync(target, { recursive: true, force: false });
    renameSync(temp, target);
    writeFileSync(path.join(target, '.kladis-data-migration.json'), JSON.stringify({ from: source, migratedAt: now.toISOString(), backup }, null, 2) + '\n');
    return { from: source, to: target, backup };
  } catch (error) {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}
