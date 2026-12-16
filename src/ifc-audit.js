import { currentLanguage, translateText } from './i18n.js';
import { apiFetch } from './transport.js';
import { auditIfcInWorker, resetIfcWorker } from './ifc-worker-client.js';

export function setupIfcAudit({ getTags, currentGeometry, onRelinked, confirmAction }) {
  const get = (id) => document.getElementById(id);
  const open = get('audit-open');
  const dialog = get('audit-dialog');
  const submit = get('audit-submit');
  const status = get('audit-status');
  const results = get('audit-results');
  const table = get('audit-rows');
  const more = get('audit-more');
  const exportBtn = get('audit-export');
  const relinkBtn = get('audit-relink');
  const step = 100;
  let worker;
  let differences = [];
  let offset = 0;

  function nextRows() {
    const chunk = differences.slice(offset, offset + step);
    table.append(...chunk.map((entry) => {
      const row = document.createElement('tr');
      for (const value of [entry.code, entry.status, entry.before.join(', '), entry.after.join(', ')]) {
        const cell = document.createElement('td');
        cell.textContent = value || '—';
        row.append(cell);
      }
      return row;
    }));
    offset += chunk.length;
    more.hidden = offset >= differences.length;
    more.textContent = 'Показать ещё ' + Math.min(step, differences.length - offset);
  }

  function finish() {
    worker = false;
    submit.disabled = false;
  }

  function relinkable() {
    return differences.filter((entry) => entry.status === 'Изменился GlobalId' && entry.after?.length);
  }

  function report(result) {
    status.textContent = 'Элементов в A — ' + result.beforeCount + ', в B — ' + result.afterCount +
      '. Тегов с сохранёнными связями — ' + result.retained + ', к проверке — ' + result.differences.length + '.';
    differences = result.differences;
    offset = 0;
    table.replaceChildren();
    nextRows();
    results.hidden = !differences.length;
    if (exportBtn) exportBtn.hidden = !differences.length;
    const canRelink = relinkable().length;
    if (relinkBtn) {
      relinkBtn.hidden = !canRelink;
      relinkBtn.textContent = 'Применить GlobalId (' + canRelink + ')';
    }
  }

  exportBtn?.addEventListener('click', async () => {
    if (!differences.length) return;
    exportBtn.disabled = true;
    try {
      const lang = currentLanguage();
      const response = await apiFetch('/api/export/audit.xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          differences: lang === 'en'
            ? differences.map((entry) => ({ ...entry, status: translateText(entry.status) }))
            : differences,
          lang
        })
      });
      if (!response.ok) throw new Error('Не удалось сформировать файл экспорта.');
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
    const items = relinkable();
    if (!items.length) return;
    if (confirmAction) {
      const ok = await confirmAction({
        title: 'Обновить привязки GlobalId',
        message: `Перезаписать привязки GlobalId для ${items.length} тегов по ревизии B?`,
        confirmLabel: 'Применить',
        danger: true
      });
      if (!ok) return;
    }
    relinkBtn.disabled = true;
    try {
      const response = await apiFetch('/api/audit/relink', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось обновить привязки.');
      status.textContent = 'Обновлено привязок GlobalId — ' + payload.updated + '.';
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
      ? 'Текущая модель. Тегов с геометрией — ' + current.linked + ', без геометрии — ' + current.missing + '.'
      : 'Для сравнения выберите две выгрузки IFC.';
    dialog.showModal();
  });
  get('audit-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (worker) {
      resetIfcWorker();
      finish();
      status.textContent = 'Сравнение остановлено.';
    }
  });
  more.addEventListener('click', nextRows);
  get('audit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (worker) return;
    const before = get('audit-before').files[0];
    const after = get('audit-after').files[0];
    submit.disabled = true;
    status.textContent = 'Читаем обе ревизии IFC…';
    results.hidden = true;
    if (exportBtn) exportBtn.hidden = true;
    if (relinkBtn) relinkBtn.hidden = true;
    worker = true;
    try {
      const result = await auditIfcInWorker({
        before,
        after,
        tags: getTags().map(({ code, geometryIds }) => ({ code, geometryIds }))
      });
      finish();
      report(result);
    } catch (error) {
      finish();
      status.textContent = error.message || 'Не удалось начать сравнение IFC. Проверьте файлы и повторите.';
    }
  });

  return { start() { open.disabled = false; } };
}
