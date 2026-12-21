import { t } from './i18n.js';
export function setupSavedViews({ request, capture, restore, onChange, onNotify }) {
  const get = (id) => document.getElementById(id);
  const section = get('saved-views');
  const list = get('view-list');
  const dialog = get('view-dialog');
  const name = get('view-name');
  const error = get('view-error');
  const submit = get('view-submit');
  const cancel = get('view-cancel');
  const status = get('view-list-status');
  const updateCamField = get('view-update-camera-field');
  const updateCamCheck = get('view-update-camera');
  let views = [];
  let operation;
  let pending = false;
  let modelReady = false;

  function action(text, label, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', handler);
    return button;
  }

  function render() {
    get('view-count').textContent = String(views.length);
    section.hidden = !views.length && !status.textContent;
    list.replaceChildren(...views.map((view) => {
      const row = document.createElement('div');
      row.className = 'view-row';
      const open = action(view.name, t('savedViews.openView', { name: view.name }), () => restore(view.state));
      open.className = 'set-button';
      open.disabled = !modelReady;
      const editBtn = action('✎', t('savedViews.editView', { name: view.name }), () => edit(view, 'update'));
      editBtn.className = 'secondary-action view-remove';
      editBtn.title = t('savedViews.editTitle');
      editBtn.disabled = !modelReady;
      const remove = action('×', t('savedViews.deleteView', { name: view.name }), () => edit(view, 'delete'));
      remove.className = 'secondary-action view-remove';
      row.append(open, editBtn, remove);
      return row;
    }));
    onChange();
  }

  function edit(view, mode = 'create') {
    operation = mode === 'delete'
      ? { mode, view }
      : mode === 'update'
        ? { mode, view, state: capture() }
        : { mode: 'create', state: capture() };
    get('view-dialog-title').textContent = mode === 'delete'
      ? t('savedViews.deleteTitle') : mode === 'update' ? t('savedViews.updateTitle') : t('savedViews.saveTitle');
    get('view-dialog-note').textContent = mode === 'delete'
      ? t('savedViews.deleteConfirm', { name: view.name })
      : mode === 'update'
        ? t('savedViews.updateNote')
        : t('savedViews.createNote');
    get('view-name-field').hidden = mode === 'delete';
    if (updateCamField) updateCamField.hidden = mode !== 'update';
    if (updateCamCheck) updateCamCheck.checked = true;
    name.disabled = mode === 'delete';
    name.value = mode === 'update' ? view.name : '';
    error.hidden = true;
    submit.textContent = mode === 'delete' ? t('savedViews.delete') : t('savedViews.save');
    submit.classList.toggle('danger-submit', mode === 'delete');
    dialog.showModal();
    (mode === 'delete' ? cancel : name).focus();
  }

  get('save-view-open').addEventListener('click', () => edit(undefined, 'create'));
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (pending) event.preventDefault(); });
  get('view-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!operation || pending) return;
    pending = true;
    submit.disabled = true;
    cancel.disabled = true;
    error.hidden = true;
    try {
      if (operation.mode === 'delete') {
        await request('/api/views/' + operation.view.id, { method: 'DELETE' });
        views = views.filter((view) => view.id !== operation.view.id);
        onNotify?.(t('savedViews.deleted', { name: operation.view.name }));
      } else if (operation.mode === 'update') {
        const body = { name: name.value };
        if (updateCamCheck?.checked) body.state = operation.state;
        const updated = await request('/api/views/' + operation.view.id, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        views = views.map((view) => view.id === updated.id ? updated : view);
        onNotify?.(t('savedViews.updated', { name: updated.name }));
      } else {
        const view = await request('/api/views', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.value, state: operation.state })
        });
        views.push(view);
        onNotify?.(t('savedViews.saved', { name: view.name }));
      }
      status.textContent = '';
      render();
      section.open = true;
      dialog.close();
      (list.querySelector('button') ?? get('save-view-open')).focus({ preventScroll: true });
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      pending = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  });

  return {
    list: () => views,
    async load() {
      try {
        ({ views } = await request('/api/views'));
      } catch (error) {
        status.textContent = error.message;
      }
      render();
    },
    start() {
      modelReady = true;
      get('save-view-open').disabled = false;
      render();
    }
  };
}
