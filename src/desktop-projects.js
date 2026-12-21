import { setI18nText, t } from './i18n.js';
import { apiFetch, projectPrefix } from './transport.js';

export async function setupServerProjects({get, write, toaster, confirmDialog, clearSessionContext}) {
  const activePath = projectPrefix || '/';
  const select = get('active-project');
  const dialog = get('project-create-dialog');
  const form = get('project-create-form');
  const name = get('project-create-name');
  const errorText = get('project-create-error');
  const submit = form.querySelector('[type="submit"]');
  const cancel = get('project-create-cancel');
  if (projectPrefix) document.querySelector('.portal-brand').href = activePath;
  const projectsResp = await apiFetch('/api/projects');
  if (projectsResp.status === 403) return;
  if (!projectsResp.ok) {
    const err = await projectsResp.json().catch(() => ({}));
    throw new Error(err.error || t('projectMenu.loadFailed'));
  }
  const { projects } = await projectsResp.json();
  select.replaceChildren(...projects.map(({ name, path }) => {
    const option = new Option(name, path);
    if (path === '/' && name === 'Demo · Pump station') setI18nText(option, 'project.defaultName');
    else option.translate = false;
    return option;
  }), setI18nText(new Option('', 'new'), 'projectMenu.newProject'));
  const current = projects.find(({ path }) => path === projectPrefix);
  if (current) select.append(setI18nText(new Option('', 'delete'), 'projectMenu.deleteProjectOption'));
  select.value = activePath;
  select.hidden = false;
  get('model-name').hidden = true;
  select.addEventListener('change', async () => {
    const selected = select.value;
    if (selected === 'delete' && current) {
      select.value = activePath;
      select.disabled = true;
      try {
        if (await confirmDialog({
          title: t('projectMenu.deleteTitle'),
          message: t('projectMenu.deleteMessage', { name: current.name })
        })) {
          await write('/api/projects', 'DELETE', { path: activePath });
          clearSessionContext();
          location.assign('/');
        }
      } catch (error) {
        toaster.show(error.message);
      } finally {
        select.disabled = false;
      }
      return;
    }
    if (selected !== 'new') {
      if (selected) location.assign(selected);
      return;
    }
    select.value = activePath;
    form.reset();
    errorText.hidden = true;
    dialog.showModal();
  });
  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorText.hidden = true;
    submit.disabled = true;
    cancel.disabled = true;
    try {
      const { path } = await write('/api/projects', 'POST', { name: name.value });
      location.assign(path);
    } catch (error) {
      errorText.textContent = error.message;
      errorText.hidden = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  });
}
