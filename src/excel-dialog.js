import { exactTagKey } from '../core/catalog/tag-identity.mjs';
import { columnLetter, excelFields, excelLimits, isReferenceSheet, prepareRegistry, suggestHeaderRow, suggestTagColumn, tagKey } from '../core/excel/excel-registry.mjs';
import { setI18nText, t } from './i18n.js';
import { nwdSheetKind, nwdWorkbookSheets } from '../core/excel/excel-nwd-workbook.mjs';
import { sqlWasmResource } from './sql-wasm-resource.js';

export function setupExcelImport({ preserveText, hasNwd, request, onSaveSet, currentTags, onImported, previewTagLinks }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('excel-dialog');
  const open = get('excel-open');
  const form = get('excel-form');
  const fileInput = get('excel-file');
  const setup = get('excel-setup');
  const sheetSelect = get('excel-sheet');
  const headerInput = get('excel-header-row');
  const importMode = get('excel-import-mode');
  const tagSelect = get('excel-tag-column');
  const columns = get('excel-columns');
  const nameInput = get('excel-set-name');
  const branchInput = get('excel-nwd-branch');
  const nameLabel = setup.querySelector('label[for="excel-set-name"]');
  const mappings = columns.closest('details');
  const summary = get('excel-summary');
  const errorOutput = get('excel-error');
  const cancel = get('excel-cancel');
  const submit = get('excel-submit');
  const saveSet = get('excel-submit-set');
  function disableImport(disabled) {
    submit.disabled = saveSet.disabled = disabled;
  }
  let source;
  let originalFile;
  let workbookId;
  let workbook = [];
  let nwdSheets = [];
  let knownCodes = new Set();
  let sheet;
  let headers = [];
  let rows = [];
  let mapping = {};
  let reader;
  let sending = false;
  let pendingImport;
  let proposedColumn = '';
  let modeChosen = false;
  let profiles = [];

  // Saved profiles & portable registry/ quick-open bar
  const profileBar = document.createElement('div');
  profileBar.className = 'excel-profile-bar';
  const profileSelect = document.createElement('select');
  profileSelect.setAttribute('aria-label', t('excelDialog.importProfileAria'));
  const saveProfileBtn = document.createElement('button');
  saveProfileBtn.type = 'button';
  saveProfileBtn.className = 'secondary-action';
  saveProfileBtn.textContent = t('excelDialog.saveProfile');
  saveProfileBtn.hidden = true;
  const regQuickSelect = document.createElement('select');
  regQuickSelect.setAttribute('aria-label', t('excelDialog.projectFileAria'));
  regQuickSelect.hidden = true;
  const regQuickBtn = document.createElement('button');
  regQuickBtn.type = 'button';
  regQuickBtn.className = 'secondary-action';
  regQuickBtn.textContent = t('excelDialog.updateFromFile');
  regQuickBtn.hidden = true;
  profileBar.append(profileSelect, saveProfileBtn, regQuickSelect, regQuickBtn);
  const profilesPanel = get('excel-profiles');
  profilesPanel.append(profileBar);

  async function loadProfiles() {
    try {
      const res = await request('/api/import-profiles');
      profiles = res.profiles || [];
    } catch {
      profiles = [];
    }
    profileSelect.replaceChildren(
      new Option(t('excelDialog.savedProfileOption'), ''),
      ...profiles.map((p) => new Option(t('excelDialog.profileNameWithSheet', { name: p.name, sheet: p.sheetName || t('excelDialog.sheetFallback') }), String(p.id)))
    );
    if (pendingImport?.kind !== 'nwd-export') profileBar.hidden = !profiles.length && regQuickSelect.hidden && setup.hidden;
  }

  async function loadFolderRegistryFiles() {
    const store = window.__TECTUM_RUNTIME__?.store;
    if (!store?.listRegistryFiles) {
      regQuickSelect.hidden = true;
      regQuickBtn.hidden = true;
      return;
    }
    try {
      const files = await store.listRegistryFiles();
      if (!files.length) {
        regQuickSelect.hidden = true;
        regQuickBtn.hidden = true;
        return;
      }
      regQuickSelect.replaceChildren(
        new Option(t('excelDialog.projectFolderOption'), ''),
        ...files.map((f) => new Option(f.path, f.path))
      );
      regQuickSelect.hidden = false;
      regQuickBtn.hidden = false;
      profileBar.hidden = false;
    } catch {
      regQuickSelect.hidden = true;
      regQuickBtn.hidden = true;
    }
  }

  function applyProfile(profile) {
    if (!profile || !workbook.length) return;
    const sheetIdx = workbook.findIndex((s) => s.sheet === profile.sheetName);
    if (sheetIdx >= 0) {
      if (nwdSheets.some(({ sheet }) => sheet === workbook[sheetIdx].sheet)) return;
      sheetSelect.value = String(sheetIdx);
      sheet = workbook[sheetIdx];
    }
    importMode.value = 'registry';
    modeChosen = true;
    setNwdMode(false);
    if (profile.headerRow != null) headerInput.value = String(profile.headerRow);
    renderWorksheet();
    if (profile.tagColumn != null && profile.tagColumn < headers.length) {
      tagSelect.value = String(profile.tagColumn);
    }
    if (profile.mapping && typeof profile.mapping === 'object') {
      mapping = { ...profile.mapping };
    }
    renderMappings();
    preview();
  }

  profileSelect.addEventListener('change', () => {
    const p = profiles.find((x) => String(x.id) === profileSelect.value);
    if (p) applyProfile(p);
  });

  saveProfileBtn.addEventListener('click', async () => {
    if (!pendingImport || pendingImport.kind === 'nwd-export') return;
    const profileName = (nameInput.value || source || t('excelDialog.profileFallback')).trim().slice(0, 80);
    try {
      await request('/api/import-profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: profileName,
          sourceFile: source || '',
          sheetName: sheet?.sheet || '',
          headerRow: headerInput.valueAsNumber || 1,
          tagColumn: Number(tagSelect.value) || 0,
          mapping
        })
      });
      await loadProfiles();
      summary.textContent = t('excelDialog.profileSaved', { name: profileName }) + ' · ' + summary.textContent;
    } catch (err) {
      reportError(err.message);
    }
  });

  regQuickBtn.addEventListener('click', async () => {
    const path = regQuickSelect.value;
    if (!path) return;
    try {
      const file = await window.__TECTUM_RUNTIME__.store.readRegistryFile(path);
      await loadFile(file);
    } catch (err) {
      reportError(err.message);
    }
  });

  function reportError(message = '') {
    errorOutput.textContent = message;
    errorOutput.hidden = !message;
  }

  function discardReader() {
    reader?.terminate();
    reader = undefined;
  }

  const linkPreview = get('excel-link-preview');
  let previewId=0, linkPlan;
  async function showGroups(draft) {
    const token=++previewId;
    disableImport(true);
    linkPreview.textContent=t('excelDialog.checkingModelLinks');
    const codeOf = row => draft.tagColumn == null ? '' : exactTagKey(String(row[draft.tagColumn]??''));
    try {
      const codes=[...new Set(draft.rows.map(codeOf).filter(Boolean))];
      const plan=await previewTagLinks(codes,branchInput.value.trim(),draft.kind==='table-source');
      if (token!==previewId || pendingImport!==draft) return;
      linkPlan=plan;
      const {states}=plan;
      const groups=[[],[],[]];
      draft.rows.forEach((row,i)=>{
        const code=codeOf(row);
        groups[states.get(code)??2].push([draft.headerRow+i+1,code,row]);
      });
      linkPreview.replaceChildren(...groups.map((entries,i)=>{
        const details=document.createElement('details'),summary=document.createElement('summary');
        summary.textContent=[t('excelDialog.linked'),t('excelDialog.needsReview'),t('excelDialog.no3d')][i]+' · '+entries.length;
        details.append(summary);
        let next=0;
        const more=document.createElement('button');
        more.type='button';more.className='secondary-action';more.textContent=t('excelDialog.moreRows');
        function fill(){
          more.remove();
          for(const [num,code,row] of entries.slice(next,next+50)){
            const item=document.createElement('p');
            item.textContent=t('excelDialog.rowSummary', { row: num, tag: code || t('excelDialog.noTag'), values: row.filter((v,k)=>k!==draft.tagColumn && draft.mapping?.[k]!=='skip' && v!=null).join(' · ') });
            details.append(item);
          }
          next+=50;
          if(next<entries.length) details.append(more);
        }
        more.onclick=fill;
        details.ontoggle=()=>{if(details.open && !next)fill();};
        return details;
      }));
      disableImport(false);
    } catch(error) {
      if(token!==previewId)return;
      linkPreview.textContent=t('excelDialog.checkIncomplete', { message: error.message });
    }
  }
  branchInput.addEventListener('change',preview);
  function preview() {
    previewId++;
    linkPlan=undefined;
    linkPreview.replaceChildren();
    pendingImport = undefined;
    disableImport(true);
    submit.textContent = t('excelDialog.importAction');
    const headerRow = headerInput.valueAsNumber;
    const sample = tagSelect.value && rows.find(row => String(row[Number(tagSelect.value)] ?? '').trim());
    get('code-example').textContent = sample ? t('excelDialog.example', { value: sample[Number(tagSelect.value)] }) : '';
    if (!headers.length) {
      summary.textContent = '';
      return reportError(t('excelDialog.headerRowRequired'));
    }
    if (importMode.value === 'table-source') {
      summary.textContent = t('excelDialog.sourceRows', { count: rows.length });
      submit.textContent = t('excelDialog.saveSource');
      saveProfileBtn.hidden = true;
      if (rows.length > excelLimits.rows) return reportError(t('excelDialog.maxRowsPerSheet'));
      pendingImport = { kind: 'table-source', source, sheet: sheet.sheet, headerRow, headers, rows,
        tagColumn: tagSelect.value ? Number(tagSelect.value) : null };
      void showGroups(pendingImport);
      return reportError();
    }
    if (!tagSelect.value) {
      summary.textContent = t('excelDialog.selectTagColumn');
      return reportError();
    }
    try {
      const draft = {
        source, sheet: sheet.sheet, headerRow, headers, rows, mapping,
        tagColumn: Number(tagSelect.value), allowPartial: true
      };
      const prepared = prepareRegistry({ ...draft, tagIdentity: 'exact' });
      const existingAll = currentTags();
      const existingSet = new Set(existingAll.map((tag) => exactTagKey(tag.code)));
      const total = prepared.records.length;
      const updatedCount = prepared.records.filter((entry) => existingSet.has(exactTagKey(entry.code))).length;
      const addedCount = total - updatedCount;
      const notices = [
        t('excelDialog.tagsTotal', { count: total }),
        t('excelDialog.newCount', { count: addedCount }),
        t('excelDialog.updatedCount', { count: updatedCount })
      ];
      if (prepared.noTag) notices.push(t('excelDialog.rowsWithoutTag', { count: prepared.noTag }));
      if (prepared.duplicates) notices.push(t('excelDialog.duplicateRows', { count: prepared.duplicates }));
      if (prepared.invalidTags) notices.push(t('excelDialog.invalidTags', { count: prepared.invalidTags }));
      if (prepared.conflicts) notices.push(t('excelDialog.conflictingFields', { count: prepared.conflicts }));
      if (proposedColumn === tagSelect.value) notices.unshift(t('excelDialog.proposedColumn', { column: columnLetter(Number(proposedColumn)) }));
      summary.textContent = notices.join(' · ');
      pendingImport = draft;
      void showGroups(draft);
      saveProfileBtn.hidden = headerRow === 0;
      profileBar.hidden = false;
      reportError();
    } catch (error) {
      summary.textContent = '';
      reportError(error.message);
    }
  }

  function renderMappings() {
    columns.replaceChildren();
    const tagColumn = tagSelect.value;
    headers.forEach((header, index) => {
      const label = document.createElement('label');
      label.className = 'excel-column';
      const name = document.createElement('span');
      name.className = 'excel-column-name';
      const description = header + ' (' + columnLetter(index) + ')';
      const example = rows.find((row) => row[index] != null && row[index] !== '')?.[index];
      const title = document.createElement('strong');
      title.textContent = description;
      name.append(title);
      if (example != null) {
        const sample = document.createElement('small');
        sample.textContent = typeof example === 'boolean' ? (example ? t('valueOrigins.yes') : t('valueOrigins.no')) : String(example);
        name.append(sample);
      }

      label.append(name);
      if (String(index) === tagColumn) {
        const role = document.createElement('span');
        role.className = 'excel-tag-role';
        role.textContent = t('excelDialog.tagRole');
        label.append(role);
      } else {
        const select = document.createElement('select');
        select.setAttribute('aria-label', t('excelDialog.fieldFor', { description }));
        select.append(new Option(t('excelDialog.byHeader'), 'extra'));
        for (const [key, field] of Object.entries(excelFields)) select.append(new Option(field, key));
        select.append(new Option(t('excelDialog.skip'), 'skip'));
        select.value = mapping[index] ?? 'extra';
        select.addEventListener('change', () => {
          if (select.value === 'extra') delete mapping[index];
          else mapping[index] = select.value;
          preview();
        });
        label.append(select);
      }
      columns.append(label);
    });
  }

  function renderWorksheet() {
    mapping = {};
    const headerRow = headerInput.valueAsNumber;
    proposedColumn = '';
    const header = sheet.data[headerRow - 1];
    rows = headerRow === 0 || header ? sheet.data.slice(headerRow) : [];
    const width = rows.reduce((max, row) => Math.max(max, row.length), header?.length ?? 0);
    headers = Array.from({ length: Math.min(width, excelLimits.columns + 1) }, (_, index) => {
      const value = header?.[index];
      return value == null || String(value).trim() === '' ? t('excelDialog.column', { letter: columnLetter(index) }) : String(value);
    });
    tagSelect.replaceChildren(new Option(importMode.value === 'table-source' ? t('excelDialog.noTagLink') : t('excelDialog.selectColumn'), ''));
    if (headers.length <= excelLimits.columns) {
      headers.forEach((name, index) => tagSelect.append(new Option(name + ' (' + columnLetter(index) + ')', String(index))));
    }
    const { index } = suggestTagColumn(headers, rows, knownCodes);
    if (index >= 0 && index < excelLimits.columns) {
      proposedColumn = String(index);
      if (importMode.value !== 'table-source') tagSelect.value = proposedColumn;
    }
    if (headers.length > excelLimits.columns) {
      columns.replaceChildren();
      pendingImport = undefined;
      disableImport(true);
      summary.textContent = '';
      return reportError(t('excelDialog.maxColumns'));
    }
    renderMappings();
    preview();
  }

  function setNwdMode(enabled) {
    const asSource = importMode.value === 'table-source';
    importMode.closest('.excel-field').hidden = enabled;
    headerInput.closest('.excel-field').hidden = enabled;
    tagSelect.closest('.excel-field').hidden = enabled;
    tagSelect.required = !enabled && !asSource;
    mappings.hidden = enabled || asSource;
    branchInput.closest('.excel-field').hidden = enabled || asSource || (!hasNwd() && !branchInput.value);
    nameLabel.textContent = enabled ? t('excelDialog.exportName') : t('excelDialog.sourceName');
    saveSet.hidden = enabled || asSource;
    profileBar.hidden = enabled;
    saveProfileBtn.hidden = enabled;
  }

  function chooseSheet() {
    previewId++;
    linkPlan=undefined;
    linkPreview.replaceChildren();
    sheet = workbook[Number(sheetSelect.value)];
    if (sheet.overflow) {
      pendingImport = undefined;
      disableImport(true);
      summary.textContent = '';
      return reportError(t('excelDialog.sheetRowsTooMany', { sheet: sheet.sheet }));
    }
    const nwdSheet = nwdSheets.find((entry) => entry.sheet === sheet.sheet);
    setNwdMode(Boolean(nwdSheet));
    headerInput.max = String(sheet.data.length || 1);
    if (nwdSheet) {
      headerInput.value = String(nwdSheet.headerRow);
      const count = (kind) => nwdSheets.filter(({ sheet, headers }) => nwdSheetKind(sheet, headers) === kind)
        .reduce((total, entry) => total + entry.rows.length, 0);
      summary.textContent = t('excelDialog.nwdExportSummary', { objects: count('objects'), properties: count('properties') });
      pendingImport = { kind: 'nwd-export', source, sheets: nwdSheets, activeSheet: sheet.sheet };
      submit.textContent = t('excelDialog.importNwdExport');
      disableImport(false);
      return reportError();
    }
    const headerRow = suggestHeaderRow(sheet.data, knownCodes);
    headerInput.value = String(headerRow);
    if (!modeChosen) {
      importMode.value = isReferenceSheet(sheet.data[headerRow - 1] ?? []) ? 'table-source' : 'registry';
      setNwdMode(false);
    }
    renderWorksheet();
  }

  async function loadFile(file) {
    discardReader();
    setup.hidden = true;
    saveSet.hidden = true;
    saveProfileBtn.hidden = true;
    disableImport(true);
    pendingImport = undefined;
    originalFile = null;
    workbookId = undefined;
    if (!file) return reportError();
    if (!/\.(xlsx|csv|sqlite|db)$/i.test(file.name)) {
      return reportError(t('excelDialog.chooseFileFormat'));
    }
    if (file.size > 50 * 1024 * 1024) return reportError(t('excelDialog.fileSizeMax'));
    reportError();
    submit.textContent = t('excelDialog.readingFile');

    const onLoaded = ({ sheets, error }) => {
      submit.textContent = t('excelDialog.importAction');
      if (error || !sheets?.length) return reportError(error ?? t('excelDialog.noSheets'));
      source = file.name;
      if (/\.xlsx$/i.test(file.name)) originalFile = file;
      workbook = sheets;
      nwdSheets = /\.xlsx$/i.test(file.name) ? nwdWorkbookSheets(sheets) : [];
      knownCodes = new Set(currentTags().map(({ code }) => tagKey(code)));
      nameInput.value = file.name.replace(/\.(xlsx|csv|sqlite|db)$/i, '').slice(0, 80);
      sheetSelect.replaceChildren(...sheets.map(({ sheet: s, overflow }, index) => new Option(s + (overflow ? t('excelDialog.overLimit') : ''), String(index))));
      if (nwdSheets.length) {
        sheetSelect.value = String(sheets.findIndex(({ sheet }) => sheet === nwdSheets[0].sheet));
      } else if (sheets.length > 1) {
        let best = { index: 0, score: 0 };
        for (const [index, { data }] of sheets.entries()) {
          const headerRow = suggestHeaderRow(data, knownCodes);
          const headers = data[headerRow - 1] ?? data[0]?.map(() => '') ?? [];
          const { score } = suggestTagColumn(headers, data.slice(headerRow, headerRow + 80), knownCodes);
          if (score > best.score) best = { index, score };
        }
        sheetSelect.value = String(best.index);
      }
      setup.hidden = false;
      chooseSheet();
      const autoProfile = profiles.find((p) => p.sourceFile && p.sourceFile.toLowerCase() === file.name.toLowerCase());
      if (autoProfile && !nwdSheets.length) {
        profileSelect.value = String(autoProfile.id);
        applyProfile(autoProfile);
      }
    };

    const { default: ExcelWorker } = await import('./excel-worker.js?worker&inline');
    const next = new ExcelWorker();
    reader = next;
    const finished = (payload) => {
      if (reader !== next) return;
      discardReader();
      onLoaded(payload);
    };
    next.onmessage = ({ data }) => finished(data);
    next.onerror = () => finished({ error: t('excelDialog.fileReadFailed') });
    next.postMessage({ file, original: preserveText?.() ? file : null, sqlWasmUrl: new URL(sqlWasmResource(), document.baseURI).href });
  }

  const databaseNote = document.createElement('p');
  databaseNote.className = 'form-note';
  databaseNote.id = 'database-export-note';
  databaseNote.hidden = true;
  fileInput.closest('.file-field').before(databaseNote);

  function openImportDialog({ databaseExport = false } = {}) {
    databaseNote.hidden = !databaseExport;
    if (databaseExport) setI18nText(databaseNote, 'journal.dbNote');
    setI18nText(get('excel-title'), databaseExport ? 'journal.db' : 'excelDialog.importTitle');
    setI18nText(form.querySelector('label[for="excel-file"]'), databaseExport ? 'journal.file' : 'excelDialog.file');
    fileInput.value = '';
    fileInput.dispatchEvent(new Event('file-picker-sync'));
    modeChosen = false;
    importMode.value = 'registry';
    setup.hidden = true;
    saveSet.hidden = true;
    saveProfileBtn.hidden = true;
    summary.textContent = '';
    branchInput.value = '';
    disableImport(true);
    reportError();
    void loadProfiles();
    void loadFolderRegistryFiles();
    profilesPanel.open = mappings.open = false;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    fileInput.focus();
  }
  open.addEventListener('click', openImportDialog);

  /** Used by the static Live Demo to open a bundled registry file in one click. */
  async function openRegistryFile(path) {
    openImportDialog();
    try {
      const file = await window.__TECTUM_RUNTIME__.store.readRegistryFile(path);
      await loadFile(file);
    } catch (error) {
      reportError(error.message);
    }
  }

  fileInput.addEventListener('change', () => {
    void loadFile(fileInput.files[0]);
  });

  sheetSelect.addEventListener('change', chooseSheet);
  importMode.addEventListener('change', () => {
    modeChosen = true;
    setNwdMode(false);
    const asSource = importMode.value === 'table-source';
    tagSelect.options[0].text = asSource ? t('excelDialog.noTagLink') : t('excelDialog.selectColumn');
    if (asSource) tagSelect.value = '';
    if (!asSource && !tagSelect.value) tagSelect.value = proposedColumn;
    renderMappings();
    preview();
  });
  headerInput.addEventListener('input', renderWorksheet);
  tagSelect.addEventListener('change', () => {
    proposedColumn = '';
    delete mapping[tagSelect.value];
    renderMappings();
    preview();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!pendingImport || sending || submit.disabled) return;
    const plan=linkPlan;
    const usesLinkPlan = pendingImport.kind !== 'table-source' && pendingImport.kind !== 'nwd-export';
    if (usesLinkPlan && !plan?.current()) {
      preview();
      reportError(t('excelDialog.modelChanged'));
      return;
    }
    if (event.submitter === saveSet) {
      const { records } = prepareRegistry({ ...pendingImport, tagIdentity:'exact' });
      onSaveSet({ name:nameInput.value, codes:records.map(r => r.code), importSheet: options => importSheet(plan, options) });
      return;
    }
    await importSheet(plan);
  });

  async function importSheet(plan, options) {
    if (options && !plan?.current()) throw new Error(t('excelDialog.dataChanged'));
    sending = true;
    disableImport(true);
    cancel.disabled = true;
    fileInput.disabled = sheetSelect.disabled = nameInput.disabled = branchInput.disabled = importMode.disabled = true;
    reportError();
    try {
      const draft = { ...pendingImport, ...options, name: nameInput.value, tagIdentity: 'exact' };
      const branch = branchInput.value.trim();

      if (originalFile) {
        const used = new Set(draft.sheets?.map(({ sheet }) => sheet) ?? [draft.sheet]);
        draft.otherSheets = workbook.filter(({ sheet }) => !used.has(sheet)).map(({ sheet, data }) => {
          const headerRow = suggestHeaderRow(data, knownCodes);
          const header = data[headerRow - 1];
          const rows = data.slice(headerRow);
          const width = rows.reduce((max, row) => Math.max(max, row.length), header?.length ?? 0);
          const headers = Array.from({ length: width }, (_, index) => String(header?.[index] ?? t('excelDialog.column', { letter: columnLetter(index) })));
          return { sheet, headerRow, headers, rows };
        });
      }
      if (draft.otherSheets?.some(s=>s.rows.length>excelLimits.rows) || (originalFile && workbook.some(s=>s.overflow)))
        throw new Error(t('excelDialog.workbookTooManyRows'));
      const body = JSON.stringify(draft);
      if (new Blob([body]).size > excelLimits.body) throw new Error(t('excelDialog.importVolumeTooLarge'));
      if (originalFile && !workbookId) {
        const saved = await request('/api/excel-workbooks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Workbook-Name': encodeURIComponent(originalFile.name) },
          body: originalFile
        });
        workbookId = saved.id;
      }
      const result = await request('/api/excel-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: workbookId ? JSON.stringify({ ...draft, workbookId }) : body
      });
      dialog.close();
      onImported(result, branch, plan);
    } catch (error) {
      disableImport(false);
      if (options) throw error;
      reportError(error.message);
    } finally {
      sending = false;
      cancel.disabled = false;
      fileInput.disabled = sheetSelect.disabled = nameInput.disabled = branchInput.disabled = importMode.disabled = false;
    }
  }
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (sending) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    discardReader();
    workbook = [];
    nwdSheets = [];
    sheet = undefined;
    rows = [];
    headers = [];
    pendingImport = undefined;
  });
  return { open: openImportDialog, openRegistryFile, loadFile };
}
