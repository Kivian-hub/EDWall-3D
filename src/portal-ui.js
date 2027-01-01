import { isLocalHttpUrl } from '../server/local-policy.mjs';
import {
  bindDialogFocusReturn,
  setI18nAriaLabel,
  setI18nPlaceholder,
  setI18nText,
  setI18nTitle,
  t,
  translateText
} from './i18n.js';
import { renderQrSvg } from './qr-svg.js';
import { apiFetch, isPortableMode, projectPrefix } from './transport.js';

const NET_KEY = '3d-portal-endpoints' + projectPrefix;

export function detectClientEnvironment() {
  const isTouchDevice = Boolean(window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0);
  document.documentElement.classList.toggle('is-touch-device', isTouchDevice);
  return { isTouchDevice };
}

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return t('common.unit.b', { value: bytes || 0 });
  if (bytes < 1024 * 1024) return t('common.unit.kb', { value: (bytes / 1024).toFixed(1) });
  if (bytes < 1024 * 1024 * 1024) return t('common.unit.mb', { value: (bytes / (1024 * 1024)).toFixed(1) });
  return t('common.unit.gb', { value: (bytes / (1024 * 1024 * 1024)).toFixed(2) });
}

export function createToaster() {
  let host = document.getElementById('portal-toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'portal-toast';
    host.className = 'portal-toast';
    host.setAttribute('role', 'status');
    host.hidden = true;
    document.body.append(host);
  }
  let timer;
  return {
    dismiss(key) {
      if (host.firstElementChild?.dataset.i18n !== key) return;
      clearTimeout(timer);
      host.hidden = true;
    },
    show(message, { undoLabel, onUndo, duration = 4500 } = {}) {
      clearTimeout(timer);
      host.replaceChildren();
      const span = document.createElement('span');
      if (message?.key) setI18nText(span, message.key, message.vars);
      else span.textContent = message;
      host.append(span);
      if (onUndo) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toast-undo-btn';
        if (undoLabel === undefined) setI18nText(btn, 'portalUi.undo');
        else btn.textContent = undoLabel;
        btn.addEventListener('click', () => {
          host.hidden = true;
          clearTimeout(timer);
          onUndo();
        });
        host.append(btn);
      }
      host.hidden = false;
      timer = setTimeout(() => { host.hidden = true; }, duration);
    }
  };
}

