import { bindDialogFocusReturn, currentLanguage, t } from './i18n.js';
import { listEntries, propose, decide, previewTransfer, readPacket } from './portable-journal.js';
import { appendTransferSummary } from './transfer-summary.js';

function append(parent, tag, text = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  parent.append(el);
  return el;
}

function button(parent, key, action) {
  const el = append(parent, 'button', t(key));
  el.type = 'button';
  el.className = 'secondary-action';
  el.onclick = action;
  return el;
}

function field(form, key, max) {
  const label = append(form, 'label', t(key));
  const input = append(label, max > 240 ? 'textarea' : 'input');
  input.name = key.split('.')[1];
  input.maxLength = max;
  input.required = true;
  input.autocomplete = 'off';
  return input;
}

const time = value => new Date(value).toLocaleString(currentLanguage(), { timeZone: 'UTC' }) + ' UTC';
const errors = {
  PROJECT_MISMATCH: 'journal.mismatch', REVISION_UNAVAILABLE: 'journal.missing',
  IDENTITY_CONFLICT: 'journal.conflict', STALE_REVISION: 'journal.stale', INVALID_INPUT: 'journal.required'
};

export function showPortableHistory(runtime) {
  const project = runtime.getCatalog();
  const { projectName } = runtime.store.getState();
  const dialog = bindDialogFocusReturn(document.createElement('dialog'));
  dialog.id = 'portable-history';
  dialog.className = 'set-dialog proposal-history portable-history';
  dialog.translate = false;
  dialog.setAttribute('aria-labelledby', 'portable-history-heading');
  const header = append(dialog, 'header');
  append(header, 'h2', t('journal.title')).id = 'portable-history-heading';
  button(header, 'common.close', () => dialog.close());
  append(dialog, 'strong', projectName);
  append(dialog, 'p', t('journal.note')).className = 'form-note';

  const add = append(dialog, 'details');
  append(add, 'summary', t('journal.propose'));
  const form = append(add, 'form');
  const author = field(form, 'journal.author', 100);
  const title = field(form, 'journal.topic', 240);
  button(form, 'journal.add').type = 'submit';
  form.onsubmit = event => {
    event.preventDefault();
    if (write(db => propose(db, { title: title.value, author: author.value }))) {
      form.reset();
      add.open = false;
    }
  };

  const transfers = append(dialog, 'details');
  append(transfers, 'summary', t('journal.check'));
  append(transfers, 'p', t('journal.packageNote')).className = 'form-note';
  const file = append(transfers, 'input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.setAttribute('aria-label', t('journal.check'));
  const preview = append(transfers, 'div');
  const notice = append(dialog, 'p');
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  const list = append(dialog, 'div');
  function tell(key) {
    notice.textContent = t(key);
    notice.focus();
  }
  function write(action) {
    try {
      runtime.updateJournal(project, action);
    } catch (error) {
      tell(errors[error.code] || 'journal.writeError');
      return false;
    }
    render();
    tell('journal.added');
    return true;
  }
  file.onchange = async () => {
    const selected = file.files[0];
    preview.replaceChildren();
    notice.textContent = '';
    if (!selected) return;
    if (selected.size > 16 * 1024 * 1024) return tell('journal.invalid');
    try {
      const bytes = new Uint8Array(await selected.arrayBuffer());
      if (!dialog.open || selected !== file.files[0]) return;
      const review = previewTransfer(project.db, projectName, bytes);
      appendTransferSummary(append, preview, review.preview);
      append(preview, 'p', t('transfer.digest', { sha: review.preview.manifestSha256 }));
      if (review.duplicate) return tell('journal.duplicate');
      button(preview, 'journal.register', () => {
        if (write(review.register)) {
          file.value = '';
          preview.replaceChildren();
          transfers.open = false;
        }
      });
    } catch (error) {
      if (dialog.open && selected === file.files[0]) tell(errors[error.code] || 'journal.invalid');
    }
  };

  function proposal(row, item) {
    append(row, 'h3', item.title);
    const state = ['approved', 'rejected', 'pending'].includes(item.status) ? item.status : 'unknown';
    append(row, 'strong', t('proposal.' + state));
    append(row, 'p', t('proposal.author', { actor: item.createdBy, time: time(item.createdAt) }));
    if (item.decidedAt) {
      append(row, 'p', t('proposal.decision', { actor: item.decidedBy, time: time(item.decidedAt) }));
      append(row, 'p', t('proposal.reason', { reason: item.decisionReason }));
    } else if (state === 'pending') {
      const details = append(row, 'details');
      append(details, 'summary', t('journal.decide'));
      const decision = append(details, 'form');
      const reviewer = field(decision, 'journal.reviewer', 100);
      const reason = field(decision, 'journal.reason', 1000);
      const actions = append(decision, 'div');
      for (const status of ['approved', 'rejected']) {
        const choice = button(actions, 'journal.' + status);
        choice.type = 'submit';
        choice.value = status;
      }
      decision.onsubmit = event => {
        event.preventDefault();
        if (!event.submitter) return;
        write(db => decide(db, item.seq, {
          status: event.submitter.value, author: reviewer.value, reason: reason.value
        }));
      };
    }
  }

  function receipt(row, item) {
    const incoming = item.direction === 'inbound';
    if (item.entry === 'packet') {
      appendTransferSummary(append, row, item);
      append(row, 'strong', t(incoming ? 'transfer.registered' : 'transfer.prepared'));
      button(row, 'journal.export', () => {
        try {
          const name = (item.packageId + '-' + item.revision).replace(/[^a-z0-9_.-]/gi, '_');
          runtime.store.downloadBytes(readPacket(project.db, item.seq), name + '.json', 'application/json');
        } catch { tell('journal.readError'); }
      });
    } else {
      append(row, 'h3', t(incoming ? 'journal.standard' : 'journal.audit'));
      append(row, 'p', t(incoming ? 'journal.sheets' : 'transfer.count', { count: item.count }));
      if (item.standard) append(row, 'p', t('exchange.standard', item.standard));
    }
    append(row, 'p', time(item.recordedAt));
    const proof = append(row, 'details');
    append(proof, 'summary', t('transfer.receipt'));
    if (item.receiptId) append(proof, 'p', t('transfer.number', { id: item.receiptId }));
    append(proof, 'p', t(item.entry === 'packet' ? 'transfer.digest' : 'journal.digest', { sha: item.sha256 }));
  }
  function render() {
    list.replaceChildren();
    try {
      const entries = listEntries(project.db);
      if (!entries.length) append(list, 'p', t('journal.empty'));
      for (const item of entries) {
        const row = append(list, 'section');
        if (item.entry === 'proposal') proposal(row, item);
        else receipt(row, item);
      }
    } catch { list.textContent = t('journal.readError'); }
  }

  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  render();
  dialog.showModal();
}
