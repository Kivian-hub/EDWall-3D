import { gunzipSync } from 'fflate';
import { bindDialogFocusReturn, languageButton, onLanguageChange, setI18nAriaLabel, setI18nText, setI18nTitle, t } from './i18n.js';
import { formatBytes } from './portal-ui.js';
import { archiveLimit } from '../server/project-backup.mjs';
import './start-screen.css';

function decodeBase64Bytes(value) {
  const binary = atob(String(value));
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) out[index] = binary.charCodeAt(index);
  return out;
}

function readPortableDemo() {
  const holder = document.getElementById('tectum-portable-demo');
  if (!holder) return null;
  try {
    const data = JSON.parse(holder.textContent);
    if (!data?.databaseGzip || !Array.isArray(data.models) || !Array.isArray(data.registry)) return null;
    return {
      name: data.name || 'Demo · Pump station',
      dbBytes: gunzipSync(decodeBase64Bytes(data.databaseGzip)),
      models: data.models.map(entry => ({ filename: entry.filename,
        file: new File([decodeBase64Bytes(entry.base64)], entry.filename, { type: entry.mime || 'application/octet-stream' }) })),
      registry: data.registry.map(entry => ({ filename: entry.filename,
        file: new File([decodeBase64Bytes(entry.base64)], entry.filename, { type: entry.mime || 'application/octet-stream' }) }))
    };
  } catch { return null; }
}
export function setupPortableStartScreen({ runtime, onProjectOpened, mountHeaderEl, openThemes, openExercise, toaster }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'portable-project-dialog';
  dlg.className = 'set-dialog portable-dialog';
  setI18nAriaLabel(dlg, 'start.dialogLabel');
  bindDialogFocusReturn(dlg);
  document.body.append(dlg);

  // Hidden file input for opening standalone .sqlite file
  const sqliteInput = document.createElement('input');
  sqliteInput.type = 'file';
  sqliteInput.id = 'portable-open-file';
  sqliteInput.accept = '.sqlite,.db,.zip';
  sqliteInput.hidden = true;
  document.body.append(sqliteInput);

  const fullscreenButton = document.createElement('button');
  fullscreenButton.type = 'button';
  fullscreenButton.className = 'hdr-icon-btn fullscreen-toggle';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const fsSvg = document.createElementNS(SVG_NS, 'svg');
  fsSvg.setAttribute('aria-hidden', 'true');
  fsSvg.setAttribute('viewBox', '0 0 24 24');
  fsSvg.setAttribute('width', '18');
  fsSvg.setAttribute('height', '18');
  fsSvg.setAttribute('fill', 'none');
  fsSvg.setAttribute('stroke', 'currentColor');
  fsSvg.setAttribute('stroke-width', '1.8');
  fsSvg.setAttribute('stroke-linecap', 'round');
  fsSvg.setAttribute('stroke-linejoin', 'round');
  fsSvg.append(document.createElementNS(SVG_NS, 'path'));
  fullscreenButton.append(fsSvg);
  const dialogFullscreen = document.createElement('button');
  dialogFullscreen.type = 'button';
  dialogFullscreen.className = 'secondary-action dialog-view';
  function updateFullscreen() {
    const active = document.fullscreenElement === document.documentElement;
    const keyName = active ? 'start.fullscreenExit' : 'start.fullscreenEnter';
    setI18nTitle(fullscreenButton, keyName);
    setI18nAriaLabel(fullscreenButton, keyName);
    fullscreenButton.querySelector('path').setAttribute('d', active
      ? 'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5'
      : 'M8 3H3v5m18 0V3h-5M3 16v5h5m8 0h5v-5');
    setI18nAriaLabel(dialogFullscreen, keyName);
    setI18nTitle(dialogFullscreen, keyName);
    const caption = document.createElement('span');
    setI18nText(caption, keyName);
    dialogFullscreen.replaceChildren(fullscreenButton.querySelector('svg').cloneNode(true), caption);
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      toaster?.show(t('start.fullscreenBlocked'));
    }
  }
  fullscreenButton.addEventListener('click', toggleFullscreen);
  dialogFullscreen.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', updateFullscreen);
  updateFullscreen();

  async function saveCurrent() {
    const { hasFolder } = runtime.store.getState();
    try {
      if (!hasFolder) runtime.downloadSqlite();
      await runtime.saveNow();
      const { warning } = runtime.store.getState();
      toaster?.show(hasFolder
        ? t('start.savedFolderToast', { warning: warning || '' }).trim()
        : t('start.downloadedDbOnly'));
    } catch (error) { toaster?.show(error.message); }
  }

  let exporting = false;
  const exportButtons = new Set();
  function backupButton(key, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    const update = () => {
      button.disabled = exporting || !runtime.isReady;
      setI18nText(button, exporting ? 'start.buildingZip' : key);
    };
    setI18nTitle(button, 'start.downloadZipTitle');
    update();
    exportButtons.add(update);
    button.addEventListener('click', async () => {
      if (exporting) return;
      exporting = true;
      for (const refresh of exportButtons) refresh();
      try { await runtime.downloadBackupZip(); }
      catch (error) { toaster?.show(t('start.backupFailed', { message: error.message })); }
      finally {
        exporting = false;
        for (const refresh of exportButtons) refresh();
      }
    });
    return { button, update };
  }

  // Recent project folders (Portable header switcher)
  let recentSelect = null;
  let recentKey = '';
  let recentRequest = 0;
  async function refreshRecent() {
    if (!recentSelect) return;
    const request = ++recentRequest;
    let list = [];
    try { list = await runtime.store.getRecentFolders(); } catch {}
    if (request !== recentRequest) return;
    const previous = recentSelect.value;
    recentSelect.replaceChildren(new Option(t('start.recentFoldersPlaceholder'), ''));
    for (const folder of list) {
      const label = folder.permission === 'prompt'
        ? folder.name + ' · ' + t('start.recentNeedsPermission')
        : folder.name;
      recentSelect.append(new Option(label, String(folder.index)));
    }
    recentSelect.value = previous && [...recentSelect.options].some((option) => option.value === previous) ? previous : '';
    recentSelect.hidden = list.length === 0;
  }

  async function openFromRecent(value) {
    if (!value) return;
    const label = recentSelect.options[recentSelect.selectedIndex]?.textContent || '';
    recentSelect.disabled = true;
    try {
      await runtime.openRecentFolder(Number(value));
      if (dlg.open) dlg.close();
      refreshBackup();
      await onProjectOpened?.();
      toaster?.show(t('start.recentOpened', { name: label }));
    } catch (error) {
      toaster?.show(t('start.recentOpenError', { message: error?.message || String(error) }));
    } finally {
      recentSelect.disabled = false;
      recentSelect.value = '';
      await refreshRecent();
    }
  }

  // Header controls: project switcher + save pill
  let statusBtn = null;
  let refreshBackup = () => {};
  if (mountHeaderEl) {
    const projBtn = document.createElement('button');
    projBtn.type = 'button';
    projBtn.id = 'portable-project-btn';
    projBtn.className = 'hdr-icon-btn';
    setI18nText(projBtn, 'start.projectButton');
    setI18nTitle(projBtn, 'start.projectButtonTitle');
    projBtn.addEventListener('click', () => void openDialog(false));

    recentSelect = document.createElement('select');
    recentSelect.id = 'portable-recent-folders';
    recentSelect.className = 'active-project portable-recent-folders';
    recentSelect.hidden = true;
    setI18nAriaLabel(recentSelect, 'start.recentFoldersAria');
    recentSelect.addEventListener('change', () => void openFromRecent(recentSelect.value));

    statusBtn = document.createElement('span');
    statusBtn.id = 'portable-save-status';
    statusBtn.className = 'portable-storage-status';
    statusBtn.setAttribute('role', 'status');
    setI18nText(statusBtn, 'start.statusMemory');
    const backup = backupButton('start.backupQuick', 'hdr-icon-btn portable-backup-quick');
    backup.button.id = 'portable-backup-quick';
    refreshBackup = backup.update;

    mountHeaderEl.prepend(recentSelect, projBtn, backup.button, statusBtn);
    if (document.fullscreenEnabled) mountHeaderEl.append(fullscreenButton);

    const renderStatus = (st) => {
      if (!statusBtn) return;
      backup.update();
      setI18nTitle(statusBtn, st.hasFolder ? 'start.savedToFolderStatus' : 'start.memoryStatusHint');
      if (st.saving) {
        setI18nText(statusBtn, 'start.saving');
        statusBtn.dataset.state = 'saving';
      } else if (st.lastError) {
        setI18nText(statusBtn, 'start.saveError');
        statusBtn.dataset.state = 'error';
      } else if (st.dirty) {
        setI18nText(statusBtn, st.hasFolder ? 'start.unsaved' : 'start.downloadSqlite');
        statusBtn.dataset.state = 'dirty';
      } else if (st.warning) {
        setI18nText(statusBtn, 'start.savedWithWarning');
        statusBtn.removeAttribute('data-i18n-title');
        statusBtn.title = st.warning;
        statusBtn.dataset.state = 'warning';
      } else if (st.lastSavedAt) {
        setI18nText(statusBtn, st.hasFolder ? 'start.saved' : 'start.statusMemory');
        statusBtn.dataset.state = 'saved';
      } else if (st.hasFolder) {
        statusBtn.removeAttribute('data-i18n');
        statusBtn.textContent = st.folderName;
        statusBtn.dataset.state = 'idle';
      } else {
        setI18nText(statusBtn, 'start.statusMemory');
        statusBtn.dataset.state = 'idle';
      }
      const keyNow = st.mode + '|' + st.folderName + '|' + st.projectName + '|' + st.recentVersion;
      if (keyNow !== recentKey) {
        recentKey = keyNow;
        void refreshRecent();
      }
    };
    runtime.store.subscribe(renderStatus);
    onLanguageChange(() => { renderStatus(runtime.store.getState()); void refreshRecent(); });
    void refreshRecent();
  }

  let dialogQuotaState = null;
  let dialogArchiveState = null;
  function syncDialogStorageNotes() {
    const quotaEl = dlg.querySelector('#portable-storage-estimate');
    if (quotaEl && dialogQuotaState) {
      setI18nText(quotaEl, 'start.storageEstimate', {
        usage: formatBytes(dialogQuotaState.usage), quota: formatBytes(dialogQuotaState.quota)
      });
    }
    const archiveEl = dlg.querySelector('#portable-archive-estimate');
    if (archiveEl && dialogArchiveState) {
      setI18nText(archiveEl, dialogArchiveState.total > archiveLimit ? 'start.archiveEstimateOverLimit' : 'start.archiveEstimate', {
        size: formatBytes(dialogArchiveState.total), limit: formatBytes(archiveLimit)
      });
    }
  }
  onLanguageChange(() => { if (dlg.open) syncDialogStorageNotes(); });

  async function openDialog(blocking = false) {
    try { await runtime.probeOpfs?.(); } catch {}
    const st = runtime.store.getState();
    const savedFolder = await runtime.store.getSavedFolderInfo();
    const snap = await runtime.store.loadIdbSnapshot();
    dialogQuotaState = null;
    dialogArchiveState = null;
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.quota) dialogQuotaState = { usage: estimate.usage || 0, quota: estimate.quota };
    } catch {}
    if (runtime.isReady) {
      try {
        let total = runtime.getCatalog()?.exportBytes?.().byteLength || 0;
        for (const model of await runtime.store.listModelFiles(true)) total += (model.sizeBytes || 0) + (model.attSizeBytes || 0);
        for (const file of await runtime.store.listRegistryFiles()) total += file.sizeBytes || 0;
        for (const attachment of runtime.getCatalog().attachments.listAll()) total += attachment.sizeBytes || 0;
        dialogArchiveState = { total };
      } catch {}
    }
    let opfsInfo = null;
    try { opfsInfo = await runtime.store.getOpfsProjectInfo(); } catch {}

    dlg.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'portable-dialog-body';

    const h2 = document.createElement('h2');
    h2.translate = !runtime.isReady || st.projectName === '\u041d\u043e\u0432\u044b\u0439 \u043f\u0440\u043e\u0435\u043a\u0442' || st.projectName === 'New project';
    if (!runtime.isReady) setI18nText(h2, 'start.openProjectHeading');
    else if (st.projectName === '\u041d\u043e\u0432\u044b\u0439 \u043f\u0440\u043e\u0435\u043a\u0442') setI18nText(h2, 'start.newProjectDefault');
    else h2.textContent = st.projectName;

    const lead = document.createElement('p');
    lead.className = 'form-note';
    if (st.hasFolder) setI18nText(lead, st.mode === 'opfs' ? 'start.leadOpfs' : 'start.leadFolder', { name: st.folderName });
    else if (runtime.isReady) setI18nText(lead, 'start.leadMemory');
    else if (st.canUseFolderApi) setI18nText(lead, 'start.leadPickFolder');
    else setI18nText(lead, 'start.leadOpenFile');

    const errP = document.createElement('p');
    errP.className = 'form-error';
    errP.id = 'portable-open-error';
    errP.setAttribute('role', 'alert');
    errP.hidden = true;

    const grid = document.createElement('div');
    grid.className = 'portable-actions-grid';

    const runAction = async (fn, { file, trigger = document.activeElement } = {}) => {
      errP.hidden = true;
      errP.textContent = '';
      errP.removeAttribute('data-i18n');
      dlg.querySelector('[aria-describedby="portable-open-error"]')?.removeAttribute('aria-describedby');
      try {
        await fn();
      } catch (error) {
        if (error?.name === 'AbortError') return;
        let key = error?.projectOpenKey;
        if (!key && file) {
          if (runtime.store.getState().lastError) key = 'start.previousSaveFailed';
          else if (['NotFoundError', 'NotReadableError', 'NotAllowedError'].includes(error?.name)) key = 'start.readFileError';
          else key = /\.zip$/i.test(file.name) ? 'start.openZipError' : 'localApi.projectDbDamaged';
        }
        if (!dlg.open || !errP.isConnected) {
          toaster?.show(key ? t(key) : t('start.openProjectError'));
          return;
        }
        if (key) setI18nText(errP, key);
        else if (error?.name === 'NotAllowedError') setI18nText(errP, 'projectStore.folderAccessDenied');
        else setI18nText(errP, 'start.openProjectError');
        errP.hidden = false;
        if (dlg.contains(trigger)) {
          trigger.setAttribute('aria-describedby', errP.id);
          trigger.focus({ preventScroll: true });
        }
        errP.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (dlg.open) dlg.close();
      refreshBackup();
      await onProjectOpened?.();
      if (file) toaster?.show(t('start.openedDb', { name: file.name }));
    };

    const primary = document.createElement('div');
    primary.id = 'portable-start-primary';
    primary.className = 'portable-start-primary';
    const openPrimary = document.createElement('button');
    openPrimary.type = 'button'; openPrimary.className = 'primary-action';
    setI18nText(openPrimary, st.canUseFolderApi ? 'start.chooseFolder' : 'start.openFile');
    openPrimary.addEventListener('click', () => {
      if (st.canUseFolderApi) void runAction(() => runtime.openFolder());
      else sqliteInput.click();
    });
    const nameOptions = document.createElement('details');
    nameOptions.className = 'portable-name';
    const nameCaption = document.createElement('summary');
    setI18nText(nameCaption, 'journal.name');
    const projectName = document.createElement('input');
    projectName.id = 'portable-project-name';
    projectName.maxLength = 96;
    projectName.autocomplete = 'off';
    setI18nAriaLabel(projectName, 'journal.name');
    nameOptions.append(nameCaption, projectName);
    const newPrimary = document.createElement('button');
    newPrimary.type = 'button'; newPrimary.className = 'secondary-action';
    setI18nText(newPrimary, 'start.newEmpty');
    setI18nTitle(newPrimary, 'start.newEmptyTitle');
    newPrimary.addEventListener('click', () => void runAction(() => runtime.openEmptyProject(projectName.value.trim() || t('start.newProjectDefault'))));
    const demoPrimary = document.createElement('button');
    demoPrimary.type = 'button'; demoPrimary.className = 'secondary-action';
    setI18nText(demoPrimary, 'start.demoPrimary');
    setI18nTitle(demoPrimary, 'start.demoOpenHint');
    demoPrimary.addEventListener('click', () => {
      const demo = readPortableDemo();
      if (demo) { void runAction(() => runtime.openDemo(demo)); return; }
      toaster?.show(t('start.demoHint'));
      if (st.canUseFolderApi) void runAction(() => runtime.openFolder());
      else sqliteInput.click();
    });
    primary.append(openPrimary, nameOptions, newPrimary);
    const examples = document.createElement('fieldset');
    examples.className = 'start-examples';
    const caption = document.createElement('legend');
    setI18nText(caption, 'start.examples');
    const exercise = document.createElement('button');
    exercise.type = 'button';
    exercise.id = 'portable-exercise';
    exercise.className = 'secondary-action';
    setI18nText(exercise, 'ew03.open');
    exercise.addEventListener('click', openExercise);
    examples.append(caption, exercise, demoPrimary);

    if (savedFolder) {
      const recent = document.createElement('details');
      recent.className = 'portable-forget';
      const caption = document.createElement('summary');
      setI18nText(caption, 'journal.recent');
      const help = document.createElement('p');
      setI18nText(help, 'journal.recentNote');
      recent.append(caption, help);
      for (const item of await runtime.store.getRecentFolders()) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'secondary-action';
        setI18nText(remove, 'journal.forget', { name: item.name });
        remove.onclick = async () => {
          for (const button of recent.querySelectorAll('button')) button.disabled = true;
          try {
            await runtime.store.forgetRecentFolder(item.index, st.recentVersion);
            if (dlg.open) await openDialog(blocking);
          } catch {
            for (const button of recent.querySelectorAll('button')) button.disabled = false;
            toaster?.show(t('journal.removeError'));
          }
        };
        recent.append(remove);
      }
      grid.append(recent);
    }
    if (savedFolder && !st.hasFolder) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'detail-action';
      setI18nText(btn, 'start.resumeFolder', { name: savedFolder.name });
      btn.addEventListener('click', () => void runAction(() => runtime.resumeFolder()));
      grid.append(btn);
    }

    if (st.canUseOpfs && st.mode !== 'opfs') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'portable-open-opfs';
      btn.className = savedFolder && !st.hasFolder ? 'secondary-action' : 'detail-action';
      setI18nText(btn, opfsInfo ? 'start.opfsResume' : 'start.opfsOpen', { name: opfsInfo?.name || '' });
      btn.addEventListener('click', () => void runAction(() => (opfsInfo ? runtime.resumeOpfs() : runtime.openOpfs())));
      grid.append(btn);
    }

    if (st.canUseFolderApi) {
      const openSqlBtn = document.createElement('button');
      openSqlBtn.type = 'button';
      openSqlBtn.className = 'secondary-action';
      setI18nText(openSqlBtn, 'start.openFile');
      openSqlBtn.addEventListener('click', () => sqliteInput.click());
      primary.append(openSqlBtn);
    }

    const fileButton = primary.querySelector('[data-i18n="start.openFile"]');
    sqliteInput.onchange = () => {
      const file = sqliteInput.files?.[0];
      sqliteInput.value = '';
      if (file) void runAction(() => runtime.openSqliteFile(file), { file, trigger: fileButton });
    };
    primary.append(errP);

    if (snap && !runtime.isReady) {
      const snapBtn = document.createElement('button');
      snapBtn.type = 'button';
      snapBtn.className = 'secondary-action';
      setI18nText(snapBtn, 'start.restoreSnapshot', { name: snap.name });
      snapBtn.addEventListener('click', () => void runAction(() => runtime.openIdbSnapshot()));
      grid.append(snapBtn);
    }

    const brand = document.createElement('div');
    brand.className = 'portable-brand';
    const logo = document.createElement('span');
    logo.className = 'edwall-logo';
    logo.setAttribute('aria-hidden', 'true');
    const themes = document.getElementById('theme-open').cloneNode(true);
    themes.removeAttribute('id');
    setI18nTitle(themes, 'themes.ariaLabel');
    themes.addEventListener('click', openThemes);
    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'hdr-icon-btn settings-trigger';
    settingsBtn.setAttribute('aria-haspopup', 'dialog');
    setI18nAriaLabel(settingsBtn, 'settings.open');
    const settingsGlyph = document.createElement('span'); settingsGlyph.className = 'settings-glyph'; settingsGlyph.setAttribute('aria-hidden', 'true'); settingsGlyph.textContent = '⚙';
    const settingsLabel = document.createElement('span'); settingsLabel.className = 'settings-label'; setI18nText(settingsLabel, 'settings.button');
    settingsBtn.append(settingsGlyph, settingsLabel);
    settingsBtn.addEventListener('click', () => document.getElementById('settings-open')?.click());
    brand.append(logo, themes, languageButton(), settingsBtn);
    primary.append(examples);
    wrap.append(brand, h2, lead, primary, grid);
    const info = document.createElement('div');
    info.className = 'portable-storage-info';
    if (dialogQuotaState) {
      const line = document.createElement('p'); line.id = 'portable-storage-estimate'; line.className = 'form-note';
      info.append(line);
    }
    if (dialogArchiveState) {
      const line = document.createElement('p'); line.id = 'portable-archive-estimate'; line.className = 'form-note';
      info.append(line);
    }
    if (info.childElementCount) {
      wrap.insertBefore(info, grid);
      syncDialogStorageNotes();
    }

    if (runtime.isReady) {
      const history = document.createElement('button');
      history.id = 'portable-history-open';
      history.type = 'button';
      history.className = 'secondary-action';
      history.setAttribute('aria-haspopup', 'dialog');
      setI18nText(history, 'journal.title');
      history.onclick = async () => {
        try {
          const { showPortableHistory } = await import('./portable-history.js');
          if (dlg.open && history.isConnected) showPortableHistory(runtime);
        } catch { toaster?.show(t('journal.readError')); }
      };
      primary.prepend(history);
      const toolsRow = document.createElement('div');
      toolsRow.className = 'set-dialog-actions';
      toolsRow.style.marginTop = '16px';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'secondary-action';
      setI18nText(saveBtn, st.hasFolder ? 'start.saveFolderBtn' : 'start.downloadSqliteFull');
      saveBtn.addEventListener('click', saveCurrent);

      const archive = backupButton('start.downloadZip', 'secondary-action');
      dlg.addEventListener('close', () => exportButtons.delete(archive.update), { once: true });
      const zipBtn = archive.button;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'detail-action';
      setI18nText(closeBtn, 'common.close');
      closeBtn.addEventListener('click', () => dlg.close());

      toolsRow.append(saveBtn, zipBtn, closeBtn);
      wrap.append(toolsRow);
    } else if (!blocking) {
      const closeRow = document.createElement('div');
      closeRow.className = 'set-dialog-actions';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'secondary-action';
      setI18nText(closeBtn, 'common.cancel');
      closeBtn.addEventListener('click', () => dlg.close());
      closeRow.append(closeBtn);
      wrap.append(closeRow);
    }

    const licenses = document.querySelector('#component-notices');
    if (licenses) {
      const details = document.createElement('details');
      details.className = 'component-licenses';
      const label = document.createElement('summary');
      setI18nText(label, 'start.licensesSummary');
      details.append(label);
      details.addEventListener('toggle', () => {
        if (details.open && !details.querySelector('pre')) {
          const pre = document.createElement('pre');
          pre.translate = false;
          pre.textContent = licenses.content.textContent;
          details.append(pre);
        }
      });
      wrap.append(details);
    }
    dlg.append(wrap);
    syncDialogStorageNotes();
    if (document.fullscreenEnabled) {
      const heading = document.createElement('div');
      heading.className = 'portable-dialog-heading';
      h2.replaceWith(heading);
      heading.append(h2, dialogFullscreen);
    }
    if (!dlg.open) dlg.showModal();
  }

  return {
    open: openDialog,
    close: () => { if (dlg.open) dlg.close(); }
  };
}
