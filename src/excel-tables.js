import { setupExcelColumnFilters } from './excel-column-filters.js';
import { onLanguageChange, setI18nAriaLabel, setI18nText, setI18nTitle, t } from './i18n.js';
import { nwdSheetKind } from '../core/excel/excel-nwd-workbook.mjs';

export function setupExcelTables({
  request, fetchWorkbook, confirmDelete, notify,
  onOpen, onTag, onNwdRow, captureScene, geometryKind, onImport, onPaint, onSelectCodes, onExportCodes, onSaveSet, onDataset, onSourceContext
}) {
  const get = (id) => document.getElementById(id);
  const library = get('excel-library');
  const panel = get('excel-tables-panel');
  const body = get('excel-tables-body');
  const choice = get('excel-table-choice');
  const filter = get('excel-table-filter');
  const filterLabel = panel.querySelector('label[for="excel-table-filter"]');
  const meta = get('excel-table-meta');
  const viewport = get('excel-table-viewport');
  const table = get('excel-sheet-table');
  const range = get('excel-table-range');
  const message = get('excel-tables-message');
  const firstImport = get('excel-tables-first-import');
  const prev = get('excel-table-prev');
  const next = get('excel-table-next');
  const paint = get('excel-paint');
  const select3d = get('excel-select-3d');
  const exportBtn = get('excel-export');
  const createDataset = get('excel-mart');
  const saveSet = get('excel-save-set');
  saveSet.onclick = async () => {
    if (!ready || !tableId || saveSet.disabled) return;
    const current = revision;
    const params = new URLSearchParams({ selection:'1', q:filter.value });
    const path = '/api/excel-tables/' + tableId + '?' + params;
    const options = columns.state();
    saveSet.disabled = true;
    try {
      const result = await columns.requestPage(params);
      if (revision !== current || panel.hidden) return;
      if (!result.codes.length) return report(t('excelTables.noTagsFiltered'));
      onSaveSet({ ...result, name: displayedSheet.name, path, options,
        reload: () => { if (revision === current && !panel.hidden) void loadPage(); } });
    } catch (error) { if (revision === current) report(error.message); }
    finally { if (revision === current) saveSet.disabled = false; }
  };
  const selectionForDataset = () => ({ query: filter.value, ...columns.state() });
  createDataset.onclick = () => { if (ready && tableId) onDataset?.(tableId, '', selectionForDataset()); };
  const colorColumn = get('excel-color-column');
  colorColumn.onchange = () => {
    if (ready && tableId && colorColumn.value) onDataset?.(tableId, colorColumn.value, selectionForDataset());
    colorColumn.value = '';
  };
  const dockResize = get('excel-dock-resize');
  const returnRow = get('excel-return-row');
  const layoutToggle = get('excel-layout-toggle');
  panel.dataset.layout = 'table';
  layoutToggle.addEventListener('click', () => {
    const full = panel.dataset.layout !== 'table';
    panel.dataset.layout = full ? 'table' : 'split';
    layoutToggle.textContent = full ? t('excelTables.tableAnd3d') : t('excelTables.tableOnly');
    layoutToggle.setAttribute('aria-pressed', String(full));
  });
  let returnState, pendingNavigation;
  let displayedSheet;
  let displayedRows = [], displayedTotal = 0, jumping = false;
  const marked = new Set();
  let pageCodes = [];
  let tableId;
  let offset = 0;
  let pageSize = 75;
  let scrollPosition = [0, 0];
  let revision = 0;
  let activeCode;
  let activeRow;
  let ready = false;
  let libraryRevision = 0;
  let renderedLibrary;
  let from;
  const columns = setupExcelColumnFilters({
    getTable: () => ({ id: tableId, query: filter.value }),
    request,
    reload: () => { resetPosition(); void loadPage(); }
  });

  const element = (type, value) => {
    const node = document.createElement(type);
    if (value !== undefined) node.textContent = value;
    return node;
  };

  // Workbook names belong to the source, including names that are also UI labels.
  function originalLabel(type, value) {
    const node = element(type, value);
    node.translate = false;
    return node;
  }

  function report(value = '') {
    message.hidden = !value;
    message.textContent = value;
  }

  function resetPosition() {
    offset = 0;
    scrollPosition = [0, 0];
  }

  function updateGeometryLabel(tag) {
    const code = tag.dataset.sheetTag;
    const kind = geometryKind?.(code) ?? (tag.dataset.linked === 'true' ? 'linked' : 'data');
    const linked = kind === 'linked';
    tag.className = linked ? 'sheet-tag' : 'sheet-tag sheet-tag-unlinked';
    tag.setAttribute('aria-label', (linked ? t('excelTables.showOnModelPrefix') : t('excelTables.openCardPrefix')) + code);
    const hint = tag.nextElementSibling;
    hint.hidden = false;
    hint.textContent = linked ? t('excelTables.inModel') : kind === 'pending' ? t('excelTables.checkingLink') :
      kind === 'unavailable' ? t('excelTables.linkNotChecked') : t('excelTables.no3d');
    tag.title = linked ? t('excelTables.showOnModelPrefix') + code : hint.textContent + t('excelTables.openCardSuffix');
  }

  function updatePaintAction() {
    paint.textContent = marked.size ? t('excelTables.colorSelected', { count: marked.size }) : t('excelTables.colorSheet');
    if (select3d) {
      select3d.hidden = !marked.size;
      select3d.textContent = t('excelTables.selectIn3d', { count: marked.size });
    }
    for (const checkbox of table.querySelectorAll('[data-paint-code]')) {
      checkbox.checked = marked.has(checkbox.dataset.paintCode);
    }
  }

  function markActive(reveal = false) {
    let first;
    for (const row of table.tBodies[0].rows) {
      if (activeRow ? Number(row.dataset.row) === activeRow : activeCode && row.dataset.code === activeCode) {
        row.setAttribute('aria-current', 'true');
        first ??= row;
      } else {
        row.removeAttribute('aria-current');
      }
    }
    if (reveal && first) {
      const top = first.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      const headerSize = table.tHead.offsetHeight;
      if (top < headerSize || top + first.offsetHeight > viewport.clientHeight) {
        viewport.scrollTop += top - headerSize;
      }
    }
    return Boolean(first);
  }

  function updateSheetLabels(sheet, rows, total) {
    const hasTags = sheet.columns.some(({ isTag }) => isTag);
    get('excel-tables-title').textContent = /^PostgreSQL \//.test(sheet.source) ? 'PostgreSQL' :
      /\.(sqlite|db)$/i.test(sheet.source) ? 'SQLite' : /\.csv$/i.test(sheet.source) ? 'CSV' : t('excelTables.title');
    meta.textContent = sheet.source + ' · ' + sheet.sheet + (sheet.headerRow ? t('excelTables.headersInRow', { row: sheet.headerRow }) : t('excelTables.noHeaders'));
    filterLabel.textContent = hasTags ? t('excelTables.tagInTable') : t('excelTables.searchTable');
    filter.placeholder = hasTags ? t('excelTables.filterExample') : t('excelTables.filterPlaceholder');
    range.textContent = rows.length ? t('excelTables.range', { from: offset + 1, to: offset + rows.length, total }) : '';
  }

  function renderPage(page, reveal) {
    const { table: sheet, rows, total } = page;
    displayedSheet = sheet;
    displayedRows = rows;
    displayedTotal = total;
    createDataset.disabled = !sheet.columns.length;
    pageSize = page.pageSize;
    offset = page.offset;
    const hasTags = sheet.columns.some(({ isTag }) => isTag);
    saveSet.disabled = !hasTags || !total;
    setI18nTitle(saveSet, !hasTags ? 'excelTables.specifyTagColumn' : 'excelTables.allFilteredTags');
    get('excel-color-label').hidden = !hasTags;
    colorColumn.replaceChildren(new Option(t('excelTables.selectColumn'), ''),
      ...sheet.columns.filter(col => !col.isTag).map(col => Object.assign(new Option(col.label, col.letter), {translate:false})));
    const nwdKind = nwdSheetKind(sheet.sheet, sheet.columns.map(column => column.label));
    const columnOrder = [...sheet.columns.keys()];
    if (nwdKind) {
      // Keep the object link in reach even when only two columns fit.
      columnOrder.splice(2, 1);
      columnOrder.unshift(2);
    }
    get('paint-sheet').hidden = paint.hidden = !hasTags;
    if (exportBtn) exportBtn.hidden = !hasTags;

    const heading = element('tr');
    const rowNumber = setI18nText(element('th'), 'excelTables.row');
    rowNumber.scope = 'col';
    rowNumber.className = 'sheet-row-number';
    heading.append(rowNumber);
    for (const index of columnOrder) {
      const column = sheet.columns[index];
      const cell = element('th');
      cell.append(columns.button(column, index));
      cell.scope = 'col';
      cell.setAttribute('aria-label', column.label);
      const direction = columns.direction(index);
      if (direction) cell.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
      setI18nTitle(cell, 'excelTables.columnTitle', { letter: column.letter });
      if (column.isTag) cell.className = 'sheet-tag-column';
      heading.append(cell);
    }
    table.tHead.replaceChildren(heading);

    const fragment = document.createDocumentFragment();
    pageCodes = rows.map((row) => row.code).filter(Boolean);
    for (const row of rows) {
      const tr = element('tr');
      tr.dataset.row = row.rowNumber;
      if (row.code) tr.dataset.code = row.code;
      const number = element('th', String(row.rowNumber));
      number.scope = 'row';
      number.className = 'sheet-row-number';
      tr.append(number);

      for (const index of columnOrder) {
        const column = sheet.columns[index];
        const value = row.values[index];
        const display = typeof value === 'boolean' ? (value ? t('valueOrigins.yes') : t('valueOrigins.no')) : String(value ?? '');
        const cell = element('td');
        if (column.isTag) cell.className = 'sheet-tag-column';
        if (column.isTag && row.code) {
          const actions = element('div');
          actions.className = 'sheet-tag-actions';
          const mark = element('input');
          mark.type = 'checkbox';
          setI18nAriaLabel(mark, 'excelTables.markTagForColor', { code: row.code });
          mark.dataset.paintCode = row.code;
          mark.addEventListener('change', () => {
            if (mark.checked) marked.add(row.code);
            else marked.delete(row.code);
            updatePaintAction();
          });
          const tag = element('button', display);
          tag.type = 'button';
          tag.dataset.sheetTag = row.code;
          tag.dataset.linked = String(row.withGeometry);
          tag.addEventListener('click', () => {
            if (panel.dataset.layout === 'split' && !window.matchMedia('(max-width: 560px)').matches) {
              const opened = revision;
              const current = () => revision === opened && !panel.hidden;
              void onTag(row.code, current, true).then(() => {
                if (current()) showSourceContext(sheet, row);
              }).catch(error => { if (current()) report(error.message); });
            }
            else void navigateToNode(tag, 'tag', row);
          });
          const hint = element('span');
          hint.className = 'sheet-no-3d';
          actions.append(mark, tag, hint);
          updateGeometryLabel(tag);
          cell.append(actions);
        } else if (nwdKind && index === 2 && typeof row.values[0] === 'string' &&
                   Number.isSafeInteger(row.values[1]) && row.values[1] > 0) {
          const label = display || t('excelTables.node', { id: row.values[1] });
          const link = element('button', label);
          link.type = 'button';
          link.className = 'sheet-tag sheet-nwd-object';
          link.setAttribute('aria-label', t('excelTables.showNodeOnModel', { label, id: row.values[1] }));
          link.addEventListener('click', () => void navigateToNode(link, nwdKind, row));
          cell.append(link);
        } else {
          cell.translate = typeof value === 'boolean';
          cell.textContent = display;
        }
        tr.append(cell);
      }
      fragment.append(tr);
    }
    table.tBodies[0].replaceChildren(fragment);
    viewport.hidden = false;
    if (!rows.length) report(filter.value.trim() ? t('excelTables.noMatches') :
      columns.isActive() ? t('excelTables.noRowsConditions') : t('excelTables.noRowsSheet'));
    else report();
    updateSheetLabels(sheet, rows, total);
    prev.disabled = offset === 0;
    next.disabled = offset + rows.length >= total;
    viewport.scrollTo(scrollPosition[0], scrollPosition[1]);
    markActive(reveal);
    updatePaintAction();
  }

  function showSourceContext(sheet, row) {
    if (!sheet) return;
    const index = displayedRows.findIndex(item => item.rowNumber === row.rowNumber);
    const hasPrevious = index >= 0 && (offset > 0 || displayedRows.slice(0, index).some(item => item.code));
    const hasNext = index >= 0 && (offset + displayedRows.length < displayedTotal || displayedRows.slice(index + 1).some(item => item.code));
    onSourceContext?.({
      code: row.code, sheet: sheet.sheet, source: sheet.source, row: row.rowNumber,
      previous: hasPrevious ? () => jumpFrom(row.rowNumber, -1) : null,
      next: hasNext ? () => jumpFrom(row.rowNumber, 1) : null,
      fields: sheet.columns.flatMap((column, i) =>
        column.isTag || row.values[i] == null || row.values[i] === '' ? [] : [[column.label, row.values[i]]])
    });
  }

  async function loadPage(locate, row) {
    const current = ++revision;
    saveSet.disabled = true;
    prev.disabled = true;
    next.disabled = true;
    viewport.hidden = true;
    range.textContent = '';
    report(columns.state().geometry ? t('excelTables.checking3d') : t('excelTables.loadingRows'));
    const params = new URLSearchParams({ offset: String(offset), q: filter.value });
    if (locate) params.set('locate', locate);
    if (row) params.set('row', row);
    try {
      const page = await columns.requestPage(params);
      if (revision !== current || panel.hidden) return false;
      renderPage(page, Boolean(locate || row));
      return true;
    } catch (error) {
      if (revision === current && !panel.hidden) report(error.message);
      return false;
    }
  }

  async function open(restorePosition = false, requiredTable) {
    const opened = ++revision;
    ready = false;
    saveSet.disabled = true;
    body.hidden = true;
    firstImport.hidden = true;
    get('paint-sheet').hidden = paint.hidden = true;
    get('paint-sheet').open = get('sheet-more').open = false;
    if (select3d) select3d.hidden = true;
    if (exportBtn) exportBtn.hidden = true;
    report(t('excelTables.loadingList'));
    panel.hidden = false;
    onOpen?.();
    try {
      const { tables } = await request('/api/excel-tables');
      if (revision !== opened || panel.hidden) return;
      if (requiredTable && !tables.some(({ id }) => id === requiredTable)) {
        return report(t('excelTables.sheetUnavailable'));
      }
      if (!tables.length) {
        firstImport.hidden = false;
        return report(t('excelTables.importExcel'));
      }
      if (!tables.some(({ id }) => id === tableId)) {
        tableId = tables[0].id;
        marked.clear();
        columns.reset();
        filter.value = '';
        resetPosition();
      }
      choice.replaceChildren(...tables.map((sheet) =>
        new Option([sheet.sheet, sheet.name !== sheet.sheet ? sheet.name : '', sheet.source].filter(Boolean).join(' · '), String(sheet.id))
      ));
      choice.value = String(tableId);
      body.hidden = false;
      ready = true;
      if (restorePosition) await loadPage();
      else await loadPage(activeRow ? undefined : activeCode, activeRow);
    } catch (error) {
      if (revision === opened && !panel.hidden) report(error.message);
    }
  }

  async function navigateToNode(link, kind, row) {
    const job = {};
    pendingNavigation = job;
    const listRevision = revision;
    const current = () => pendingNavigation === job && listRevision === revision && !panel.hidden;
    const state = { tableId, source: displayedSheet?.source || '', sheet: displayedSheet?.sheet || '', code: row.code || '', offset, query: filter.value, columns: columns.state(), row: row.rowNumber,
      marked: [...marked], scroll: [viewport.scrollLeft, viewport.scrollTop], restoreScene: captureScene?.() };
    link.disabled = true;
    report(kind === 'tag' ? t('excelTables.openingTag') : t('excelTables.checkingRowNwd'));
    try {
      let related = [];
      if (kind === 'properties') {
        const params = new URLSearchParams({ file: row.values[0], node: String(row.values[1]) });
        related = (await request('/api/excel-tables/' + tableId + '/nwd-object?' + params)).rows;
      }
      if (!current()) return;
      if (kind === 'tag') await onTag(row.code, current);
      else await onNwdRow(kind, row.values, related, current);
      if (!current()) return;
      returnState = state;
      close();
      if (kind === 'tag') showSourceContext(displayedSheet, row);
      returnRow.textContent = t('excelTables.returnToRow', { row: row.rowNumber });
      returnRow.title = choice.selectedOptions[0]?.textContent || '';
      returnRow.hidden = false;
      returnRow.focus({ preventScroll: true });
    } catch (error) {
      if (current()) report(error.message);
    } finally {
      link.disabled = false;
      if (pendingNavigation === job) pendingNavigation = undefined;
    }
  }

  async function returnToSheet() {
    const state = returnState;
    if (!state) return;
    returnState = undefined;
    onSourceContext?.(null);
    returnRow.hidden = true;
    state.restoreScene?.();
    tableId = state.tableId;
    offset = state.offset;
    filter.value = state.query;
    columns.restore(state.columns);
    activeRow = state.row;
    activeCode = undefined;
    marked.clear();
    for (const code of state.marked) marked.add(code);
    scrollPosition = state.scroll;
    await open(true);
    if (tableId === state.tableId && !panel.hidden) {
      table.querySelector('tr[data-row="' + state.row + '"] :is(.sheet-nwd-object,[data-sheet-tag])')?.focus({ preventScroll: true });
    }
  }
  returnRow.addEventListener('click', () => void returnToSheet());

  async function jumpFrom(rowNumber, direction) {
    if (jumping) return;
    jumping = true;
    const originalTable = tableId;
    try {
      if (returnState) await returnToSheet();
      if (!ready || panel.hidden || tableId !== originalTable) return;
      const position = displayedRows.findIndex(row => row.rowNumber === rowNumber);
      if (position < 0) return;
      let index = position + direction;
      while (true) {
        for (; index >= 0 && index < displayedRows.length; index += direction) {
          const item = displayedRows[index];
          if (!item.code) continue;
          table.querySelector('tr[data-row="' + item.rowNumber + '"] [data-sheet-tag]')?.click();
          return;
        }
        const nextOffset = offset + direction * pageSize;
        if (nextOffset < 0 || nextOffset >= displayedTotal) {
          report(t('excelTables.noOtherRow'));
          return;
        }
        offset = nextOffset;
        scrollPosition = [viewport.scrollLeft, 0];
        if (!await loadPage() || tableId !== originalTable) return;
        index = direction === 1 ? 0 : displayedRows.length - 1;
      }
    } finally { jumping = false; }
  }

  function clearReturn() {
    pendingNavigation = undefined;
    returnState = undefined;
    onSourceContext?.(null);
    returnRow.hidden = true;
  }

  async function removeBook(book, button) {
    if (!await confirmDelete(book.name)) return;
    const endpoint = '/api/excel-workbooks' + (book.id ? '/' + book.id : '?' + new URLSearchParams({ source: book.name }));
    button.disabled = true;
    try {
      const { tableIds } = await request(endpoint, { method: 'DELETE' });
      const removed = new Set([...tableIds, ...book.tables.map(({ id }) => id)]);
      if (removed.has(returnState?.tableId)) clearReturn();
      if (removed.has(tableId)) {
        close();
        chooseTable(undefined);
      } else if (!panel.hidden) {
        void open(true);
      }
      const restoreFocus = document.activeElement === document.body || library.contains(document.activeElement);
      await refreshLibrary();
      if (restoreFocus && document.activeElement === document.body) get('excel-open').focus({ preventScroll: true });
      notify({ key: 'excelTables.fileDeleted', vars: { name: book.name } });
    } catch (error) {
      notify(error.message);
      button.disabled = false;
      if (document.activeElement === document.body) button.focus({ preventScroll: true });
    }
  }

  async function refreshLibrary() {
    const current = ++libraryRevision;
    try {
      const { workbooks, tables } = await request('/api/excel-tables');
      if (current !== libraryRevision) return;
      const signature = JSON.stringify([workbooks, tables, tableId]);
      if (signature === renderedLibrary) return;
      renderedLibrary = signature;
      const books = (workbooks ?? []).map((book) => ({ ...book, tables: [] }));
      const byId = new Map(books.map((book) => [book.id, book]));
      const legacy = new Map();
      for (const sheet of tables) {
        let book = byId.get(sheet.workbookId);
        if (!book) {
          if (!legacy.has(sheet.source)) legacy.set(sheet.source, { name: sheet.source, tables: [] });
          book = legacy.get(sheet.source);
        }
        book.tables.push(sheet);
      }
      if (!books.length && !legacy.size) {
        library.replaceChildren(setI18nText(element('p'), 'excelTables.noFiles'));
        return;
      }
      const items = document.createDocumentFragment();
      for (const book of [...books, ...legacy.values()]) {
        const item = element('details');
        item.className = 'excel-library-book';
        item.open = !items.childElementCount || book.tables.some(({ id }) => id === tableId);
        item.append(originalLabel('summary', book.name));
        for (const sheet of book.tables) {
          const link = originalLabel('button', sheet.sheet);
          link.className = 'secondary-action';
          link.type = 'button';
          link.addEventListener('click', () => {
            from = link;
            chooseTable(sheet.id);
            void open();
          });
          item.append(link);
        }
        const actions = element('div');
        actions.className = 'excel-book-actions';
        if (book.id) {
          const download = setI18nText(element('a'), 'excelTables.downloadOriginal');
          download.href = '/api/excel-workbooks/' + book.id;
          setI18nAriaLabel(download, 'excelTables.downloadFile', { name: book.name });
          download.addEventListener('click', async (event) => {
            event.preventDefault();
            try {
              const blob = await fetchWorkbook(book.id);
              const url = URL.createObjectURL(blob);
              const anchor = element('a');
              anchor.href = url;
              anchor.download = book.name;
              anchor.click();
              setTimeout(() => URL.revokeObjectURL(url), 1500);
            } catch (error) {
              notify(error.message);
            }
          });
          actions.append(download);
        }
        const remove = setI18nText(element('button'), 'excelTables.delete');
        remove.type = 'button';
        remove.className = 'secondary-action danger-action';
        setI18nAriaLabel(remove, 'excelTables.deleteFile', { name: book.name });
        remove.addEventListener('click', () => void removeBook(book, remove));
        actions.append(remove);
        item.append(actions);
        items.append(item);
      }
      library.replaceChildren(items);
    } catch (error) {
      if (current === libraryRevision) {
        renderedLibrary = undefined;
        library.replaceChildren(element('p', error.message));
      }
    }
  }

  function chooseTable(id) {
    activeRow = undefined;
    if (tableId !== id) columns.reset();
    tableId = id;
    marked.clear();
    filter.value = '';
    resetPosition();
  }
  choice.addEventListener('change', () => {
    chooseTable(Number(choice.value));
    updatePaintAction();
    void loadPage(activeCode);
  });
  filter.addEventListener('input', () => {
    resetPosition();
    void loadPage();
  });
  prev.addEventListener('click', () => {
    offset = Math.max(0, offset - pageSize);
    scrollPosition = [0, 0];
    void loadPage();
  });
  next.addEventListener('click', () => {
    offset += pageSize;
    scrollPosition = [0, 0];
    void loadPage();
  });
  function close() {
    revision++;
    ready = false;
    if (!viewport.hidden) scrollPosition = [viewport.scrollLeft, viewport.scrollTop];
    panel.hidden = true;
    if (from?.isConnected) from.focus({ preventScroll: true });
  }
  get('excel-tables-close').addEventListener('click', close);
  firstImport.addEventListener('click', onImport);
  paint.addEventListener('click', () => {
    if (marked.size) onPaint({ codes: [...marked] }, t('excelTables.markedTags', { count: marked.size }));
    else onPaint({ tableId }, t('excelTables.allSheetTags', { name: choice.selectedOptions[0]?.textContent }));
  });
  select3d?.addEventListener('click', () => {
    if (marked.size) onSelectCodes?.([...marked]);
  });
  exportBtn?.addEventListener('click', () => {
    const codes = marked.size ? [...marked] : pageCodes;
    onExportCodes?.(codes);
  });
  if (dockResize) {
    const applyDockHeight = (nextH) => {
      const clamped = Math.round(Math.max(160, Math.min(window.innerHeight * 0.65, nextH)));
      panel.style.height = clamped + 'px';
      dockResize.setAttribute('aria-valuemin', '160');
      dockResize.setAttribute('aria-valuemax', String(Math.round(window.innerHeight * 0.65)));
      dockResize.setAttribute('aria-valuenow', String(clamped));
    };
    dockResize.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      const startY = event.clientY;
      const startH = panel.getBoundingClientRect().height;
      const onMove = (moveEvent) => applyDockHeight(startH + (startY - moveEvent.clientY));
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    dockResize.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 48 : 20;
      const currentH = panel.getBoundingClientRect().height;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        applyDockHeight(currentH + step);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        applyDockHeight(currentH - step);
      } else if (event.key === 'Home') {
        event.preventDefault();
        applyDockHeight(160);
      } else if (event.key === 'End') {
        event.preventDefault();
        applyDockHeight(window.innerHeight * 0.65);
      }
    });
  }

  onLanguageChange(() => {
    if (!panel?.isConnected) return;
    const full = panel.dataset.layout === 'table';
    layoutToggle.textContent = full ? t('excelTables.tableAnd3d') : t('excelTables.tableOnly');
    if (returnState && !returnRow.hidden) {
      returnRow.textContent = t('excelTables.returnToRow', { row: returnState.row });
    }
    if (!panel.hidden && displayedSheet) {
      if (!viewport.hidden) updateSheetLabels(displayedSheet, displayedRows, displayedTotal);
      if (colorColumn.options.length) colorColumn.options[0].text = t('excelTables.selectColumn');
      table.querySelectorAll('[data-sheet-tag]').forEach(updateGeometryLabel);
      updatePaintAction();
    }
  });

  return {
    refreshLibrary,
    refreshGeometry() {
      if (!panel.hidden) table.querySelectorAll('[data-sheet-tag]').forEach(updateGeometryLabel);
    },
    clearReturn,
    getReturnState: () => returnState ? { ...returnState } : null,
    returnToSheet,
    openRow(id, row) {
      chooseTable(id);
      activeRow = row;
      if (row) columns.reset();
      void refreshLibrary();
      return open(false, id);
    },
    remember(id) {
      chooseTable(id);
      void refreshLibrary();
      if (!panel.hidden) void open();
    },
    syncTag(code) {
      if (pendingNavigation) return;
      if (code === activeCode) return;
      activeRow = undefined;
      activeCode = code;
      if (!ready) return;
      const onPage = markActive(true);
      if (code && (!onPage || viewport.hidden)) {
        if (!viewport.hidden) scrollPosition = [viewport.scrollLeft, viewport.scrollTop];
        void loadPage(code);
      }
    }
  };
}
