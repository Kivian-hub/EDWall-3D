import { ocrIndex } from '../core/documents/ocr-language.mjs';
import { setupDocumentRegister } from './document-register-ui.js';
import readExcelFile from 'read-excel-file/web-worker';
import { onLanguageChange, t } from './i18n.js';
import { documentLimits } from '../core/documents/document-limits.mjs';
import { encodeDocumentBinary } from '../core/documents/document-binary.mjs';

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function columnLetter(index) {
  let value = index + 1, out = '';
  while (value > 0) { const rest = (value - 1) % 26; out = String.fromCharCode(65 + rest) + out; value = Math.floor((value - 1) / 26); }
  return out;
}
function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}
function isEncryptedOffice(bytes) {
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return bytes.length >= magic.length && magic.every((value, index) => bytes[index] === value);
}
async function extractXlsx(bytes, { signal } = {}) {
  checkAbort(signal);
  if (isEncryptedOffice(bytes)) throw new Error(t('documents.officeEncrypted'));
  const { default: JSZip } = await import('jszip');
  assertZipBudget(await JSZip.loadAsync(bytes));
  checkAbort(signal);
  const sheets = await readExcelFile(new File([bytes], 'document.xlsx'), { trim: false });
  checkAbort(signal);
  const locations = [];
  for (const { sheet, data } of sheets) {
    for (let row = 0; row < data.length; row++) {
      checkAbort(signal);
      for (let column = 0; column < data[row].length; column++) {
        let value = data[row][column];
        if (value == null || value === '') continue;
        if (value instanceof Date) { const iso = value.toISOString(); value = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso; }
        locations.push({ label: sheet + '!' + columnLetter(column) + (row + 1), text: String(value) });
        if (locations.length > 5000) throw new Error(t('documents.xlsxTooManyCells'));
      }
    }
  }
  return locations;
}

async function extractDocx(bytes, { signal } = {}) {
  checkAbort(signal);
  if (isEncryptedOffice(bytes)) throw new Error(t('documents.officeEncrypted'));
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  checkAbort(signal);
  assertZipBudget(zip);
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error(t('documents.docxNoBody'));
  const xml = await entry.async('text');
  checkAbort(signal);
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) throw new Error(t('documents.docxParseError'));
  const paragraphs = Array.from(document.getElementsByTagNameNS(namespace, 'p'));
  if (paragraphs.length > 5000) throw new Error(t('documents.docxTooManyParagraphs'));
  return paragraphs.map((paragraph, index) => ({
    label: t('documents.paragraph', { index: index + 1 }),
    text: Array.from(paragraph.getElementsByTagNameNS(namespace, 't'), part => part.textContent).join('')
  }));
}

async function extractPdf(bytes, { signal, onProgress, page } = {}) {
  checkAbort(signal);
  const { default: PdfWorker } = await import('./document-pdf-worker.js?worker&inline');
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    const worker = new PdfWorker();
    const abort = () => finish(null, 'ABORT');
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => finish(null, t('documents.pdfTimeout')), 60_000);
    function finish(locations, error) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (error === 'ABORT') reject(new DOMException('Aborted', 'AbortError'));
      else if (error) reject(new Error(error));
      else resolve(locations);
    }
    worker.onmessage = ({ data }) => {
      if (data?.progress) { onProgress?.(data.progress); return; }
      if (data?.code === 'ENCRYPTED') finish(null, t('documents.pdfEncrypted'));
      else if (data?.result || data?.error) finish(data.result, data.error);
    };
    worker.onerror = () => finish(null, t('documents.pdfReadError'));
    worker.postMessage({bytes,page});
  });
}

// OCR contributes only searchable page text to this project's document index.
// No second review queue, decision record or outgoing document packet is created.
async function indexPdf(bytes, tags, options = {}) {
  const locations = await extractPdf(bytes, options);
  if (!locations.some(row => !row.text.trim())) return locations;
  const indexText = ocrIndex(tags);
  await import('../core/documents/offline-ocr.mjs');
  let length = locations.reduce((n,row) => n + row.text.length, 0);
  for (const row of locations) {
    if (row.text.trim()) continue;
    checkAbort(options.signal);
    const {image} = await extractPdf(bytes, {page:row.page,signal:options.signal});
    try {
      const words = await globalThis.EDWallOCR(image, {language:'eng+rus'});
      checkAbort(options.signal);
      row.text = indexText(words.map(word => word.text).join(' ').trim());
      if (row.text) row.label += ' · OCR';
      length += row.text.length;
      if (length > 2000000) throw new Error(t('documents.pdfReadError'));
    } finally { image.close(); }
  }
  return locations;
}

