import { installLocalSockets } from '../../server/local-sockets.mjs';
installLocalSockets();
import { readIfcModel, ifcGeometrySettings } from './ifc-model.mjs';
import { closeSync, createWriteStream, createReadStream, existsSync, writeSync, openSync, readSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createGzip } from 'node:zlib';
import { IfcAPI } from 'web-ifc';
import { isRvmBytes, parseRvmToModelData } from '@edwall-3d/rvm-parser';
import {
  isNavisworksBytes, NAVISWORKS_EXT_RE,
  parseNwdToModelData, estimateNwdComplexity, nwdComplexityError
} from '@edwall-3d/nwd-parser';
import { NAVISWORKS_CONVERSION_HINT } from '../../src/navisworks-conversion-hint.js';
import { convertNavisworksToIfc, resolveNwcioConverter } from '../../server/nwcio-convert.mjs';

import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { modelHash, withModelFile } from './model-file.mjs';
import { p3dmWriter } from './p3dm-writer.mjs';

async function writeP3dmGzip(outputPath, parse) {
  // Web-IFC callbacks are synchronous. Spool pages within the private
  // mesh cache so a slow disk applies backpressure even inside a callback.
  const raw = outputPath + '.' + randomUUID() + '.raw';
  const tmp = raw + '.gz';
  try {
    const fd = openSync(raw, 'wx');
    let stats;
    try {
      let offset = 24;
      const write = bytes => {
        for (let n = 0; n < bytes.length;) {
          const written = writeSync(fd, bytes, n, bytes.length - n, offset);
          if (!written) throw new Error('Не удалось сохранить геометрию на диске.');
          offset += written;
          n += written;
        }
      };
      const writer = p3dmWriter(write);
      const result = writer.finish(parse(writer.emitGeometry));
      stats = result.stats;
      offset = 0;
      write(new Uint8Array(result.header.buffer));
    } finally { closeSync(fd); }
    await pipeline(createReadStream(raw), createGzip({ level: 2 }), createWriteStream(tmp, { flags: 'wx' }));
    renameSync(tmp, outputPath);
    return { ...stats, meshSize: statSync(outputPath).size };
  } finally {
    for (const path of [raw, tmp]) try { unlinkSync(path); } catch {}
  }
}

async function preprocess({ inputPath, attPath = '', outputPath, coordinateToOrigin = true, circleSegments }) {
  const fileSize = statSync(inputPath).size;
  const resolvedCircleSegments = circleSegments ?? (fileSize >= 48 * 1024 * 1024 ? 10 : fileSize >= 8 * 1024 * 1024 ? 12 : 16);

  // Detect RVM / Navisworks by extension or leading bytes
  let isRvm = /\.rvm$/i.test(inputPath);
  let isNavisworks = NAVISWORKS_EXT_RE.test(inputPath);
  if (!isRvm && !isNavisworks) {
    const probeFd = openSync(inputPath, 'r');
    try {
      const probe = Buffer.alloc(Math.min(512, fileSize));
      readSync(probeFd, probe, 0, probe.length, 0);
      isRvm = isRvmBytes(probe);
      if (!isRvm) isNavisworks = isNavisworksBytes(probe);
    } finally {
      closeSync(probeFd);
    }
  }

  if (isRvm) {
    return writeP3dmGzip(outputPath, emitGeometry => withModelFile(inputPath, input =>
      withModelFile(attPath && existsSync(attPath) ? attPath : '', attInput =>
        parseRvmToModelData(input, {attInput, coordinateToOrigin, circleSegments: resolvedCircleSegments, emitGeometry}))));
  }

  if (isNavisworks) {
    const estimate = withModelFile(inputPath, estimateNwdComplexity);
    // Native NWD sessions keep branches unloaded. Do not create a second
    // expanded scene on the server while the browser indexes the same file.
    if (estimate && (/\.nwd$/i.test(inputPath) || nwdComplexityError(estimate))) return { client: true };
    try {
      const modelData = withModelFile(inputPath, input => parseNwdToModelData(input, { coordinateToOrigin }));
      return await writeP3dmGzip(outputPath, () => modelData);
    } catch (jsErr) {
      if (/\.nwf$/i.test(inputPath)) {
        throw new Error('Внешние ссылки NWF отключены. Экспортируйте сборку в NWD или IFC.');
      }
      const converter = resolveNwcioConverter();
      if (!converter) {
        throw new Error(`Не удалось разобрать модель Navisworks: ${jsErr.message} ${NAVISWORKS_CONVERSION_HINT}`);
      }
      const ifcPath = outputPath + '.ifc';
      await convertNavisworksToIfc(inputPath, ifcPath, { converter });
      return await preprocessIfc({ inputPath: ifcPath, outputPath, coordinateToOrigin, circleSegments, useSourceColors: true });
    }
  }

  return await preprocessIfc({ inputPath, outputPath, coordinateToOrigin, circleSegments });
}

async function preprocessIfc({ inputPath, outputPath, coordinateToOrigin = true, circleSegments, useSourceColors = false }) {
  const fileSize = statSync(inputPath).size;
  const resolvedCircleSegments = circleSegments ?? (fileSize >= 48 * 1024 * 1024 ? 10 : fileSize >= 8 * 1024 * 1024 ? 12 : 16);

  const api = new IfcAPI();
  await api.Init();
  let ifcRevision;
  const stats = await writeP3dmGzip(outputPath, emitGeometry => withModelFile(inputPath, input => {
    // Hash the same open file used by Web-IFC, in bounded windows.
    if (!useSourceColors) ifcRevision = modelHash(input);
    const modelId = api.OpenModelFromCallback((offset, size) => input.subarray(offset, offset + size),
      ifcGeometrySettings(input.subarray(0, 4096), resolvedCircleSegments, coordinateToOrigin));
    if (modelId < 0) throw new Error('Не удалось открыть файл IFC для препроцессинга.');
    try { return readIfcModel(api, modelId, { useSourceColors, emitGeometry }); }
    finally { api.CloseModel(modelId); }
  }));
  return ifcRevision ? { ...stats, ifcRevision } : stats;
}

if (!isMainThread && parentPort) {
  preprocess(workerData)
    .then((stats) => parentPort.postMessage({ ok: true, stats }))
    .catch((error) => parentPort.postMessage({ ok: false, error: error?.message || String(error) }));
} else {
  process.once('message', (data) => {
    preprocess(data)
      .then((stats) => {
        if (process.send) process.send({ ok: true, stats }, () => process.exit(0));
        else process.exit(0);
      })
      .catch((error) => {
        if (process.send) process.send({ ok: false, error: error?.message || String(error) }, () => process.exit(1));
        else process.exit(1);
      });
  });
}
