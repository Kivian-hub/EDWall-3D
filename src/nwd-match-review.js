import { showBatch } from './nwd-batch.js';
import { action, decisionControls, el, evidence, historySection, selector, setupCandidatePreview } from './nwd-evidence.js';
import { setupRevisionReview } from './nwd-revision-review.js';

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
    table.setAttribute('aria-label', 'Сравнение кандидатов');
    const head = table.createTHead().insertRow();
    for (const title of ['Признак', 'Выбранный кандидат', 'Второй кандидат']) {
      const titleCell = el('th', title);
      titleCell.scope = 'col';
      head.append(titleCell);
    }
    const property = ref => ref.property ? [ref.property.group, ref.property.name].filter(Boolean).join(' / ') : 'Имя узла';
    for (const [label, left, right] of [
      ['Модель', modelLabel(primary.model), modelLabel(secondary.model)],
      ['Исходное значение', primary.property?.value ?? primary.name, secondary.property?.value ?? secondary.name],
      ['Поле NWD', property(primary), property(secondary)],
      ['Путь в дереве', primary.path, secondary.path],
      ['ID узла', primary.id, secondary.id],
      ['Элементы с геометрией', primary.geometry, secondary.geometry]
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
    if (summary) summary.textContent = rows.length ? 'Подтверждённые связи · ' + (rows.length - pending) + ' · На проверке · ' + pending :
      'Совпадения ещё не сохранены.';
    open.textContent = pending ? 'Проверить совпадения NWD (' + pending + ')' : 'Связи NWD (' + rows.length + ')';
    if (!rows.length) { list.append(el('p', 'Сохранённых совпадений нет.')); return; }
    if (pending) list.append(action('Выбрать несколько', () => {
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
    list.append(selector('Состояние связи', [
      ['all', 'Все · ' + rows.length], ['pending', 'На проверке · ' + pending], ['confirmed', 'Подтверждённые связи · ' + (rows.length - pending)]
    ], filter, value => { filter = value; render(); restoreSelect('Состояние связи'); }));
    const visible = rows.filter(item => filter === 'all' || (item.selected == null ? filter === 'pending' : filter === 'confirmed'));
    if (!visible.length) { list.append(el('p', 'В этом разделе нет совпадений.')); return; }
    const row = visible.find(item => item.code === code) || visible.find(item => item.selected == null) || visible[0];
    if (row.code !== code) pick(row);
    code = row.code;
    list.append(selector('Тег реестра', visible.map(item => [item.code,
      item.code + (item.selected == null ? ' · на проверке' : ' · связь сохранена')]), code, value => {
      pick(visible.find(item => item.code === value));
      render();
      restoreSelect('Тег реестра');
    }));
    const outstanding = rows.filter(item => item.selected == null);
    const next = outstanding.find(item => item.code !== code && item.code.localeCompare(code) > 0)
      || outstanding.find(item => item.code !== code);
    if (next) list.append(action('Следующий на проверке', () => {
      filter = 'pending';
      pick(next);
      render();
      restoreSelect('Тег реестра');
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
    list.append(el('p', row.selected == null ? 'На проверке · Поиск кандидатов' :
      lastDecision?.action === 'confirm' ? 'Подтверждённая связь · Вручную' : 'Подтверждённая связь · Точное совпадение','form-note'));
    if (ref.parts) list.append(el('p', (ref.assembly==='alt' ? 'Проверьте исполнение ALT. ' :
      ref.assembly==='numbered' ? 'Проверьте включение нумерованных деталей. ' : 'Совпадение по иерархии оборудования. ')+
      'В состав войдёт '+ref.geometry+' из '+ref.total+' деталей. Исключено — '+(ref.total-ref.geometry)+'.'));
    list.append(selector('Кандидат', candidates.map((item, index) => [index, (index + 1) + '. ' +
      (item.name || 'Узел') + ' · ' + modelLabel(item.model) + ' · ' + item.id]), picked, value => {
      picked = Number(value); status = ''; render();
      restoreSelect('Кандидат');
    }));
    if (row.count > candidates.length) list.append(el('p', 'Сохранено вариантов: ' + candidates.length + ' из ' + row.count + '. Уточните область поиска.'));
    if (candidates.length > 1) {
      const choices = candidates.flatMap((item, index) => index === picked ? [] : [[index,
        (index + 1) + '. ' + (item.name || 'Узел') + ' · ' + modelLabel(item.model) + ' · ' + item.id]]);
      if (compared === picked || !candidates[compared]) compared = choices[0][0];
      list.append(selector('Сравнить с кандидатом', choices, compared, value => {
        compared = Number(value);
        render();
        restoreSelect('Сравнить с кандидатом');
      }), candidateComparison(ref, candidates[compared]));
      const details = el('details');
      details.append(el('summary', 'Сведения о выбранном кандидате'), evidence(ref, row.code, modelLabel, row.scope));
      list.append(details);
      const counterpart = action('Показать второго кандидата', () => preview(dialog, candidates[compared], error, counterpart));
      list.append(counterpart);
    } else list.append(evidence(ref, row.code, modelLabel, row.scope));
    const show = action('Показать на модели', () => preview(dialog, ref, error, show));
    list.append(show);
    const last = row.history?.findLast(event => event.candidate?.id === ref.id && event.candidate?.model === ref.model &&
      event.candidate?.revision === ref.revision && event.candidate?.path === ref.path);
    const rejected = last?.action === 'reject';
    const buttons = row.selected === picked ? [['revoke', 'Отозвать подтверждение']] :
      row.selected == null && !rejected ? [...(ref.geometry ? [['confirm', 'Подтвердить связь']] : []), ['reject', 'Отклонить кандидата']] : [];
    const draftKey = JSON.stringify([code, ref.model, ref.revision, ref.id]);
    if (buttons.length) list.append(decisionControls({ buttons, error, draft: drafts.get(draftKey),
      onDraft: value => drafts.set(draftKey, value), commit: async (kind, reason) => {
      await callbacks.onDecision({ code: row.code, action: kind, candidate: ref, reason });
      drafts.delete(draftKey);
      status = kind === 'confirm' ? 'Связь подтверждена.' : kind === 'reject' ? 'Кандидат отклонён.' : 'Подтверждение отозвано.';
      render();
      restoreSelect('Тег реестра');
    } }));
    else list.append(el('p', rejected ? 'Кандидат отклонён: ' + last.reason :
      'Чтобы изменить выбранный объект, сначала отзовите действующее подтверждение.'));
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
