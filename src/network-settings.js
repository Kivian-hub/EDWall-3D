import './network-settings.css';
import { networkRuntime } from './network-runtime.js';
import { bindDialogFocusReturn, onLanguageChange, t } from './i18n.js';
import { createAllowlistEntry } from '../core/network/allowlist.mjs';

const MODES = ['local', 'lan', 'internet'];
let dialog = null;
let section = null;
let indicator = null;
let notice = null;
let pendingFocus = null;
let subscribed = false;
let confirmHelper = null;
let fallbackConfirmDlg = null;

function askConfirm(message, title = t('portalUi.confirmTitle')) {
  if (confirmHelper) {
    return confirmHelper({ title, message, confirmLabel: t('common.apply'), danger: false });
  }
  if (!fallbackConfirmDlg) {
    fallbackConfirmDlg = document.createElement('dialog');
    fallbackConfirmDlg.className = 'set-dialog';
    fallbackConfirmDlg.setAttribute('aria-labelledby', 'network-confirm-title');
    bindDialogFocusReturn(fallbackConfirmDlg);
    document.body.append(fallbackConfirmDlg);
  }
  return new Promise(resolve => {
    const h2 = node('h2', '', title);
    h2.id = 'network-confirm-title';
    const p = node('p', '', message);
    const actions = node('div', 'set-dialog-actions');
    const cancel = node('button', 'secondary-action', t('common.cancel'));
    cancel.type = 'button';
    const ok = node('button', 'detail-action', t('common.apply'));
    ok.type = 'button';
    let settled = false;
    const settle = value => {
      if (settled) return;
      settled = true;
      if (fallbackConfirmDlg.open) fallbackConfirmDlg.close();
      resolve(value);
    };
    cancel.addEventListener('click', () => settle(false));
    ok.addEventListener('click', () => settle(true));
    fallbackConfirmDlg.oncancel = event => { event.preventDefault(); settle(false); };
    actions.append(cancel, ok);
    fallbackConfirmDlg.replaceChildren(h2, p, actions);
    fallbackConfirmDlg.showModal();
    cancel.focus();
  });
}

function isLocked() {
  return typeof window !== 'undefined' && window.__TECTUM_DEMO__ === true;
}