export function setupCommandPalette({ getItems, mountEl }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'cmd-palette-dialog';
  setI18nAriaLabel(dlg, 'palette.openLabel');
  bindDialogFocusReturn(dlg);
  const box = document.createElement('div');
  box.className = 'cmd-palette-box';
  const top = document.createElement('div');
  top.className = 'cmd-palette-top';
  const input = document.createElement('input');
  input.id = 'cmd-palette-input';
  input.type = 'search';
  input.setAttribute('role', 'combobox');
  setI18nAriaLabel(input, 'palette.searchAriaLabel');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'cmd-palette-list');
  input.setAttribute('aria-autocomplete', 'list');
  setI18nPlaceholder(input, 'palette.placeholder');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const esc = document.createElement('kbd');
  esc.textContent = 'Esc';
  top.append(input, esc);
  const listEl = document.createElement('div');
  listEl.id = 'cmd-palette-list';
  listEl.className = 'cmd-palette-list';
  listEl.setAttribute('role', 'listbox');
  setI18nAriaLabel(listEl, 'palette.resultsAriaLabel');
  box.append(top, listEl);
  dlg.append(box);
  document.body.append(dlg);
  let filtered = [];
  let activeIdx = 0;

  function render() {
    const q = input.value.trim().toLocaleLowerCase('ru');
    const all = getItems() || [];
    filtered = q
      ? all.filter((item) => {
          const raw = item.title + ' ' + (item.subtitle || '') + ' ' + (item.group || '');
          const localized = translateText(item.title) + ' ' + translateText(item.subtitle || '') + ' ' + translateText(item.group || '');
          return (raw + ' ' + localized).toLocaleLowerCase('ru').includes(q);
        }).slice(0, 40)
      : all.slice(0, 28);
    activeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));
    listEl.replaceChildren();
    if (!filtered.length) {
      input.removeAttribute('aria-activedescendant');
      const empty = document.createElement('p');
      empty.className = 'cmd-empty';
      setI18nText(empty, 'palette.empty');
      listEl.append(empty);
      return;
    }
    filtered.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'cmd-opt-' + idx;
      btn.className = 'cmd-item' + (idx === activeIdx ? ' active' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === activeIdx));
      const left = document.createElement('span');
      left.className = 'cmd-item-main';
      const title = document.createElement('strong');
      title.textContent = item.title;
      left.append(title);
      if (item.subtitle) {
        const sub = document.createElement('small');
        sub.textContent = item.subtitle;
        left.append(sub);
      }
      const badge = document.createElement('em');
      badge.className = 'cmd-item-group';
      badge.textContent = item.group || '';
      btn.append(left, badge);
      btn.addEventListener('click', () => {
        dlg.close();
        item.action?.();
      });
      listEl.append(btn);
    });
    input.setAttribute('aria-activedescendant', 'cmd-opt-' + activeIdx);
  }

  function open() {
    input.value = '';
    activeIdx = 0;
    render();
    dlg.showModal();
    input.focus();
  }

  input.addEventListener('input', () => { activeIdx = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      dlg.close();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = Math.min(filtered.length - 1, activeIdx + 1);
      render();
      listEl.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = Math.max(0, activeIdx - 1);
      render();
      listEl.querySelector('.cmd-item.active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      const chosen = filtered[activeIdx];
      dlg.close();
      chosen.action?.();
    }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  document.addEventListener('keydown', (e) => {
    if (!e.defaultPrevented && !e.isComposing && !e.altKey && !e.shiftKey &&
        (e.ctrlKey || e.metaKey) && e.code === 'KeyK' && !document.querySelector('dialog[open]:not(.cmd-palette-dialog)')) {
      e.preventDefault();
      if (dlg.open) dlg.close();
      else open();
    }
  });

  if (mountEl) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'hdr-cmd-btn';
    const labelSpan = document.createElement('span');
    setI18nText(labelSpan, 'palette.trigger');
    const kbd = document.createElement('kbd');
    kbd.textContent = 'Ctrl+K';
    trigger.append(labelSpan, kbd);
    setI18nTitle(trigger, 'palette.triggerTitle');
    trigger.addEventListener('click', open);
    mountEl.append(trigger);
  }
  return { open };
}

