import readExcelFile from 'read-excel-file/web-worker';
import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { readSqliteSheets } from '../core/excel/sqlite-sheets.mjs';
import { excelLimits } from '../core/excel/excel-registry.mjs';

function decodeCsvBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  // Strip UTF-8 BOM if present
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

function detectDelimiter(text) {
  const firstLine = (text.split(/\r?\n/).find((l) => l.trim().length > 0) || '');
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  if (counts[';'] >= counts[','] && counts[';'] >= counts['\t'] && counts[';'] > 0) return ';';
  if (counts['\t'] > counts[',']) return '\t';
  return ',';
}

function parseCsv(text,preserveText) {
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(preserveText ? field : field.trim() === '' ? null : field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(preserveText ? field : field.trim() === '' ? null : field.trim());
      if (row.some((cell) => cell !== null)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(preserveText ? field : field.trim() === '' ? null : field.trim());
  if (row.some((cell) => cell !== null)) rows.push(row);
  return rows;
}

self.onmessage = async ({ data }) => {
  const file=data.original||data.file||data;
  const preserveText=Boolean(data.original);
  try {
    if (/\.(sqlite|db)$/i.test(file.name)) {
      const wasmSource = data.sqlWasmUrl;
      if (typeof wasmSource !== 'string' || !wasmSource) throw new Error('Не передан путь к sql-wasm-browser.wasm.');
      const SQL = wasmSource.startsWith('data:')
        ? await initSqlJs({ wasmBinary: Uint8Array.from(atob(wasmSource.slice(wasmSource.indexOf(',') + 1)), char => char.charCodeAt(0)) })
        : await initSqlJs({ locateFile: () => wasmSource });
      const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
      try { self.postMessage({ sheets: readSqliteSheets(db, excelLimits.rows) }); }
      finally { db.close(); }
      return;
    }
    if (/\.csv$/i.test(file.name)) {
      const text = decodeCsvBytes(await file.arrayBuffer());
      const data = parseCsv(text,preserveText);
      if (!data.length) return self.postMessage({ error: 'CSV-файл пуст.' });
      self.postMessage({ sheets: [{ sheet: 'CSV', data }] });
      return;
    }
    if (/\.xls$/i.test(file.name)) {
      self.postMessage({ error: 'Устаревший формат .xls не поддерживается. Сохраните книгу как .xlsx или .csv.' });
      return;
    }
    const sheets = await readExcelFile(file, { trim: false });
    for (const { data } of sheets) {
      for (const row of data) {
        for (let column = 0; column < row.length; column++) {
          const value = row[column];
          if (value instanceof Date) {
            const iso = value.toISOString();
            row[column] = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso;
          }
        }
      }
    }
    self.postMessage({ sheets });
  } catch {
    self.postMessage({ error: 'Не удалось прочитать файл. Поддерживаются .xlsx, .csv (UTF-8 / Windows-1251) и .sqlite.' });
  }
};