function modeLabel(mode) { return t('networkMode.mode.' + mode); }
function scopeLabel(scope) { return t('networkMode.scope.' + scope); }
function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function networkErrorText(error) {
  const code = error?.code;
  if (code) {
    const key = 'networkMode.error.' + code;
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return t('networkMode.errorGeneric', { message: error?.message || String(error) });
}

function setNotice(text, isError = false) { notice = text ? { text, isError } : null; }

function updateIndicator() {
  if (!indicator) return;
  const mode = networkRuntime.getMode();
  indicator.textContent = modeLabel(mode);
  indicator.dataset.mode = mode;
  const label = t('networkMode.indicatorLabel', { mode: modeLabel(mode) });
  indicator.title = label;
  indicator.setAttribute('aria-label', label);
}

async function changeMode(mode) {
  if (mode === networkRuntime.getMode()) return;
  if (isLocked()) { setNotice(t('networkMode.liveOnly'), true); renderSection(); return; }
  if (mode !== 'local' && !await askConfirm(t('networkMode.confirm.' + mode))) { renderSection(); return; }
  setNotice(t('networkMode.changed', { mode: modeLabel(mode) }));
  try { networkRuntime.setMode(mode); } catch (error) { setNotice(networkErrorText(error), true); renderSection(); }
}

async function addOriginFromForm(form) {
  const url = form.elements.namedItem('network-origin-url').value.trim();
  const consumer = form.elements.namedItem('network-origin-consumer').value.trim();
  const label = form.elements.namedItem('network-origin-label').value.trim();
  const reason = form.elements.namedItem('network-origin-reason').value.trim();
  const mode = networkRuntime.getMode();
  if (mode === 'local') return;
  let entry;
  try {
    entry = createAllowlistEntry({ url, scope: mode, label, consumer, reason });
  } catch (error) { setNotice(networkErrorText(error), true); renderSection(); return; }
  if (!await askConfirm(t('networkMode.confirmOrigin', { origin: entry.origin, consumer: entry.consumer, scope: scopeLabel(entry.scope) }))) return;
  try {
    networkRuntime.addAllowlist(entry);
    setNotice(t('networkMode.approved', { origin: entry.origin }));
  } catch (error) { setNotice(networkErrorText(error), true); }
  renderSection();
}

function buildAllowlist(entries, mode) {
  const block = node('div', 'network-allowlist-block');
  block.append(node('h4', 'network-subheading', t('networkMode.allowlistHeading')));
  if (!entries.length) block.append(node('p', 'settings-hint', t('networkMode.noOrigins')));
  if (entries.length) {
    const list = node('ul', 'network-allowlist');
    for (const entry of entries) {
      const li = node('li', 'network-allowlist-item');
      const main = node('div', 'network-allowlist-main');
      main.append(node('code', 'network-origin', entry.origin));
      main.append(node('span', 'network-allowlist-meta', t('networkMode.entryDetails', {
        scope: scopeLabel(entry.scope), consumer: entry.consumer, label: entry.label || '', addedAt: entry.addedAt, reason: entry.reason || ''
      })));
      const revoke = node('button', 'secondary-action network-revoke', t('networkMode.revoke'));
      revoke.type = 'button';
      revoke.setAttribute('aria-label', t('networkMode.revokeOrigin', { origin: entry.origin }));
      revoke.addEventListener('click', () => {
        setNotice(t('networkMode.revoked'));
        networkRuntime.removeAllowlist(entry.key);
      });
      li.append(main, revoke);
      list.append(li);
    }
    block.append(list);
  }
  if (mode === 'local' || isLocked()) {
    block.append(node('p', 'settings-hint', t('networkMode.addOnlyWide')));
    return block;
  }
  const form = node('form', 'network-approval-form');
  form.noValidate = true;
  const fields = [
    ['network-origin-url', 'networkMode.originUrl'], ['network-origin-consumer', 'networkMode.originConsumer'],
    ['network-origin-label', 'networkMode.originLabel'], ['network-origin-reason', 'networkMode.originReason']
  ];
  for (const [id, labelKey] of fields) {
    const field = node('label', 'settings-field');
    field.htmlFor = id;
    field.textContent = t(labelKey);
    const input = node('input', 'network-field-input');
    input.id = id; input.name = id; input.type = 'text';
    input.autocomplete = 'off';
    field.append(input);
    form.append(field);
  }
  const add = node('button', 'secondary-action', t('networkMode.addOrigin'));
  add.type = 'submit';
  form.append(add);
  form.addEventListener('submit', (event) => { event.preventDefault(); void addOriginFromForm(form); });
  block.append(form);
  return block;
}

function buildEgress(entries) {
  const details = node('details', 'network-egress-block');
  details.id = 'network-egress';
  const summary = node('summary', 'network-egress-summary', t('networkMode.egressHeading') + ' (' + entries.length + ')');
  details.append(summary);
  details.append(node('p', 'settings-hint', t('networkMode.egressNote')));
  if (!entries.length) details.append(node('p', 'settings-hint', t('networkMode.egressEmpty')));
  if (entries.length) {
    details.append(node('p', 'settings-hint', t('networkMode.totalEntries', { shown: Math.min(20, entries.length), total: entries.length })));
    const list = node('ol', 'network-egress-list');
    for (const entry of [...entries].slice(-20).reverse()) {
      const bytes = entry.responseBytes == null ? t('networkMode.bytesUnknown') : String(entry.responseBytes);
      const line = t('networkMode.egressLine', {
        at: entry.at, origin: entry.origin || '', consumer: entry.consumer || '', purpose: entry.purpose || '',
        method: entry.method || '', responseBytes: bytes, result: entry.result || '', status: entry.status == null ? '' : entry.status,
        code: entry.code || ''
      });
      const li = node('li', 'network-egress-entry', line);
      li.dataset.result = entry.result || '';
      list.append(li);
    }
    details.append(list);
  }
  const clear = node('button', 'secondary-action', t('networkMode.clearLog'));
  clear.type = 'button';
  clear.addEventListener('click', () => { setNotice(t('networkMode.clearLogDone')); networkRuntime.clearEgress(); renderSection(); });
  details.append(clear);
  return details;
}

function renderSection() {
  if (!section) return;
  const mode = networkRuntime.getMode();
  const entries = networkRuntime.getAllowlist();
  const egress = networkRuntime.getEgress();
  const wrap = document.createDocumentFragment();
  const heading = node('h3', 'settings-section-title', t('networkMode.heading'));
  heading.id = 'settings-network-mode-title';
  wrap.append(heading);
  wrap.append(node('p', 'settings-hint', t('networkMode.intro')));
  const fieldset = node('fieldset', 'network-mode-options');
  const legend = node('legend', 'network-mode-legend', t('networkMode.legend'));
  fieldset.append(legend);
  for (const option of MODES) {
    const label = node('label', 'network-mode-option');
    const input = node('input');
    input.type = 'radio'; input.name = 'network-connection-mode'; input.id = 'network-mode-' + option; input.value = option;
    input.checked = option === mode;
    input.disabled = isLocked() && option !== 'local';
    input.setAttribute('aria-describedby', 'network-mode-hint-' + option);
    input.addEventListener('change', () => { if (input.checked) void changeMode(option); });
    const copy = node('span', 'network-mode-copy');
    copy.append(node('strong', '', modeLabel(option)));
    const hint = node('span', 'settings-hint network-mode-hint', t('networkMode.hint.' + option));
    hint.id = 'network-mode-hint-' + option;
    copy.append(hint);
    label.append(input, copy);
    fieldset.append(label);
  }
  wrap.append(fieldset);
  if (isLocked()) wrap.append(node('p', 'settings-hint', t('networkMode.liveOnly')));
  if (notice) {
    const p = node('p', 'network-notice' + (notice.isError ? ' is-error' : ''), notice.text);
    p.setAttribute('role', 'status');
    wrap.append(p);
  }
  wrap.append(buildAllowlist(entries, mode));
  wrap.append(buildEgress(egress));
  const forget = node('button', 'secondary-action', t('networkMode.forgetSecrets'));
  forget.type = 'button';
  forget.id = 'network-forget-secrets';
  forget.addEventListener('click', () => { networkRuntime.clearSessionSecrets(); setNotice(t('networkMode.secretsCleared')); renderSection(); });
  wrap.append(forget, node('p', 'settings-hint', t('networkMode.sessionNote')));
  section.replaceChildren(wrap);
  if (pendingFocus) {
    const target = document.getElementById(pendingFocus);
    pendingFocus = null;
    if (target) target.focus();
  }
}

export function setupNetworkModeSettings(mountSelector = '#header-utilities', { confirmAction } = {}) {
  if (confirmAction) confirmHelper = confirmAction;
  if (subscribed) return;
  dialog = document.getElementById('settings-dialog');
  const mount = document.querySelector(mountSelector);
  if (!dialog || !mount) return;
  section = node('section', 'settings-section network-mode-section');
  section.id = 'settings-network-mode';
  section.setAttribute('aria-labelledby', 'settings-network-mode-title');
  dialog.append(section);
  indicator = node('button', 'network-mode-indicator');
  indicator.type = 'button';
  indicator.id = 'network-mode-indicator';
  indicator.setAttribute('aria-haspopup', 'dialog');
  indicator.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
    section.scrollIntoView({ block: 'start' });
    const selected = section.querySelector('input[name=network-connection-mode]:checked');
    selected?.focus();
  });
  mount.append(indicator);
  networkRuntime.subscribe(() => { updateIndicator(); if (dialog.open) renderSection(); });
  onLanguageChange(() => { updateIndicator(); if (dialog.open) renderSection(); });
  subscribed = true;
  updateIndicator();
  renderSection();
}