export function initNetworkDialog(mountEl, { panel } = {}) {
  if (isPortableMode()) {
    return { open: async () => {}, refresh: async () => null, getInfo: () => ({ portable: true }) };
  }
  let cachedInfo = null;
  try { cachedInfo = JSON.parse(localStorage.getItem(NET_KEY) || 'null'); } catch {}

  const host = panel || document.createElement('dialog');
  if (!panel) {
    host.className = 'set-dialog net-dialog';
    setI18nAriaLabel(host, 'network.dialogLabel');
    bindDialogFocusReturn(host);
    document.body.append(host);
  }

  function cachePublicInfo(info) {
    if (!info) return;
    const { lanToken: _secret, ...safe } = info;
    try { localStorage.setItem(NET_KEY, JSON.stringify(safe)); } catch {}
  }

  async function refreshNet() {
    try {
      const resp = await apiFetch('/api/network-info');
      if (resp.ok) {
        cachedInfo = await resp.json();
        cachePublicInfo(cachedInfo);
      }
    } catch {}
    return cachedInfo;
  }

  function currentMode() {
    const h = location.hostname;
    if (h === '127.0.0.1' || h === 'localhost') return t('network.modeLocal');
    return t('network.modeLan');
  }

  function renderDialog(info, statusMessage = '') {
    const pathAndHash = location.pathname + location.search + location.hash;
    const wrap = document.createElement('div');
    wrap.className = 'net-dialog-body';
    const h2 = document.createElement('h2');
    setI18nText(h2, 'network.heading');
    const sub = document.createElement('p');
    sub.className = 'form-note';
    sub.textContent = t('network.currentMode', { mode: currentMode(), origin: location.origin });
    wrap.append(h2, sub);

    if (statusMessage) {
      const msg = document.createElement('p');
      msg.className = 'form-note';
      msg.textContent = statusMessage;
      wrap.append(msg);
    }

    const cards = document.createElement('div');
    cards.className = 'net-qr-grid';
    const endpoints = [];
    if (isLocalHttpUrl(info?.lanUrl)) {
      endpoints.push({
        title: t('network.phoneTitle'),
        url: info.lanUrl,
        note: info.lanToken ? t('network.noteWithToken') : t('network.noteFastLan')
      });
    }

    if (!endpoints.length) {
      const p = document.createElement('p');
      setI18nText(p, 'network.defaultLocalOnly');
      cards.append(p);
    } else {
      for (const ep of endpoints) {
        const card = document.createElement('div');
        card.className = 'net-qr-card';
        const titleEl = document.createElement('strong');
        titleEl.textContent = ep.title;
        const n = document.createElement('small');
        n.textContent = ep.note;
        const cleanUrl = new URL(ep.url).origin + pathAndHash;
        const qrUrlObj = new URL(cleanUrl);
        if (info?.lanToken) qrUrlObj.searchParams.set('lan_token', info.lanToken);
        const qrUrl = qrUrlObj.href;
        const baseQrUrlObj = new URL(new URL(ep.url).origin + location.pathname);
        if (info?.lanToken) baseQrUrlObj.searchParams.set('lan_token', info.lanToken);
        let qr;
        try {
          qr = renderQrSvg(qrUrl, 136);
        } catch {
          try {
            qr = renderQrSvg(baseQrUrlObj.href, 136);
          } catch {
            qr = document.createElement('p');
            qr.className = 'form-note';
            setI18nText(qr, 'network.qrTooLong');
          }
        }
        const linkEl = document.createElement('a');
        linkEl.href = cleanUrl;
        linkEl.className = 'net-url-link';
        linkEl.textContent = cleanUrl;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'secondary-action';
        setI18nText(copyBtn, info?.lanToken ? 'network.copyWithKey' : 'network.copyAddress');
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(qrUrl);
            setI18nText(copyBtn, 'common.copied');
          } catch {
            setI18nText(copyBtn, 'common.copyFailed');
          }
        });
        card.append(titleEl, n, qr, linkEl, copyBtn);
        cards.append(card);
      }
    }
    wrap.append(cards);

    if (info?.storage) {
      const stor = document.createElement('p');
      stor.className = 'net-storage-note';
      stor.textContent = t('network.storageSummary', {
        ifc: formatBytes(info.storage.ifcBytes),
        mesh: formatBytes(info.storage.meshBytes)
      });
      wrap.append(stor);
    }

    const actions = document.createElement('div');
    actions.className = 'set-dialog-actions';
    if (info?.lanToggleSupported) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.id = 'net-lan-toggle';
      toggleBtn.className = info.lanEnabled ? 'secondary-action' : 'detail-action';
      setI18nText(toggleBtn, info.lanEnabled ? 'network.disableLan' : 'network.enableLan');
      toggleBtn.addEventListener('click', async () => {
        toggleBtn.disabled = true;
        try {
          const resp = await apiFetch('/api/network-config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !info.lanEnabled })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            renderDialog(info, data.error || t('network.updateError'));
            return;
          }
          cachedInfo = data;
          cachePublicInfo(cachedInfo);
          renderDialog(cachedInfo);
        } catch {
          renderDialog(info, t('network.connectError'));
        }
      });
      actions.append(toggleBtn);
    }
    const backupLink = document.createElement('a');
    backupLink.href = projectPrefix + '/api/backup.zip';
    backupLink.className = 'secondary-action net-action-link';
    setI18nText(backupLink, 'network.backupDownload');
    setI18nTitle(backupLink, 'network.backupTitle');
    actions.append(backupLink);
    if (!panel) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'detail-action';
      setI18nText(closeBtn, 'common.close');
      closeBtn.addEventListener('click', () => host.close());
      actions.append(closeBtn);
    }
    wrap.append(actions);
    host.replaceChildren(wrap);
    if (!panel && !host.open) host.showModal();
  }

  async function open() {
    if (panel && !host.childElementCount) setI18nText(host, 'network.checking');
    const info = await refreshNet();
    renderDialog(info);
  }

  if (mountEl) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hdr-icon-btn hdr-net-btn';
    setI18nText(btn, 'network.button');
    const mode = currentMode();
    setI18nTitle(btn, 'network.buttonTitle', { mode });
    setI18nAriaLabel(btn, 'network.buttonTitle', { mode });
    btn.addEventListener('click', () => void open());
    mountEl.append(btn);
  }
  void refreshNet();
  return { open, refresh: refreshNet, getInfo: () => cachedInfo };
}

