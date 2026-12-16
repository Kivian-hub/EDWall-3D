import { action, decisionControls, el, evidence, historySection, selector } from './nwd-evidence.js';

const labels = { unchanged: 'Без изменений', transferred: 'Перенесено', review: 'На проверке',
  missing: 'Исчезло', confirmed: 'Подтверждено', rejected: 'Отклонено', revoked: 'Отозвано' };

export function setupRevisionReview(callbacks, preview, modelLabel) {
  const get = id => document.getElementById(id);
  const dialog = get('nwd-revisions-dialog');
  const before = get('nwd-before');
  const after = get('nwd-after');
  const compare = get('nwd-compare');
  const cancel = get('nwd-cancel-compare');
  const status = get('nwd-revisions-status');
  const body = get('nwd-revisions-result');
  const error = get('nwd-revisions-error');
  let report, applied, code, filter, request;
  let generation = 0;
  let applying = false;

  function chooseFiles() {
    const models = callbacks.getModels().filter(model => model.format === 'nwd');
    for (const select of [before, after]) {
      const previous = select.value;
      select.replaceChildren(new Option('Выберите файл', ''), ...models.map(model =>
        new Option(model.name === model.filename ? model.name : model.name + ' · ' + model.filename, model.filename)));
      if (models.some(model => model.filename === previous)) select.value = previous;
    }
    compare.disabled = !before.value || !after.value || before.value === after.value;
    if (models.length < 2) status.textContent = 'Загрузите предыдущий и новый файлы через «Модель → Файлы моделей → NWD».';
  }
  function cancelCompare() {
    generation++;
    request?.abort();
    request = undefined;
    cancel.hidden = true;
    before.disabled = after.disabled = false;
    compare.disabled = !before.value || !after.value || before.value === after.value;
  }
  function reset() {
    cancelCompare();
    report = undefined;
    body.replaceChildren();
    error.hidden = true;
    status.textContent = before.value && before.value === after.value ? 'Выберите два разных файла.' : '';
  }
  before.addEventListener('change', reset);
  after.addEventListener('change', reset);
  cancel.addEventListener('click', () => { cancelCompare(); status.textContent = 'Сравнение отменено.'; });
  get('nwd-revisions-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', cancelCompare);
  get('nwd-revisions-open').addEventListener('click', async () => {
    reset();
    chooseFiles();
    dialog.showModal();
    const ticket = generation;
    try {
      const saved = await callbacks.onHistory();
      if (!saved || generation !== ticket || !dialog.open) return;
      before.value = saved.before.model;
      after.value = saved.after.model;
      compare.disabled = !before.value || !after.value || before.value === after.value;
      display(saved, true);
    } catch (failure) { if (generation === ticket) fail(failure); }
  });
  function fail(failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
  function display(value, committed) {
    report = value;
    applied = committed;
    filter = '';
    code = (report.rows.find(row => row.status === 'review') || report.rows[0])?.code;
    status.textContent = applied ? 'Результат применён к проекту.' : 'Сравнение завершено. Проверьте результат перед применением.';
    render();
  }
  compare.addEventListener('click', async () => {
    reset();
    request = new AbortController();
    const ticket = generation;
    cancel.hidden = false;
    before.disabled = after.disabled = compare.disabled = true;
    status.textContent = 'Сравниваем файлы и проверяем привязки. Для большой модели это может занять несколько минут.';
    try {
      const value = await callbacks.onCompare({ beforeModel: before.value, afterModel: after.value }, request.signal);
      if (ticket === generation && dialog.open) display(value, false);
    } catch (failure) {
      if (ticket === generation) { status.textContent = 'Сравнение не завершено.'; fail(failure); }
    } finally { if (ticket === generation) cancelCompare(); }
  });
  function render() {
    body.replaceChildren();
    if (!report) return;
    const hashes = el('details');
    hashes.append(el('summary', 'Сравниваемые файлы и SHA-256'));
    for (const file of [report.before, report.after]) hashes.append(el('p', modelLabel(file.model) + ' · ' + file.sha256));
    body.append(hashes, el('p', Object.entries(report.counts).map(([key, count]) => (labels[key] || key) + ' — ' + count).join(' · ')));
    if (!applied) body.append(action('Применить результат', async event => {
      if (applying) return;
      applying = true;
      const ticket = generation;
      const displayed = report;
      const trigger = event.currentTarget;
      trigger.disabled = before.disabled = after.disabled = compare.disabled = true;
      status.textContent = 'Сохраняем проверенные привязки…';
      try {
        const result = await callbacks.onApply({ beforeModel: displayed.before.model, afterModel: displayed.after.model,
          beforeHash: displayed.before.sha256, afterHash: displayed.after.sha256, comparisonId: displayed.comparisonId });
        if (ticket === generation && dialog.open) display(result, true);
      } catch (failure) {
        if (ticket === generation) {
          fail(failure);
          status.textContent = 'Не удалось применить результат. Повторите сравнение после изменения данных.';
        }
      } finally {
        applying = false;
        if (ticket === generation) trigger.disabled = before.disabled = after.disabled = compare.disabled = false;
      }
    }, true));
    if (!report.rows.length) { body.append(el('p', 'В реестре нет привязок для сравнения.')); return; }
    const states = [...new Set(report.rows.map(row => row.status))];
    body.append(selector('Состояние привязки', [['', 'Все'], ...states.map(key => [key, labels[key] || key])], filter,
      value => { filter = value; render(); }));
    const rows = report.rows.filter(row => !filter || row.status === filter);
    const row = rows.find(item => item.code === code) || rows[0];
    code = row.code;
    body.append(selector('Тег реестра', rows.map(item => [item.code, item.code + ' · ' + (labels[item.status] || item.status)]),
      code, value => { code = value; render(); }));
    body.append(el('p', row.reason));
    function drawRefs(refs, title, controls) {
      if (!refs?.length) return;
      const section = el('section', '', 'nwd-compare-side');
      const details = el('div');
      const checked = new Set();
      function draw(index) {
        const ref = refs[index];
        const show = action('Показать на модели', () => preview(dialog, ref, error, show));
        details.replaceChildren(evidence(ref, code, modelLabel), show);
        if (!controls || !applied) return;
        if (row.rejected?.includes(ref.id)) {
          details.append(el('p', 'Этот кандидат отклонён.'));
          return;
        }
        const accepted = row.accepted?.includes(ref.id);
        if (accepted) details.append(el('p', 'Этот объект входит в подтверждённую связь.'));
        if (refs.length > 1) {
          const mark = el('input');
          mark.type = 'checkbox';
          mark.checked = checked.has(ref.id);
          mark.addEventListener('change', () => { if (mark.checked) checked.add(ref.id); else checked.delete(ref.id); });
          const label = el('label', '', 'nwd-add-candidate');
          label.append(mark, ' Включить этот объект в групповое подтверждение');
          details.append(label);
        }
        const buttons = accepted ? [['revoke', 'Отозвать подтверждение']] :
          [['confirm', 'Подтвердить связь'], ['reject', 'Отклонить кандидата']];
        if (accepted && row.accepted.length > 1) details.append(el('p',
          'Отзыв снимет подтверждение со всей связанной группы (' + row.accepted.length + ').'));
        details.append(decisionControls({ buttons, error, commit: async (kind, reason) => {
          const ids = kind === 'revoke' ? row.accepted : kind === 'confirm' && checked.size ? [...checked] : [ref.id];
          const result = await callbacks.onRevisionDecision({ code: row.code, afterHash: report.after.sha256,
            reportId: report.reportId, version: report.version, ids, action: kind, reason });
          report = result;
          filter = '';
          status.textContent = 'Решение сохранено для ' + row.code + '.';
          render();
        } }));
      }
      section.append(el('h3', title));
      if (refs.length > 1) section.append(selector('Кандидат · ' + title, refs.map((ref, index) =>
        [index, (index + 1) + '. ' + ref.name + ' · ' + ref.id]), 0, value => draw(Number(value))));
      section.append(details);
      draw(0);
      body.append(section);
    }
    drawRefs(row.before, 'Предыдущая ревизия', false);
    drawRefs(row.candidates, 'Новая ревизия', true);
    body.append(historySection(row.history));
  }
}
