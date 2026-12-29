import { localFilePath } from './local-policy.mjs';
/**
 * Node-side runner for the NwcIO converter (MIT, https://github.com/IOExtend/NwcIO).
 * Converts Autodesk Navisworks NWD/NWF/NWC files to IFC4 so the existing
 * web-ifc → P3DM pipeline can display them. NWF references are disabled.
 */

import { spawn } from 'node:child_process';
import { existsSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAVISWORKS_CONVERSION_HINT } from '../src/navisworks-conversion-hint.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

function asCommand(path) {
  if (/\.dll$/i.test(path)) return { command: 'dotnet', args: [path] };
  if (/\.m?js$/i.test(path)) return { command: process.execPath, args: [path] };
  return { command: path, args: [] };
}

export function resolveNwcioConverter({ root = projectRoot, env = process.env } = {}) {
  if (env.NWCIO_ENABLED === '0') return null;
  const candidates = [];
  if (env.NWCIO_PATH) candidates.push(env.NWCIO_PATH);
  candidates.push(join(root, 'runtime', 'nwcio', 'NwcIO.Cli.exe'));
  candidates.push(join(root, 'runtime', 'nwcio', 'NwcIO.Cli.dll'));
  if (env.USERPROFILE) candidates.push(join(env.USERPROFILE, '.dotnet', 'tools', 'nwcio.exe'));
  for (const candidate of candidates) {
    if (candidate && existsSync(localFilePath(candidate))) return asCommand(candidate);
  }
  return null;
}

function runConverter(converter, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(converter.command, [...converter.args, ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE: 'true' },
      windowsHide: true
    });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`Конвертер NwcIO превысил лимит времени (${Math.round(timeoutMs / 60000)} мин) и был остановлен.`));
    }, timeoutMs);
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
    });
    child.on('error', (err) => finish(reject, new Error(`Не удалось запустить конвертер NwcIO: ${err.message}. ${NAVISWORKS_CONVERSION_HINT}`)));
    child.on('close', (code) => {
      if (code === 0) return finish(resolve);
      const tail = stderr.trim().split('\n').slice(-4).join('\n');
      const reason = code === 2 ? 'файл или папка не найдены'
        : code === 3 ? 'ошибка формата или разбора файла'
        : `код завершения ${code}`;
      finish(reject, new Error(`Конвертер NwcIO: ${reason}.${tail ? '\n' + tail : ''}`));
    });
  });
}

export async function convertNavisworksToIfc(inputPath, outputPath, { converter, timeoutMs = 30 * 60 * 1000 } = {}) {
  if (!converter) throw new Error(NAVISWORKS_CONVERSION_HINT);
  if (existsSync(outputPath)) {
    try {
      const inStat = statSync(inputPath);
      const outStat = statSync(outputPath);
      if (outStat.size > 0 && outStat.mtimeMs >= inStat.mtimeMs) return { reused: true };
    } catch {}
  }
  const tmpPath = outputPath + '.tmp.ifc';
  try { unlinkSync(tmpPath); } catch {}
  try {
    await runConverter(converter, [inputPath, tmpPath, '--ifc-schema', 'IFC4'], timeoutMs);
    if (!existsSync(tmpPath) || statSync(tmpPath).size === 0) {
      throw new Error('Конвертер NwcIO не создал IFC-файл.');
    }
    renameSync(tmpPath, outputPath);
    return { reused: false };
  } catch (err) {
    try { unlinkSync(tmpPath); } catch {}
    throw err;
  }
}