export function openTagQrDialog(tagCode, tagTitle) {
  let dlg = document.getElementById('tag-qr-dialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'tag-qr-dialog';
    dlg.className = 'set-dialog tag-qr-dialog';
    dlg.setAttribute('aria-labelledby', 'tag-qr-title');
    bindDialogFocusReturn(dlg);
    document.body.append(dlg);
  }
  let baseUrl = location.origin;
  try {
    const net = JSON.parse(localStorage.getItem(NET_KEY) || 'null');
    if ((location.hostname === '127.0.0.1' || location.hostname === 'localhost') && isLocalHttpUrl(net?.lanUrl)) {
      baseUrl = new URL(net.lanUrl).origin;
    }
  } catch {}
  const targetUrl = `${baseUrl}${projectPrefix || '/'}?tag=${encodeURIComponent(tagCode)}`;
  dlg.replaceChildren();
  const h2 = document.createElement('h2');
  h2.id = 'tag-qr-title';
  h2.textContent = t('portalUi.qrTag', { code: tagCode });
  const note = document.createElement('p');
  note.className = 'form-note';
  note.textContent = tagTitle || t('portalUi.qrHint');
  const qrWrap = document.createElement('div');
  qrWrap.className = 'tag-qr-preview';
  qrWrap.append(renderQrSvg(targetUrl, 196));
  const urlP = document.createElement('p');
  urlP.className = 'tag-qr-url';
  urlP.textContent = targetUrl;
  const actions = document.createElement('div');
  actions.className = 'set-dialog-actions';
  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'secondary-action';
  printBtn.textContent = t('portalUi.printTag');
  printBtn.addEventListener('click', () => {
    const w = window.open('', '_blank', 'width=420,height=520');
    if (!w) return;
    const doc = w.document;
    doc.title = 'QR ' + tagCode;
    doc.body.style.cssText = 'font-family:Segoe UI,sans-serif;text-align:center;padding:24px;overflow-wrap:anywhere';
    const heading = doc.createElement('h1');
    heading.textContent = tagCode;
    const title = doc.createElement('p');
    title.textContent = tagTitle || '';
    doc.body.append(heading, title, qrWrap.cloneNode(true), urlP.cloneNode(true));
    w.print();
  });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'detail-action';
  closeBtn.textContent = t('portalUi.close');
  closeBtn.addEventListener('click', () => dlg.close());
  actions.append(printBtn, closeBtn);
  dlg.append(h2, note, qrWrap, urlP, actions);
  dlg.showModal();
}

export function createConfirmDialog() {
  const dlg = document.getElementById('confirm-dialog');
  const titleEl = document.getElementById('confirm-title');
  const noteEl = document.getElementById('confirm-note');
  const cancelBtn = document.getElementById('confirm-cancel');
  const submitBtn = document.getElementById('confirm-submit');
  const form = document.getElementById('confirm-form');
  let resolver = null;

  function settle(result) {
    if (!resolver) return;
    const fn = resolver;
    resolver = null;
    if (dlg?.open) dlg.close();
    fn(result);
  }

  cancelBtn?.addEventListener('click', () => settle(false));
  dlg?.addEventListener('cancel', (event) => {
    event.preventDefault();
    settle(false);
  });
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    settle(true);
  });

  return function confirmAction({
    title = t('portalUi.confirmTitle'),
    message = '',
    confirmLabel = t('portalUi.delete'),
    danger = true
  } = {}) {
    if (!dlg) return Promise.resolve(false);
    if (resolver) settle(false);
    if (titleEl) titleEl.textContent = title;
    if (noteEl) noteEl.textContent = message;
    if (submitBtn) {
      submitBtn.textContent = confirmLabel;
      submitBtn.classList.toggle('danger-submit', Boolean(danger));
    }
    return new Promise((resolve) => {
      resolver = resolve;
      dlg.showModal();
      cancelBtn?.focus();
    });
  };
}

export function registerPwa() {
  if (!isPortableMode() && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}
