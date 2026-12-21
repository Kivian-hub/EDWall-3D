import { t } from '../i18n.js';
import { button, element } from './dom-helpers.js';

export function setupTagEditor({ get, write, toaster, onSaved }) {
  const tagEditDialog = get('tag-edit-dialog');
  const editLinksList = get('edit-links-list');
  let editingTagCode;

  function addLinkRow(item = { label: '', url: '' }) {
    const row = element('div', undefined, 'edit-link-row');
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.placeholder = t('main.linkNamePlaceholder');
    labelInput.setAttribute('aria-label', t('main.linkNameAria'));
    labelInput.maxLength = 120;
    labelInput.value = item.label || '';
    const urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.placeholder = '/api/attachments/1/file';
    urlInput.setAttribute('aria-label', t('main.linkUrlAria'));
    urlInput.maxLength = 500;
    urlInput.value = item.url || '';
    const del = button('×', 'secondary-action', () => row.remove());
    del.setAttribute('aria-label', t('main.deleteLink'));
    row.append(labelInput, urlInput, del);
    editLinksList.append(row);
  }

  function openTagEdit(tag) {
    editingTagCode = tag.code;
    get('tag-edit-code').textContent = t('main.tagCodeLabel', { code: tag.code });
    get('edit-display-name').value = tag.displayName || '';
    get('edit-category').value = tag.category || '';
    get('edit-module').value = tag.module || '';
    get('edit-pbs').value = tag.pbs || '';
    get('edit-discipline').value = tag.discipline || '';
    get('edit-storey').value = tag.storey || '';
    get('edit-status').value = tag.status || '';
    editLinksList.replaceChildren();
    for (const link of tag.links ?? []) addLinkRow(link);
    get('tag-edit-error').hidden = true;
    tagEditDialog.showModal();
    get('edit-display-name').focus();
  }

  get('edit-link-add')?.addEventListener('click', () => addLinkRow());
  get('tag-edit-cancel')?.addEventListener('click', () => tagEditDialog.close());
  get('tag-edit-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!editingTagCode) return;
    const errEl = get('tag-edit-error');
    const submitBtn = get('tag-edit-submit');
    submitBtn.disabled = true;
    errEl.hidden = true;
    try {
      const links = [...editLinksList.children].map((row) => {
        const [l, u] = row.querySelectorAll('input');
        return { label: l.value.trim(), url: u.value.trim() };
      }).filter((item) => item.label || item.url);
      const updated = await write('/api/tags/' + encodeURIComponent(editingTagCode), 'PATCH', {
        displayName: get('edit-display-name').value,
        category: get('edit-category').value,
        module: get('edit-module').value,
        pbs: get('edit-pbs').value,
        discipline: get('edit-discipline').value,
        storey: get('edit-storey').value,
        status: get('edit-status').value,
        links
      });
      await onSaved(updated);
      tagEditDialog.close();
      toaster.show(t('main.tagUpdated', { code: updated.code }));
    } catch (error) {
      errEl.textContent = error.message;
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
    }
  });
  return openTagEdit;
}