function assertZipBudget(zip) {
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/\.xml$/i.test(entry.name)) continue;
    const size = Number(entry._data?.uncompressedSize);
    if (!Number.isFinite(size)) continue;
    total += size;
    if (total > 20_000_000) throw new Error(t('documents.zipLimit'));
  }
}


export function setupDocumentWorkspace({ read, write, apiFetch, modelExport, getTags = () => [], onSaveSet, onSelectTag, onDocumentsChanged, getReturnRow, onReturnRow }) {
  const get = id => document.getElementById(id);
  const dialog = get('documents-dialog'), fileInput = get('documents-file');
  const list = get('documents-list'), status = get('documents-status'), upload = get('documents-upload'), cancelButton = get('documents-cancel');
  const preview = get('documents-preview'), previewBody = get('documents-preview-body'), previewTitle = get('documents-preview-title');
  const previewBack = get('documents-preview-back'), previewDownload = get('documents-preview-download');
  const previewLink = get('documents-link-tag'), previewLinkBlock = get('documents-link-block'), previewDelete = get('documents-delete');
  const returnRowBtn = get('documents-return-row');
  const previewPrev = get('documents-prev-mention'), previewNext = get('documents-next-mention');
  const previewMentionPosition = get('documents-preview-mention-position');
  let currentCode = '', previewUrl = '', previewItem = null, previewMarks = [], previewMentionIndex = 0, previewPdfPages = [], previewPdfIndex = 0, listRevision = 0;
  // The native PDF viewer can claim pointer input as it starts, even under
  // another modal. Keep it out of the way until the register closes.
  const suspended = new WeakMap();
  function coverPdf(covered) {
    const frame = get('documents-pdf-preview');
    if (covered && frame?.hasAttribute('src')) {
      suspended.set(frame, frame.src);
      frame.removeAttribute('src');
    } else if (!covered && suspended.has(frame)) {
      if (!frame.hasAttribute('src')) frame.src = suspended.get(frame);
      suspended.delete(frame);
    }
  }
  const register = setupDocumentRegister({ read, write, modelExport, openAnchor, show, onDocumentsChanged, onVisibilityChange:coverPdf, onSelectTag:code=>{dialog.close();onSelectTag?.(code);} });
  get('documents-register').onclick = () => void register.openRegister(currentCode);
  const audit = get('documents-audit');
  audit.onclick = () => void register.openRegister(currentCode,true);
  function syncStaticLabels() {
    audit.textContent = t('documents.audit');
    previewDelete.textContent = t('documents.delete');
    previewLink.textContent = t('documents.linkTag');
    previewLinkBlock.textContent = t('documents.linkBlock');
    get('documents-limits').textContent = t('documents.limits');
    cancelButton.textContent = t('documents.cancel');
    previewPrev.textContent = t('documents.prevMention');
    previewNext.textContent = t('documents.nextMention');
    previewBack.textContent = t('documents.previewBack');
    previewDownload.textContent = t('documents.previewDownload');
    syncReturnRowButton();
  }
  function syncReturnRowButton() {
    if (!returnRowBtn) return;
    const ret = getReturnRow?.();
    const visible = Boolean(ret && (!currentCode || !ret.code || ret.code === currentCode));
    returnRowBtn.hidden = !visible;
    if (visible) returnRowBtn.textContent = t('documents.backToRow', { row: ret.row });
  }
  previewLinkBlock.hidden = true;
  previewPrev.disabled = previewNext.disabled = true;
  syncStaticLabels();
  if (returnRowBtn) {
    returnRowBtn.onclick = () => {
      dialog.close();
      onReturnRow?.();
    };
  }
  onLanguageChange(() => {
    if (!dialog?.isConnected) return;
    syncStaticLabels();
    if (dialog?.open) {
      get('documents-title').textContent = currentCode ? t('documents.mentionsTitle', { code: currentCode }) : t('documents.projectDocuments');
    }
  });
  let pdfRender = null, previewPdf = null;
  function resetPdf() {
    pdfRender?.abort();
    pdfRender = null;
    previewPdf = null;
  }
  function clearPreview() {
    resetPdf();
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ''; }
    get('documents-preview-tags').replaceChildren();
    preview.hidden = true; previewBody.replaceChildren(); previewTitle.textContent = '';
    previewItem = null; previewMarks = []; previewMentionIndex = 0; previewPdfPages = []; previewPdfIndex = 0; previewMentionPosition.textContent = ''; previewLinkBlock.hidden = true;
    previewPrev.disabled = previewNext.disabled = true;
    list.hidden = false; upload.hidden = Boolean(currentCode); status.textContent = '';
  }
  function setMention(index) {
    if (!previewMarks.length) return;
    previewMentionIndex = (index + previewMarks.length) % previewMarks.length;
    previewMarks.forEach((mark, at) => mark.classList.toggle('current-mention', at === previewMentionIndex));
    previewMarks[previewMentionIndex].scrollIntoView({ block: 'center' });
    previewMentionPosition.textContent = t('documents.mentionPosition', { index: previewMentionIndex + 1, total: previewMarks.length });
    previewPrev.disabled = previewNext.disabled = false;
  }
  async function downloadFile(item) {
    const response = await apiFetch('/api/documents/' + item.id + '/file');
    if (!response.ok) throw new Error(t('documents.unavailable'));
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = item.name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
  function highlightedDocumentText(value, code) {
    const span = document.createElement('span');
    if (!code) { span.textContent = value; return span; }
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?<![\\p{L}\\p{N}][_.\\-/])(' + escaped + ')(?![\\p{L}\\p{N}]|[_.\\-/][\\p{L}\\p{N}])', 'gu');
    const normalized = value.normalize('NFC');
    let at = 0;
    for (const match of normalized.matchAll(pattern)) {
      if (match.index > at) span.append(normalized.slice(at, match.index));
      const mark = document.createElement('mark'); mark.textContent = match[0]; mark.dataset.mention = code;
      if (onSelectTag) {
        mark.tabIndex = 0; mark.setAttribute('role', 'button'); mark.title = t('documents.openIn3D');
        mark.setAttribute('aria-label', t('documents.openIn3D') + ': ' + code);
        const choose = () => { dialog.close(); onSelectTag(code); };
        mark.onclick = choose;
        mark.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); } };
      }
      span.append(mark);
      at = match.index + match[0].length;
    }
    if (at < normalized.length) span.append(normalized.slice(at));
    return span;
  }
  async function loadPdfTextLayer(item, holder, summary) {
    try {
      const { locations } = await read('/api/documents/' + item.id + '/locations');
      if (previewItem !== item) return;
      let hasText = false, marks = 0;
      for (const location of locations || []) {
        if (typeof location.text === 'string' && location.text.trim()) hasText = true;
        const paragraph = document.createElement('p');
        paragraph.dataset.page = String(location.page ?? '');
        paragraph.dataset.block = location.label || '';
        const label = document.createElement('span'); label.className = 'document-preview-label';
        label.textContent = location.label || '';
        const text = highlightedDocumentText(location.text || '', currentCode);
        marks += text.querySelectorAll('mark[data-mention]').length;
        paragraph.append(label, text);
        holder.append(paragraph);
      }
      if (!hasText) holder.append(Object.assign(document.createElement('p'), { className: 'form-note', textContent: t('documents.noTextScan') }));
      summary.textContent = marks ? t('documents.pdfTextLayerCount', { count: marks }) : t('documents.pdfTextLayer');
    } catch (error) {
      holder.textContent = error.message;
    }
  }
  function columnName(index) {
    let value = index + 1, out = '';
    while (value > 0) { const rest = (value - 1) % 26; out = String.fromCharCode(65 + rest) + out; value = Math.floor((value - 1) / 26); }
    return out;
  }
  function cellCoordinates(label) {
    const match = /^(.*)!([A-Z]+)(\d+)$/.exec(label || '');
    if (!match) return null;
    let column = 0; for (const character of match[2]) column = column * 26 + character.charCodeAt(0) - 64;
    return { sheet: match[1], column: column - 1, row: Number(match[3]) - 1 };
  }
  function renderXlsxGrid(holder, locations) {
    holder.className = 'document-preview-xlsx';
    const sheets = new Map();
    for (const location of locations || []) {
      const coordinate = cellCoordinates(location.label);
      if (!coordinate || coordinate.row < 0 || coordinate.column < 0) continue;
      let sheet = sheets.get(coordinate.sheet);
      if (!sheet) { sheet = { rows: 0, columns: 0, cells: new Map() }; sheets.set(coordinate.sheet, sheet); }
      sheet.rows = Math.max(sheet.rows, coordinate.row + 1); sheet.columns = Math.max(sheet.columns, coordinate.column + 1);
      sheet.cells.set(coordinate.row + ',' + coordinate.column, location);
    }
    const rowLimit = 120, columnLimit = 28;
    for (const [name, sheet] of sheets) {
      const section = document.createElement('section'); section.className = 'document-xlsx-sheet';
      const heading = document.createElement('h4'); heading.textContent = name;
      const scroller = document.createElement('div'); scroller.className = 'document-xlsx-scroll';
      const table = document.createElement('table'); table.className = 'document-xlsx-table';
      const head = document.createElement('thead'), headRow = document.createElement('tr');
      const corner = document.createElement('th'); corner.scope = 'col'; headRow.append(corner);
      for (let column = 0; column < Math.min(sheet.columns, columnLimit); column++) { const th = document.createElement('th'); th.scope = 'col'; th.textContent = columnName(column); headRow.append(th); }
      head.append(headRow);
      const body = document.createElement('tbody');
      for (let row = 0; row < Math.min(sheet.rows, rowLimit); row++) {
        const tableRow = document.createElement('tr');
        const rowHeader = document.createElement('th'); rowHeader.scope = 'row'; rowHeader.textContent = String(row + 1); tableRow.append(rowHeader);
        for (let column = 0; column < Math.min(sheet.columns, columnLimit); column++) {
          const location = sheet.cells.get(row + ',' + column), cell = document.createElement('td');
          if (location) { cell.dataset.block = location.label; cell.append(highlightedDocumentText(location.text || '', currentCode)); }
          tableRow.append(cell);
        }
        body.append(tableRow);
      }
      table.append(head, body); scroller.append(table); section.append(heading, scroller); holder.append(section);
      if (sheet.rows > rowLimit || sheet.columns > columnLimit) {
        const note = document.createElement('p'); note.className = 'form-note'; note.textContent = t('documents.gridClipped', { rows: rowLimit, columns: columnLimit }); section.append(note);
      }
    }
  }
  function showPdfPosition() {
    const page = previewPdfPages[previewPdfIndex];
    previewMentionPosition.textContent = t('documents.pagePosition', { page }) +
      (previewPdfPages.length > 1
        ? ' · ' + t('documents.linkedPagePosition', { index: previewPdfIndex + 1, total: previewPdfPages.length })
        : '');
    previewTitle.textContent = previewItem.name + ' · ' + t('documents.version', { revision: previewItem.revision });
  }
  // A browser viewer can ignore #page when loading a local blob. Render the
  // linked sheet ourselves, and keep the full viewer for search and zoom.
  async function renderLinkedPage(frame, page) {
    pdfRender?.abort();
    const { signal } = pdfRender = new AbortController();
    const toggle = get('documents-pdf-full'), canvas = get('documents-pdf-page');
    frame.hidden = canvas.hidden = toggle.hidden = true;
    status.textContent = t('documents.loadingPage', { page });
    try {
      const { image } = await extractPdf(await previewPdf.arrayBuffer(), { page, signal });
      try {
        checkAbort(signal);
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
      } finally { image.close(); }
      canvas.setAttribute('aria-label', frame.title + ' · ' + t('documents.pagePosition', { page }));
      status.textContent = '';
      const showFull = full => {
        canvas.hidden = full;
        frame.hidden = !full;
        toggle.textContent = full ? t('documents.linkedPage', { page }) : t('documents.fullPdf');
      };
      toggle.hidden = false;
      toggle.onclick = () => showFull(frame.hidden);
      showFull(false);
    } catch {
      if (signal.aborted) return;
      status.textContent = t('documents.checkPage', { page });
      frame.hidden = false;
    }
  }
  async function openFile(item) {
    resetPdf();
    previewItem = item; previewMarks = []; previewMentionIndex = 0; previewPdfPages = []; previewPdfIndex = 0; previewMentionPosition.textContent = '';
    previewPrev.disabled = previewNext.disabled = true;
    list.hidden = true; upload.hidden = true; preview.hidden = false; previewBody.replaceChildren(); status.textContent = '';
    previewLinkBlock.hidden = !item.blockId;
    const tagPanel = get('documents-preview-tags');
    tagPanel.replaceChildren();
    if (!currentCode) tagPanel.append(tagList(item,false));
  previewTitle.textContent = item.name + ' · ' + t('documents.version', { revision: item.revision }) +
      (item.page != null ? ' · ' + t('documents.page', { page: item.page }) : '');
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ''; }
    try {
      if (/\.pdf$/i.test(item.name)) {
        const response = await apiFetch('/api/documents/' + item.id + '/file');
        if (!response.ok) throw new Error(t('documents.unavailable'));
        // Never give an uploaded HTML or SVG document a same-origin frame.
        const pdf = await response.blob();
        if (await pdf.slice(0, 5).text() !== '%PDF-') throw new Error(t('documents.unavailable'));
        let pages = [];
        if (currentCode) {
          const { mentions } = await read('/api/documents?tag=' + encodeURIComponent(currentCode));
          pages = [...new Set((mentions || []).filter(mention => mention.id === item.id && Number.isInteger(mention.page) && mention.page > 0).map(mention => mention.page))].sort((a, b) => a - b);
        }
        if (Number.isInteger(item.page) && item.page > 0 && !pages.includes(item.page)) {
          pages.push(item.page);
          pages.sort((a,b) => a-b);
        }
        if (previewItem !== item) return;
        previewPdf = pdf.slice(0, pdf.size, 'application/pdf');
        previewUrl = URL.createObjectURL(previewPdf);
        previewPdfPages = pages;
        const initialPage = item.page != null && pages.includes(item.page) ? item.page : pages[0];
        const frame = document.createElement('iframe');
        frame.id = 'documents-pdf-preview'; frame.title = item.name;
        const textLayer = document.createElement('details');
        textLayer.id = 'documents-pdf-text';
        textLayer.className = 'document-pdf-text';
        const textSummary = document.createElement('summary');
        textSummary.textContent = t('documents.pdfTextLayer');
        const textHolder = document.createElement('div');
        textHolder.className = 'document-preview-docx document-pdf-text-pages';
        textLayer.append(textSummary, textHolder);
        textLayer.addEventListener('toggle', () => {
          if (textLayer.open && !textLayer.dataset.loaded) {
            textLayer.dataset.loaded = '1';
            void loadPdfTextLayer(item, textHolder, textSummary);
          }
        });
        previewBody.append(textLayer);
        if (initialPage != null) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.id = 'documents-pdf-full';
          const canvas = document.createElement('canvas');
          canvas.id = 'documents-pdf-page';
          canvas.setAttribute('role', 'img');
          previewBody.append(toggle, canvas, frame);
          setPdfPage(pages.indexOf(initialPage));
        } else {
          frame.src = previewUrl;
          previewBody.append(frame);
        }
      } else {
        const { locations } = await read('/api/documents/' + item.id + '/locations');
        if (previewItem !== item) return;
        const xlsx = /\.xlsx$/i.test(item.name);
        const holder = document.createElement('div'); if (!xlsx) holder.className = 'document-preview-docx';
        if (xlsx) renderXlsxGrid(holder, locations || []);
        else for (const location of locations || []) {
          const paragraph = document.createElement('p');
          paragraph.dataset.block = location.label || '';
          if (location.page != null) paragraph.dataset.page = String(location.page);
          const label = document.createElement('span'); label.className = 'document-preview-label';
          label.textContent = [location.label, location.page != null ? t('documents.page', { page: location.page }) : ''].filter(Boolean).join(' · ');
          paragraph.append(label, highlightedDocumentText(location.text || '', currentCode));
          holder.append(paragraph);
        }
        previewBody.append(holder);
        previewMarks = Array.from(holder.querySelectorAll('mark[data-mention]'));
        const target = item.location ? Array.from(holder.querySelectorAll('[data-block]')).find(node => node.dataset.block === item.location) : null;
        let initialMention = 0;
        if (target) {
          const firstMark = target.querySelector('mark[data-mention]');
          const at = previewMarks.indexOf(firstMark);
          if (at >= 0) initialMention = at;
        }
        if (previewMarks.length) setMention(initialMention);
        else target?.scrollIntoView({ block: 'center' });
      }
    } catch (error) { if (previewItem === item) status.textContent = error.message; }
  }
  previewBack.onclick = () => { clearPreview(); void refresh(currentCode); };
  previewDownload.onclick = () => { if (previewItem) void downloadFile(previewItem).catch(error => { status.textContent = error.message; }); };
  function setPdfPage(index) {
    if (!previewPdfPages.length) return;
    previewPdfIndex = (index + previewPdfPages.length) % previewPdfPages.length;
    const frame = document.getElementById('documents-pdf-preview');
    const page = previewPdfPages[previewPdfIndex];
    frame.src = previewUrl + '#page=' + page + (currentCode ? '&search=' + encodeURIComponent(currentCode) : '');
    void renderLinkedPage(frame, page);
    showPdfPosition();
    previewPrev.disabled = previewNext.disabled = false;
  }
  previewPrev.onclick = () => { if (previewMarks.length) setMention(previewMentionIndex - 1); else setPdfPage(previewPdfIndex - 1); };
  previewNext.onclick = () => { if (previewMarks.length) setMention(previewMentionIndex + 1); else setPdfPage(previewPdfIndex + 1); };
  previewDelete.onclick = async () => {
    if (!previewItem) return;
    if (!window.confirm(t('documents.deleteConfirm', { name: previewItem.name }))) return;
    try {
      const result = await write('/api/documents/' + previewItem.id, 'DELETE');
      clearPreview(); await refresh(currentCode);
      status.textContent = t('documents.deleted', { name: result.name });
      onDocumentsChanged?.();
    } catch (error) { status.textContent = error.message; }
  };
  previewLinkBlock.onclick = async () => {
    if (!previewItem?.blockId) return;
    const code = window.prompt(t('documents.linkPrompt'), currentCode || '');
    if (!code || !code.trim()) return;
    try {
      await write('/api/documents/links', 'POST', { documentId: previewItem.id, blockId: previewItem.blockId, code, note: '', author: '' });
      if (currentCode) await refresh(currentCode);
      status.textContent = t('documents.linkSaved', { code });
    } catch (error) { status.textContent = error.message; }
  };
  previewLink.onclick = async () => {
    if (!previewItem) return;
    const code = window.prompt(t('documents.linkPrompt'), currentCode || '');
    if (!code || !code.trim()) return;
    try {
      await write('/api/documents/links', 'POST', { documentId: previewItem.id, code, note: '', author: '' });
      if (currentCode) await refresh(currentCode);
      status.textContent = t('documents.linkSaved', { code });
    } catch (error) { status.textContent = error.message; }
  };
  function tagList(item, expanded) {
    const details = document.createElement('details');
    details.className = 'document-tags';
    const summary = document.createElement('summary');
    summary.textContent = t('documents.foundTags');
    details.append(summary);
    details.ontoggle = async () => {
      if (!details.open || details.childElementCount > 1) return;
      const count = document.createElement('p');
      count.textContent = t('documents.loadingTags');
      details.append(count);
      try {
        const { tags } = await read('/api/documents/' + item.id + '/tags');
        const input = document.createElement('input');
        input.type = 'search';
        input.placeholder = t('documents.filterTags');
        input.setAttribute('aria-label', input.placeholder);
        const list = document.createElement('ul');
        const more = document.createElement('button');
        const save = document.createElement('button');
        more.type = save.type = 'button';
        more.className = 'secondary-action';
        save.className = 'detail-action';
        more.textContent = t('documents.showMore');
        save.textContent = t('documents.saveToSet');
        details.append(input, list, more, save);
        let filtered;
        more.onclick = () => {
          for (const {code, occurrences} of filtered.slice(list.children.length, list.children.length + 100)) {
            const li = document.createElement('li'), n = document.createElement('span');
            n.textContent = '× ' + occurrences;
            const other = document.createElement('button');
            other.type = 'button';
            other.className = 'secondary-action';
            other.textContent = t('documents.audit');
            other.setAttribute('aria-label',other.textContent + ' · ' + code);
            other.onclick = () => void register.openRegister(code,true);
            li.append(code, n, other);
            list.append(li);
          }
          more.hidden = list.children.length >= filtered.length;
        };
        function updateFilter() {
          const q = input.value.trim().toLocaleLowerCase('ru');
          filtered = tags.filter(t => t.code.toLocaleLowerCase('ru').includes(q));
          count.textContent = t('documents.tagCount', { filtered: filtered.length, total: tags.length });
          list.replaceChildren();
          more.onclick();
          save.disabled = !filtered.length;
        }
        input.oninput = input.onsearch = input.onchange = updateFilter;
        save.onclick = () => {
          // A native search reset can change the value before its search event.
          updateFilter();
          if (filtered.length) onSaveSet({ codes:filtered.map(tag => tag.code), name:item.name + ' · ' + t('documents.version', {revision:item.revision}) });
        };
        updateFilter();
      } catch (error) { count.textContent = error.message; }
    };
    details.open = expanded;
    return details;
  }
  function row(item, expanded) {
    const article = document.createElement('article');
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'secondary-action';
    title.textContent = item.name + ' · ' + t('documents.version', {revision:item.revision});
    title.onclick = () => void openFile(item).catch(error => { status.textContent = error.message; });
    const description = document.createElement('p');
    description.textContent = item.location ? item.location + ' · ' + item.excerpt :
      item.hasText ? t('documents.mentionsCount', { count: item.mentions }) : t('documents.noTextScan');
    article.append(title, description);
    if (!item.location && item.mentions) article.append(tagList(item, expanded));
    return article;
  }
  function manualLinkRow(link) {
    const article = document.createElement('article');
    const title = document.createElement('button');
    title.type = 'button'; title.className = 'secondary-action';
    title.textContent = link.name + ' · ' + t('documents.version', { revision: link.revision }) + (link.label ? ' · ' + link.label : '');
    title.onclick = () => void openFile({ id: link.documentId, name: link.name, revision: link.revision, location: link.label || '', page: link.page, note: link.note }).catch(error => { status.textContent = error.message; });
    const description = document.createElement('p');
    description.textContent = [link.note, link.author].filter(Boolean).join(' · ') || t('documents.manualLink');
    article.append(title, description);
    return article;
  }
  async function refresh(code, openedId) {
    const ticket = ++listRevision;
    const { documents, mentions } = await read('/api/documents' + (code ? '?tag=' + encodeURIComponent(code) : ''));
    const links = code ? (await read('/api/documents/links?tag=' + encodeURIComponent(code))).links : [];
    if (ticket !== listRevision) return;
    const entries = code ? mentions : documents;
    const nodes = entries.map(item => row(item, item.id === openedId));
    if (links.length) {
      const section = document.createElement('section'); section.id = 'documents-manual-links';
      const heading = document.createElement('h3'); heading.textContent = t('documents.manualLinks');
      section.append(heading, ...links.map(manualLinkRow)); nodes.push(section);
    }
    list.replaceChildren(...nodes);
    if (!entries.length && !links.length) list.textContent = code ? t('documents.noMentions') : t('documents.emptyList');
  }
  async function show(code) {
    currentCode = code || '';
    audit.hidden = !currentCode;
    clearPreview();
    syncReturnRowButton();
    get('documents-title').textContent = code ? t('documents.mentionsTitle', { code }) : t('documents.projectDocuments');
    upload.hidden = Boolean(code);
    status.textContent = '';
    list.replaceChildren();
    dialog.showModal();
    try { await Promise.all([refresh(code), register.ready()]); } catch (error) { status.textContent = error.message; }
  }
  async function openAnchor(code, item) {
    currentCode = code || '';
    audit.hidden = !currentCode;
    clearPreview();
    syncReturnRowButton();
    get('documents-title').textContent = code ? t('documents.mentionsTitle', { code }) : t('documents.projectDocuments');
    upload.hidden = Boolean(code);
    status.textContent = '';
    list.replaceChildren();
    dialog.showModal();
    try { await Promise.all([openFile(item),register.ready()]); } catch (error) { status.textContent = error.message; }
  }
  async function anchorsForTag(code) {
    if (!code) return [];
    const [{ mentions = [] }, { links = [] }] = await Promise.all([
      read('/api/documents?tag=' + encodeURIComponent(code)),
      read('/api/documents/links?tag=' + encodeURIComponent(code))
    ]);
    const items = [];
    const seen = new Set();
    for (const m of mentions) {
      const key = `${m.id}:${m.page ?? ''}:${m.location ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: m.id, name: m.name, revision: m.revision, page: m.page ?? null, location: m.location || '', excerpt: m.excerpt || '', blockId: m.blockId ?? null });
    }
    for (const l of links) {
      const key = `${l.documentId}:${l.page ?? ''}:${l.label ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: l.documentId, name: l.name, revision: l.revision, page: l.page ?? null, location: l.label || '', excerpt: l.note || '', blockId: l.blockId ?? null });
    }
    return items;
  }
  get('documents-open').onclick = () => void show();
  get('documents-close').onclick = () => dialog.close();
  dialog.addEventListener('close', clearPreview);
  let uploadController = null;
  cancelButton.onclick = () => { uploadController?.abort(); cancelButton.disabled = true; };
  async function indexAttachment(file, code) {
    const token = register.generation();
    if (file.size > documentLimits.fileBytes) throw new Error(t('documents.fileTooLarge', { max: documentLimits.fileBytes / 1_000_000 }));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const locations = await indexPdf(bytes,getTags());
    register.current(token);
    const response = await apiFetch('/api/documents/binary', { method:'POST', headers:{ 'Content-Type':'application/octet-stream' },
      body:encodeDocumentBinary({name:file.name,bytes,locations}) });
    if (!response.ok) throw new Error(t('documents.unavailable'));
    const doc = await response.json();
    register.current(token);
    const { links } = await read('/api/documents/links?tag=' + encodeURIComponent(code));
    register.current(token);
    if (!links.some(link => link.documentId === doc.id && link.blockId === null)) {
      await write('/api/documents/links','POST',{documentId:doc.id,code});
    }
    register.current(token);
    onDocumentsChanged?.();
  }
  get('documents-upload').onsubmit = async event => {
    event.preventDefault();
    if (uploadController) return;
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > documentLimits.fileBytes) { status.textContent = t('documents.fileTooLarge', { max: documentLimits.fileBytes / 1_000_000 }); return; }
    if (!/\.(pdf|docx|xlsx)$/i.test(file.name)) { status.textContent = t('documents.chooseType'); return; }
    const submit = get('documents-submit');
    const token = register.generation();
    const controller = new AbortController();
    uploadController = controller;
    submit.disabled = true; cancelButton.hidden = false; cancelButton.disabled = false;
    try {
      status.textContent = t('documents.searching');
      const bytes = new Uint8Array(await file.arrayBuffer());
      checkAbort(controller.signal);
      const options = { signal: controller.signal, onProgress: ({ done, total }) => {
        if (!controller.signal.aborted) status.textContent = t('documents.indexing', { done, total });
      } };
      const locations = await (/\.pdf$/i.test(file.name) ? indexPdf(bytes,getTags(),options) : /\.xlsx$/i.test(file.name) ? extractXlsx(bytes, options) : extractDocx(bytes, options));
      checkAbort(controller.signal);
      register.current(token);
      cancelButton.disabled = true;
      const binary = await apiFetch('/api/documents/binary', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: encodeDocumentBinary({ name: file.name, locations, bytes }) });
      if (!binary.ok) { const error = await binary.json().catch(() => ({})); throw new Error(error.error || t('documents.unavailable')); }
      const outcome = await binary.json();
      register.current(token);
      await refresh(null, outcome.id);
      onDocumentsChanged?.();
      status.textContent = outcome.duplicate ? t('documents.duplicate') : t('documents.saved', { revision: outcome.revision });
      fileInput.value = '';
      fileInput.dispatchEvent(new Event('file-picker-sync'));
    } catch (error) {
      status.textContent = controller.signal.aborted || error?.name === 'AbortError' ? t('documents.cancelled') : error.message;
    } finally { uploadController = null; cancelButton.hidden = true; submit.disabled = false; }
  };
  return { show, openAnchor, anchorsForTag, openRegister:register.openRegister, indexAttachment,
    reset() { uploadController?.abort(); if (dialog.open) dialog.close(); register.reset(); },
    mentionedCount: async code => {
    const result = await read('/api/documents?tag=' + encodeURIComponent(code));
    return result.documentCount ?? new Set((result.mentions || []).map(item => item.id)).size;
  } };
}
