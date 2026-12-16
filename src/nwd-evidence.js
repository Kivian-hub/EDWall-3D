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

const decisionLabels = { confirm: 'Подтверждено', reject: 'Отклонено', revoke: 'Отозвано',
  auto: 'Подтверждено автоматически', apply: 'Перенос применён' };

export function historySection(history) {
  const details = el('details');
  if (!history?.length) { details.hidden = true; return details; }
  details.append(el('summary', 'История решений (' + history.length + ')'));
  for (const event of history) {
    const ref = event.candidate;
    const when = new Date(event.at);
    const time = Number.isFinite(when.getTime()) ? when.toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : 'ru-RU') : event.at;
    const line = [decisionLabels[event.action] || event.action, time, event.reason,
      ref && ('узел ' + ref.id), ref?.path, event.ids?.length && ('узлы ' + event.ids.join(', '))].filter(Boolean);
    details.append(el('p', line.join(' · ')));
  }
  return details;
}

export function evidence(ref, code, modelLabel, scope) {
  const dl = el('dl', '', 'nwd-evidence');
  const pairs = [
    ['Код в реестре', code],
    ['Файл', modelLabel(ref.model)],
    ['SHA-256', ref.revision || 'Для этого совпадения хеш не сохранён'],
    ['Область проверки', scope || ref.scope || ref.branch || 'Область поиска не записана'],
    ['Ветка объекта', ref.path?.split(' › ')[0]],
    ['Основание', { selected: 'Сохранённое решение', registry: 'Область из реестра',
      native: 'GUID объекта', name: 'Совпадение имени', property: 'Совпадение свойства' }[ref.basis]],
    ['Поле NWD', ref.property ? [ref.property.group, ref.property.name].filter(Boolean).join(' / ') : 'Имя узла'],
    ['Исходное значение', ref.property ? ref.property.value : ref.name],
    ['Путь в дереве', ref.path], ['ID узла', ref.id], ['GUID в NWD', ref.nativeGuid], ['Элементов с геометрией', ref.geometry]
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
    error.textContent = 'Открываем узел ' + ref.id + '…';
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
  group.append(field('Причина решения', reason));
  const actions = el('div', '', 'selection-actions');
  for (const [kind, label] of buttons) {
    actions.append(action(label, async () => {
      const explanation = reason.value.trim();
      if (!explanation && kind !== 'confirm') {
        error.textContent = 'Укажите причину решения.';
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
