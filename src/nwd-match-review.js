import { showBatch } from './nwd-batch.js';
import { action, decisionControls, el, evidence, historySection, selector, setupCandidatePreview } from './nwd-evidence.js';
import { setupRevisionReview } from './nwd-revision-review.js';
import { t } from './i18n.js';

export function setupNwdMatchReview(callbacks) {
  const open = document.getElementById('nwd-review-open');
  const dialog = document.getElementById('nwd-review-dialog');
  const list = document.getElementById('nwd-review-list');
  const error = document.getElementById('nwd-review-error');
  const preview = setupCandidatePreview(callbacks.onPreview);
  const modelLabel = filename => callbacks.getModels().find(model => model.filename === filename)?.name || filename;
  setupRevisionReview(callbacks, preview, modelLabel);
  let rows = [];
  let code;
  let picked = 0;
  let compared;
  let status = '';
  let filter = 'all';
  const drafts = new Map();

  function pick(row) {
    code = row.code;
    picked = row.selected ?? 0;
    compared = undefined;
    status = '';
  }

  function restoreSelect(label) {
    list.querySelector('select[aria-label="' + label + '"]')?.focus({ preventScroll: true });
  }

  function candidateComparison(primary, secondary) {
    const table = el('table', '', 'nwd-comparison');
    table.setAttribute('aria-label', t('nwdMatch.candidateComparison'));
    const head = table.createTHead().insertRow();
    for (const title of [t('nwdMatch.attribute'), t('nwdMatch.selectedCandidate'), t('nwdMatch.otherCandidate')]) {
      const titleCell = el('th', title);
      titleCell.scope = 'col';
      head.append(titleCell);
    }
    const property = ref => ref.property ? [ref.property.group, ref.property.name].filter(Boolean).join(' / ') : t('nwd.nodeName');
    for (const [label, left, right] of [
      [t('nwdMatch.model'), modelLabel(primary.model), modelLabel(secondary.model)],
      [t('nwd.sourceValue'), primary.property?.value ?? primary.name, secondary.property?.value ?? secondary.name],
      [t('nwd.nwdField'), property(primary), property(secondary)],
      [t('nwd.treePath'), primary.path, secondary.path],
      [t('nwd.nodeId'), primary.id, secondary.id],
      [t('nwd.geometryElements'), primary.geometry, secondary.geometry]
    ]) {
      const row = table.tBodies[0]?.insertRow() ?? table.createTBody().insertRow();
      const titleCell = el('th', label);
      titleCell.scope = 'row';
      row.append(titleCell);
      for (const value of [left, right]) {
        const cell = row.insertCell();
        const text = value == null || value === '' ? '—' : String(value);
        if (left !== right) cell.append(el('mark', text));
        else cell.textContent = text;
      }
    }
    return table;
  }

  function render() {
    list.replaceChildren();
    error.hidden = true;
    open.hidden = !rows.length;
    const pending = rows.filter(row => row.selected == null).length;
    const summary = document.getElementById('nwd-review-summary');
    if (summary) summary.textContent = rows.length ? t('nwdMatch.summary', { confirmed: rows.length - pending, pending }) : t('nwdMatch.noSaved');
    open.textContent = pending ? t('nwdMatch.reviewMatches', { count: pending }) : t('nwdMatch.nwdLinks', { count: rows.length });
    if (!rows.length) { list.append(el('p', t('nwdMatch.noSavedMatches'))); return; }
    if (pending) list.append(action(t('nwdMatch.selectSeveral'), () => {
      error.hidden = true;
      showBatch({ list, rows, commit:callbacks.onDecision, close:message=>{
        if (typeof message === 'string') {
          filter='confirmed';
          const first=rows.find(row=>row.selected != null);
          if (first) pick(first);
          status=message;
        }
        render();
      }});
    }));
    list.append(selector(t('nwdMatch.linkStatus'), [
      ['all', t('nwdRev.all') + ' · ' + rows.length], ['pending', t('nwdRev.statusReview') + ' · ' + pending], ['confirmed', t('nwdMatch.confirmedLinks') + ' · ' + (rows.length - pending)]
    ], filter, value => { filter = value; render(); restoreSelect(t('nwdMatch.linkStatus')); }));
    const visible = rows.filter(item => filter === 'all' || (item.selected == null ? filter === 'pending' : filter === 'confirmed'));
    if (!visible.length) { list.append(el('p', t('nwdMatch.noMatchesInSection'))); return; }
    const row = visible.find(item => item.code === code) || visible.find(item => item.selected == null) || visible[0];
    if (row.code !== code) pick(row);
    code = row.code;
    list.append(selector(t('nwdRev.registerTag'), visible.map(item => [item.code,
      item.code + (item.selected == null ? t('nwdMatch.inReviewSuffix') : t('nwdMatch.linkSavedSuffix'))]), code, value => {
      pick(visible.find(item => item.code === value));
      render();
      restoreSelect(t('nwdRev.registerTag'));
    }));
    const outstanding = rows.filter(item => item.selected == null);
    const next = outstanding.find(item => item.code !== code && item.code.localeCompare(code) > 0)
      || outstanding.find(item => item.code !== code);
    if (next) list.append(action(t('nwdMatch.nextToReview'), () => {
      filter = 'pending';
      pick(next);
      render();
      restoreSelect(t('nwdRev.registerTag'));
    }));
    if (status) {
      const message = el('p', status);
      message.setAttribute('role', 'status');
      list.append(message);
    }
    const candidates = row.candidates;
    if (!candidates.length) { list.append(historySection(row.history)); return; }
    if (!candidates[picked]) picked = 0;
    const ref = candidates[picked];
    const lastDecision = row.history?.at(-1);
    list.append(el('p', row.selected == null ? t('nwdMatch.reviewCandidateSearch') :
      lastDecision?.action === 'confirm' ? t('nwdMatch.confirmedManual') : t('nwdMatch.confirmedExact'),'form-note'));
    if (ref.parts) list.append(el('p', (ref.assembly==='alt' ? t('nwdMatch.altHint') :
      ref.assembly==='numbered' ? t('nwdMatch.numberedHint') : t('nwdMatch.hierarchyHint'))+
      t('nwdMatch.partsComposition', { included: ref.geometry, total: ref.total, excluded: ref.total - ref.geometry })));
    list.append(selector(t('nwdMatch.candidate'), candidates.map((item, index) => [index, (index + 1) + '. ' +
      (item.name || t('nwdMatch.node')) + ' · ' + modelLabel(item.model) + ' · ' + item.id]), picked, value => {
      picked = Number(value); status = ''; render();
      restoreSelect(t('nwdMatch.candidate'));
    }));
    if (row.count > candidates.length) list.append(el('p', t('nwdMatch.savedVariants', { shown: candidates.length, total: row.count })));
    if (candidates.length > 1) {
      const choices = candidates.flatMap((item, index) => index === picked ? [] : [[index,
        (index + 1) + '. ' + (item.name || t('nwdMatch.node')) + ' · ' + modelLabel(item.model) + ' · ' + item.id]]);
      if (compared === picked || !candidates[compared]) compared = choices[0][0];
      list.append(selector(t('nwdMatch.compareWithCandidate'), choices, compared, value => {
        compared = Number(value);
        render();
        restoreSelect(t('nwdMatch.compareWithCandidate'));
      }), candidateComparison(ref, candidates[compared]));
      const details = el('details');
      details.append(el('summary', t('nwdMatch.selectedCandidateDetails')), evidence(ref, row.code, modelLabel, row.scope));
      list.append(details);
      const counterpart = action(t('nwdMatch.showOtherCandidate'), () => preview(dialog, candidates[compared], error, counterpart));
      list.append(counterpart);
    } else list.append(evidence(ref, row.code, modelLabel, row.scope));
    const show = action(t('nwdRev.showOnModel'), () => preview(dialog, ref, error, show));
    list.append(show);
    const last = row.history?.findLast(event => event.candidate?.id === ref.id && event.candidate?.model === ref.model &&
      event.candidate?.revision === ref.revision && event.candidate?.path === ref.path);
    const rejected = last?.action === 'reject';
    const buttons = row.selected === picked ? [['revoke', t('nwdRev.revoke')]] :
      row.selected == null && !rejected ? [...(ref.geometry ? [['confirm', t('nwdRev.confirm')]] : []), ['reject', t('nwdRev.reject')]] : [];
    const draftKey = JSON.stringify([code, ref.model, ref.revision, ref.id]);
    if (buttons.length) list.append(decisionControls({ buttons, error, draft: drafts.get(draftKey),
      onDraft: value => drafts.set(draftKey, value), commit: async (kind, reason) => {
      await callbacks.onDecision({ code: row.code, action: kind, candidate: ref, reason });
      drafts.delete(draftKey);
      status = kind === 'confirm' ? t('nwdMatch.linkConfirmed') : kind === 'reject' ? t('nwdMatch.candidateRejected') : t('nwdMatch.confirmationRevoked');
      render();
      restoreSelect(t('nwdRev.registerTag'));
    } }));
    else list.append(el('p', rejected ? t('nwdMatch.candidateRejectedWithReason', { reason: last.reason }) :
      t('nwdMatch.revokeFirst')));
    list.append(historySection(row.history));
  }
  open.addEventListener('click', () => {
    status = '';
    filter = rows.some(row => row.selected == null) ? 'pending' : 'all';
    render();
    dialog.showModal();
  });
  document.getElementById('nwd-review-close').addEventListener('click', () => dialog.close());
  return { update(matches) { rows = matches; render(); } };
}
