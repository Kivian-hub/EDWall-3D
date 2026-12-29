import { setupRevisionPreview } from './features/revision-preview.js';
import { checkAuditSize } from '../core/excel/audit-limit.mjs';
import { currentLanguage, t, translateText } from './i18n.js';
import { apiFetch } from './transport.js';
import { auditIfcInWorker, resetIfcWorker } from './ifc-worker-client.js';

export function setupIfcAudit({ getTags, currentGeometry, onRelinked, confirmAction }) {
  const get = (id) => document.getElementById(id);
  const open = get('audit-open');
  const dialog = get('audit-dialog');
  const submit = get('audit-submit');
  const status = get('ifc-audit-status');
  const results = get('audit-results');
  const table = get('audit-rows');
  const more = get('audit-more');
  const exportBtn = get('audit-export');
  const relinkBtn = get('audit-relink');
  const step = 100;
  let worker;
  let differences = [];
  let offset = 0;
  let compared, run = 0;
  const preview = setupRevisionPreview(dialog);
  const invalidate = () => {
    run++;
    compared = null;
    differences = [];
    preview.clear();
    table.replaceChildren();
    results.hidden = true;
    if (exportBtn) exportBtn.hidden = true;
    if (relinkBtn) relinkBtn.hidden = true;
    status.textContent = '';
  };
  for (const input of ['audit-before','audit-after']) get(input).addEventListener('change',invalidate);

  function describe(entry) {
    const status = currentLanguage() === 'en' ? translateText(entry.status) : entry.status;
    const changes = entry.changes?.map(key => t('audit.change.' + key)).join(', ');
    if (!changes) return status;
    return entry.status === 'Изменились сведения об объекте' ? changes : status + ' · ' + changes;
  }

  function nextRows() {
    const chunk = differences.slice(offset, offset + step);
    table.append(...chunk.map((entry) => {
      const row = document.createElement('tr');
      for (const value of [entry.code, describe(entry), entry.before.join(', '), entry.after.join(', ')]) {
        const cell = document.createElement('td');
        cell.textContent = value || '—';
        row.append(cell);
      }
      const gone = entry.before.filter(id=>!entry.after.includes(id));
      if (gone.length && /\.ifc$/i.test(compared.before.name)) {
        row.cells[2].append(document.createElement('br'), preview.button(compared.before,entry.code,gone));
      }
      return row;
    }));
    offset += chunk.length;
    more.hidden = offset >= differences.length;
    more.textContent = t('audit.showMore', { count: Math.min(step, differences.length - offset) });
  }

  function finish() {
    worker = false;
    submit.disabled = false;
  }

  function relinkable() {
    return differences.filter((entry) => entry.status === '\u0418\u0437\u043c\u0435\u043d\u0438\u043b\u0441\u044f GlobalId' && entry.after?.length);
  }

  function report(result) {
    status.textContent = t('audit.summary', { before: result.beforeCount, after: result.afterCount, retained: result.retained, differences: result.differences.length });
    differences = result.differences;
    offset = 0;
    table.replaceChildren();
    nextRows();
    results.hidden = !differences.length;
    if (exportBtn) exportBtn.hidden = !differences.length;
    const canRelink = relinkable().length;
    if (relinkBtn) {
      relinkBtn.hidden = !canRelink;
      relinkBtn.textContent = t('audit.applyGlobalId', { count: canRelink });
    }
  }

  exportBtn?.addEventListener('click', async () => {
    if (!differences.length) return;
    exportBtn.disabled = true;
    try {
      const lang = currentLanguage();
      checkAuditSize(differences.length,lang);
      const response = await apiFetch('/api/export/audit.xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          differences: differences.map(({ code, before, after, ...detail }) =>
            ({ code, before, after, status: describe(detail) })),
          lang
        })
      });
      if (!response.ok) throw new Error(t([401,403].includes(response.status)?'support.modelAccess':'audit.exportFailed'));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ifc-audit.xlsx';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      status.textContent = error.message;
    } finally {
      exportBtn.disabled = false;
    }
  });

  relinkBtn?.addEventListener('click', async () => {
    const candidate = compared;
    const items = relinkable().map(entry=>({...entry,expected:candidate.links.get(entry.code)}));
    if (!items.length) return;
    if (confirmAction) {
      const ok = await confirmAction({
        title: t('audit.relinkTitle'),
        message: t('audit.relinkMessage', { count: items.length }),
        confirmLabel: t('audit.confirmApply'),
        danger: true
      });
      if (!ok) return;
    }
    if (!candidate || candidate!==compared) return;
    relinkBtn.disabled = true;
    try {
      const response = await apiFetch('/api/audit/relink', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items })
      });
      const payload = await response.json();
      if (response.status===409) throw new Error(t('audit.changedLinks'));
      if (!response.ok) throw new Error(t('audit.relinkFailed'));
      status.textContent = t('audit.relinked', { count: payload.updated });
      relinkBtn.hidden = true;
      await onRelinked?.();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      relinkBtn.disabled = false;
    }
  });

  open.addEventListener('click', () => {
    const current = currentGeometry();
    get('audit-current').textContent = current
      ? t('audit.current', { linked: current.linked, missing: current.missing })
      : t('audit.chooseTwo');
    dialog.showModal();
  });
  get('audit-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (worker) {
      run++;
      resetIfcWorker();
      finish();
      status.textContent = t('audit.stopped');
    }
  });
  more.addEventListener('click', nextRows);
  get('audit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (worker) return;
    invalidate();
    const generation = run;
    const before = get('audit-before').files[0];
    const after = get('audit-after').files[0];
    submit.disabled = true;
    status.textContent = t('audit.reading');
    results.hidden = true;
    if (exportBtn) exportBtn.hidden = true;
    if (relinkBtn) relinkBtn.hidden = true;
    worker = generation;
    try {
      const tags = getTags().map(({code,geometryIds})=>({code,geometryIds:[...geometryIds]}));
      const result = await auditIfcInWorker({ before,after,tags });
      if (run !== generation) return;
      compared = {before,after,links:new Map(tags.map(row=>[row.code,row.geometryIds]))};
      report(result);
    } catch {
      if (run === generation) status.textContent = t('audit.startFailed');
    } finally {
      if (worker===generation) finish();
    }
  });

  return { start() { open.disabled = false; } };
}
