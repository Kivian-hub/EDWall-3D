import { checkAuditSize } from './audit-limit.mjs';
import { nwdObjectHeaders, nwdObjectHeadersEn, nwdPropertyHeaders, nwdPropertyHeadersEn } from './excel-nwd-workbook.mjs';

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function colLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sheetXml({ headers = [], rows = [], widths = [], rawRows = false }) {
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 1);
  const colsXml = widths.length
    ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>'
    : '';

  const allRows = rawRows ? rows : [headers, ...rows];
  const rowXml = allRows.map((cells, rIdx) => {
    const rNum = rIdx + 1;
    const style = !rawRows && rIdx === 0 ? ' s="1"' : '';
    const cellsXml = cells.map((val, cIdx) => {
      if (rawRows && val == null) return '';
      const ref = colLetter(cIdx) + rNum;
      if (typeof val === 'number' && Number.isFinite(val)) {
        return `<c r="${ref}"${style}><v>${val}</v></c>`;
      }
      if (typeof val === 'boolean') return `<c r="${ref}" t="b"${style}><v>${Number(val)}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
    }).join('');
    return `<row r="${rNum}">${cellsXml}</row>`;
  }).join('');

  const lastRef = colLetter(colCount - 1) + Math.max(allRows.length, 1);
  const filterXml = !rawRows && rows.length ? `<autoFilter ref="A1:${lastRef}"/>` : '';
  const viewXml = rawRows
    ? '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${viewXml}
  <sheetFormatPr defaultRowHeight="18"/>
  ${colsXml}
  <sheetData>${rowXml}</sheetData>
  ${filterXml}
</worksheet>`;
}

const DETERMINISTIC_DATE = new Date('2026-12-15T00:00:00.000Z');

export async function buildWorkbookBytes(sheets, { deterministic = false } = {}) {
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Arial"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF142E3F"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheets.map(({ sheetName = 'Лист1' }, index) => {
    const name = xmlEscape(sheetName.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Sheet' + (index + 1));
    return `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`;
  }).join('')}</sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  ${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const fileOpts = deterministic ? { date: DETERMINISTIC_DATE, createFolders: false } : undefined;
  zip.file('[Content_Types].xml', contentTypes, fileOpts);
  zip.file('_rels/.rels', rootRels, fileOpts);
  zip.file('xl/workbook.xml', workbookXml, fileOpts);
  zip.file('xl/_rels/workbook.xml.rels', wbRels, fileOpts);
  zip.file('xl/styles.xml', stylesXml, fileOpts);
  sheets.forEach((sheet, index) => zip.file(`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet), fileOpts));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function buildXlsxBytes(sheet) {
  return buildWorkbookBytes([sheet]);
}

function tagsSheet(tags, lang = 'ru', project) {
  if (tags.some(row => row.modelFields)) {
    const fields = Object.keys(tags[0].modelFields);
    if (!fields.length || !project || tags.some(row => !row.modelFields || row.geometryIds.length !== 1 ||
        JSON.stringify(Object.keys(row.modelFields)) !== JSON.stringify(fields))) throw Error('Invalid projection');
    const en = lang === 'en';
    const headers = [en?'Tag':'Тег','GlobalId',...fields,en?'Model project':'Проект модели'];
    const rows = tags.map(row => [row.code,row.geometryIds[0],...fields.map(f=>row.modelFields[f]),project]);
    return {sheetName:en?'Tag Register':'Реестр тегов', headers, rows, widths:headers.map(h=>Math.max(20,Math.min(54,h.length+4)))};
  }
  const en = lang === 'en';
  const headers = en
    ? ['Tag', 'Name', 'Category', 'IFC Class', 'Discipline', 'Module', 'PBS', 'Storey', 'Status', 'GlobalId', '3D']
    : ['Тег', 'Наименование', 'Класс', 'IFC-класс', 'Дисциплина', 'Модуль', 'PBS', 'Уровень', 'Статус', 'GlobalId', '3D'];
  const rows = tags.map((tag) => [
    tag.code, tag.displayName || tag.ifcName, tag.category, tag.ifcClass,
    tag.discipline, tag.module, tag.pbs, tag.storey, tag.status || '',
    (tag.geometryIds || []).join(', '),
    tag.geometryIds?.length || tag.nwdLinked ? (en ? 'Yes' : 'Да') : tag.unverified ? (en ? 'Unverified' : 'Не проверено') : (en ? 'No' : 'Нет')
  ]);
  if (project !== undefined) {
    if (typeof project !== 'string' || !project.trim() || project !== project.trim() || /[\x00-\x1f\x7f]/.test(project))
      throw new TypeError('Invalid model project');
    const code=/^\[([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\] +\S/u.exec(project);
    if (code) {
      headers.push(en ? 'Project ID (v2)' : 'Код проекта (v2)');
      for (const row of rows) row.push(code[1]);
    }
    headers.push(en ? 'Model project' : 'Проект модели');
    for (const row of rows) row.push(project);
  }
  const widths = headers.map((_, i) => (i === 1 || i === 9 || i === 11 ? 34 : 18));
  return { sheetName: en ? 'Tag Register' : 'Реестр тегов', headers, rows, widths };
}

export function exportModelCsv(tags, lang, project) {
  const {headers,rows}=tagsSheet(tags,lang,project);
  const cell=(value,index)=>{
    // Keep a literal apostrophe distinguishable from CSV formula escaping.
    if(index>=11 && value.startsWith("'"))value="'"+value;
    let text=String(value??'');
    if(/^[\s\uFEFF]*[=+@-]/.test(text))text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

export function exportTagsWorkbookBytes(tags, lang = 'ru', project) {
  return buildXlsxBytes(tagsSheet(tags, lang, project));
}

export function exportNwdWorkbookBytes(objects, properties, tags = [], lang = 'ru') {
  const en = lang === 'en';
  const sheets = [
    { sheetName: en ? 'NWD Objects' : 'Объекты NWD', headers: en ? nwdObjectHeadersEn : nwdObjectHeaders,
      rows: objects, widths: [28, 13, 31, 25, 65, 25, 22] },
    { sheetName: en ? 'NWD Properties' : 'Свойства NWD', headers: en ? nwdPropertyHeadersEn : nwdPropertyHeaders,
      rows: properties, widths: [28, 13, 31, 24, 35, 45, 31] }
  ];
  if (tags.length) sheets.push(tagsSheet(tags, lang));
  const maxDataRows = 1048575;
  return buildWorkbookBytes(sheets.flatMap((sheet) => {
    if (sheet.rows.length <= maxDataRows) return [sheet];
    const parts = [];
    for (let offset = 0; offset < sheet.rows.length; offset += maxDataRows) {
      parts.push({ ...sheet, sheetName: sheet.sheetName + ' ' + (parts.length + 1),
        rows: sheet.rows.slice(offset, offset + maxDataRows) });
    }
    return parts;
  }));
}

export async function exportAuditWorkbookBytes(differences, lang = 'ru') {
  checkAuditSize(differences.length,lang);
  const en = lang === 'en';
  const headers = en ? ['Tag', 'Result', 'GlobalId in A', 'GlobalId in B'] : ['Тег', 'Результат', 'GlobalId в A', 'GlobalId в B'];
  const rows = differences.map((item) => [
    String(item?.code ?? ''), String(item?.status ?? ''),
    Array.isArray(item?.before) ? item.before.join(', ') : String(item?.before ?? ''),
    Array.isArray(item?.after) ? item.after.join(', ') : String(item?.after ?? '')
  ]);
  return buildXlsxBytes({ sheetName: en ? 'IFC Audit' : 'Аудит IFC', headers, rows, widths: [20, 28, 32, 32] });
}
