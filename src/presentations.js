import { t } from './i18n.js';
export function setupPresentations({ request, write, views, capture, restore }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('presentation-dialog');
  const choice = get('presentation-choice');
  const viewChoice = get('presentation-view-choice');
  const name = get('presentation-name');
  const order = get('presentation-order');
  const error = get('presentation-error');
  const open = get('presentation-open');
  const save = get('presentation-save');
  const start = get('presentation-start');
  const remove = get('presentation-delete');
  const player = get('presentation-player');
  const prev = get('presentation-prev');
  const next = get('presentation-next');
  let scenarios = [];
  let orderIds = [];
  let busy = false;
  let playing;
  let tookFullscreen = false;

  function report(message = '') {
    error.hidden = !message;
    error.textContent = message;
  }

  function control(text, label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-action';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', handler);
    return button;
  }

  function existingViews(ids) {
    const available = new Map(views().map((view) => [view.id, view]));
    return ids.map((id) => available.get(id)).filter(Boolean);
  }

  function renderShortcuts() {
    const items = scenarios.filter((scenario) => existingViews(scenario.viewIds).length);
    get('presentation-shortcuts').hidden = !items.length;
    get('presentation-list').replaceChildren(...items.map((scenario) => {
      const shortcut = control(scenario.name, t('presentations.start', { name: scenario.name }), () => play(scenario));
      shortcut.className = 'set-button presentation-shortcut';
      return shortcut;
    }));
  }

  function move(from, to) {
    const [id] = orderIds.splice(from, 1);
    orderIds.splice(to, 0, id);
    renderOrder();
    order.children[to]?.querySelector('button:not(:disabled)')?.focus();
  }

  function renderOrder() {
    const steps = existingViews(orderIds);
    order.replaceChildren(...steps.map((view, index) => {
      const row = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = view.name;
      const controls = document.createElement('div');
      const up = control('↑', t('presentations.moveUp', { index: index + 1 }), () => move(index, index - 1));
      const down = control('↓', t('presentations.moveDown', { index: index + 1 }), () => move(index, index + 1));
      up.disabled = index === 0 || busy;
      down.disabled = index === steps.length - 1 || busy;
      const discard = control('×', t('presentations.removeView', { index: index + 1 }), () => {
        orderIds.splice(index, 1);
        renderOrder();
        viewChoice.focus();
      });
      discard.disabled = busy;
      controls.append(up, down, discard);
      row.append(label, controls);
      return row;
    }));
    start.disabled = save.disabled = !steps.length || busy;
    remove.disabled = busy;
    get('presentation-add').disabled = !views().length || busy || steps.length >= 100;
  }

  function fill(scenario) {
    name.value = scenario?.name ?? '';
    orderIds = existingViews(scenario?.viewIds ?? []).map((view) => view.id);
    remove.hidden = !scenario;
    renderOrder();
  }

  function renderChoices(selected) {
    choice.replaceChildren(new Option(t('presentations.newScenario'), ''),
      ...scenarios.map((scenario) => new Option(scenario.name, String(scenario.id))));
    choice.value = selected ? String(selected.id) : '';
    viewChoice.replaceChildren(...views().map((view) => new Option(view.name, String(view.id))));
    get('presentation-empty').hidden = Boolean(views().length);
    fill(selected);
  }

  function showStep() {
    const { title, steps, index } = playing;
    get('presentation-progress').textContent = t('presentations.progress', { title, index: index + 1, total: steps.length });
    get('presentation-heading').textContent = steps[index].name;
    prev.disabled = index === 0;
    next.disabled = index === steps.length - 1;
    restore(steps[index].state);
  }

  function play(scenario) {
    const steps = existingViews(scenario.viewIds);
    if (!steps.length) return;
    const returnFocus = dialog.open ? open : document.activeElement;
    playing = { steps, title: scenario.name || t('presentations.show'), index: 0, previous: capture(), returnFocus };
    if (dialog.open) dialog.close();
    document.body.classList.add('presenting');
    player.hidden = false;
    showStep();
    (next.disabled ? get('presentation-exit') : next).focus();
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function stop() {
    if (!playing) return;
    const { previous, returnFocus } = playing;
    playing = undefined;
    document.body.classList.remove('presenting');
    player.hidden = true;
    if (tookFullscreen && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    tookFullscreen = false;
    restore(previous);
    returnFocus?.focus({ preventScroll: true });
  }

  function step(delta) {
    if (!playing) return;
    const index = playing.index + delta;
    if (index < 0 || index >= playing.steps.length) return;
    playing.index = index;
    showStep();
  }

  open.addEventListener('click', () => {
    report();
    renderChoices();
    dialog.showModal();
    choice.focus();
  });
  choice.addEventListener('change', () => {
    report();
    fill(scenarios.find((item) => item.id === Number(choice.value)));
  });
  get('presentation-add').addEventListener('click', () => {
    orderIds.push(Number(viewChoice.value));
    renderOrder();
  });
  get('presentation-close').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  start.addEventListener('click', () => play({ name: name.value.trim(), viewIds: orderIds }));
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  get('presentation-exit').addEventListener('click', stop);
  document.addEventListener('fullscreenchange', () => {
    if (!playing) return;
    if (document.fullscreenElement === document.documentElement) tookFullscreen = true;
    else if (tookFullscreen) stop();
  });
  document.addEventListener('keydown', (event) => {
    if (!playing || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') stop();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });

  get('presentation-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    report();
    renderOrder();
    try {
      const id = Number(choice.value);
      const saved = await write('/api/presentations' + (id ? '/' + id : ''), id ? 'PUT' : 'POST',
        { name: name.value, viewIds: orderIds });
      scenarios = [...scenarios.filter((item) => item.id !== saved.id), saved];
      renderChoices(saved);
      renderShortcuts();
    } catch (failure) {
      report(failure.message);
    } finally {
      busy = false;
      renderOrder();
    }
  });
  const confirmDialog = get('presentation-confirm-dialog');
  const confirmForm = get('presentation-confirm-form');
  const confirmNote = get('presentation-confirm-note');
  const confirmCancel = get('presentation-confirm-cancel');
  let pendingDeleteId;

  remove.addEventListener('click', () => {
    const id = Number(choice.value);
    if (!id || busy) return;
    pendingDeleteId = id;
    confirmNote.textContent = t('presentations.deleteConfirm', { name: name.value });
    confirmDialog.showModal();
    confirmCancel.focus();
  });
  confirmCancel.addEventListener('click', () => {
    pendingDeleteId = undefined;
    confirmDialog.close();
  });
  confirmForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = pendingDeleteId;
    if (!id || busy) return;
    busy = true;
    renderOrder();
    try {
      await request('/api/presentations/' + id, { method: 'DELETE' });
      scenarios = scenarios.filter((item) => item.id !== id);
      pendingDeleteId = undefined;
      confirmDialog.close();
      renderChoices();
      renderShortcuts();
    } catch (failure) {
      confirmDialog.close();
      report(failure.message);
    } finally {
      busy = false;
      renderOrder();
    }
  });

  return {
    async load() {
      try {
        ({ presentations: scenarios } = await request('/api/presentations'));
        renderShortcuts();
      } catch (failure) {
        report(failure.message);
      }
    },
    start() { open.disabled = false; },
    refresh: renderShortcuts
  };
}
