import { t } from './i18n.js';
export function el(type, text = '', className) {
  const node = document.createElement(type);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function action(text, run, primary = false) {
  const node = el('button', text, primary ? 'detail-action' : 'secondary-action');
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

export function field(title, control) {
  const label = el('label', title);
  label.append(control);
  return label;
}

export function selector(title, options, selected, changed) {
  const select = el('select');
  select.setAttribute('aria-label', title);
  select.replaceChildren(...options.map(([value, label]) => new Option(label, String(value))));
  if (selected != null) select.value = String(selected);
  select.addEventListener('change', () => changed(select.value));
  return field(title, select);
}

export function historySection(history) {
  const decisionLabels = { confirm: t('nwd.decisionConfirm'), reject: t('nwd.decisionReject'), revoke: t('nwd.decisionRevoke'), auto: t('nwd.decisionAuto'), apply: t('nwd.decisionApply') };
  const details = el('details');
  if (!history?.length) { details.hidden = true; return details; }
  details.append(el('summary', t('nwd.history', { count: history.length })));
  for (const event of history) {
    const ref = event.candidate;
    const when = new Date(event.at);
    const time = Number.isFinite(when.getTime()) ? when.toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : 'ru-RU') : event.at;
    const line = [decisionLabels[event.action] || event.action, time, event.reason,
      ref && t('nwd.node', { id: ref.id }), ref?.path, event.ids?.length && t('nwd.nodes', { ids: event.ids.join(', ') })].filter(Boolean);
    details.append(el('p', line.join(' · ')));
  }
  return details;
}

export function evidence(ref, code, modelLabel, scope) {
  const dl = el('dl', '', 'nwd-evidence');
  const pairs = [
    [t('nwd.codeInRegistry'), code],
    [t('nwd.file'), modelLabel(ref.model)],
    ['SHA-256', ref.revision || t('nwd.hashNotSaved')],
    [t('nwd.reviewScope'), scope || ref.scope || ref.branch || t('nwd.searchScopeNotRecorded')],
    [t('nwd.objectBranch'), ref.path?.split(' › ')[0]],
    [t('nwd.basis'), { selected: t('nwd.basisSelected'), registry: t('nwd.basisRegistry'),
      native: t('nwd.basisNative'), name: t('nwd.basisName'), property: t('nwd.basisProperty') }[ref.basis]],
    [t('nwd.nwdField'), ref.property ? [ref.property.group, ref.property.name].filter(Boolean).join(' / ') : t('nwd.nodeName')],
    [t('nwd.sourceValue'), ref.property ? ref.property.value : ref.name],
    [t('nwd.treePath'), ref.path], [t('nwd.nodeId'), ref.id], [t('nwd.nwdGuid'), ref.nativeGuid], [t('nwd.geometryElements'), ref.geometry]
  ];
  for (const [name, value] of pairs) {
    if (value === undefined || value === null || value === '') continue;
    dl.append(el('dt', name), el('dd', String(value)));
  }
  return dl;
}

// Opening the scene keeps the actual form and candidate selection intact.
export function setupCandidatePreview(onPreview) {
  const back = document.getElementById('nwd-return-review');
  let owner;
  let generation = 0;
  back.addEventListener('click', () => {
    back.hidden = true;
    if (owner && !owner.open) owner.showModal();
  });
  return async function preview(dialog, ref, error, trigger) {
    const ticket = ++generation;
    const current = () => generation === ticket && dialog.open && trigger.isConnected;
    error.hidden = false;
    error.textContent = t('nwd.openingNode', { id: ref.id });
    trigger.disabled = true;
    try {
      await onPreview(ref, current);
      if (!current()) return;
      error.hidden = true;
      owner = dialog;
      dialog.close();
      back.hidden = false;
      back.focus({ preventScroll: true });
    } catch (failure) {
      if (current()) error.textContent = failure.message;
    } finally { trigger.disabled = false; }
  };
}

export function decisionControls({ buttons, commit, error, draft = '', onDraft }) {
  const group = el('div', '', 'nwd-decision');
  const reason = el('textarea');
  reason.rows = 2;
  reason.maxLength = 1000;
  reason.value = draft;
  if (onDraft) reason.addEventListener('input', () => onDraft(reason.value));
  group.append(field(t('nwd.decisionReason'), reason));
  const actions = el('div', '', 'selection-actions');
  for (const [kind, label] of buttons) {
    actions.append(action(label, async () => {
      const explanation = reason.value.trim();
      if (!explanation && kind !== 'confirm') {
        error.textContent = t('nwd.reasonRequired');
        error.hidden = false;
        reason.focus();
        return;
      }
      error.hidden = true;
      const controls = [...actions.querySelectorAll('button')];
      controls.forEach(button => { button.disabled = true; });
      try { await commit(kind, explanation); }
      catch (failure) { error.textContent = failure.message; error.hidden = false; }
      finally { controls.forEach(button => { button.disabled = false; }); }
    }, kind === 'confirm'));
  }
  group.append(actions);
  return group;
}
