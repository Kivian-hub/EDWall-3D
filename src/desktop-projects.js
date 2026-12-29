import { bindDialogFocusReturn, currentLanguage, setI18nText, t } from './i18n.js';
import { apiFetch, projectPrefix } from './transport.js';

// Only named sessions get this entry. Query the active project on each open,
// including after a new login. Never use a cached decision as a receipt.
async function showProposals(project, transfers = false) {
  const dialog = bindDialogFocusReturn(document.createElement('dialog'));
  dialog.className = 'set-dialog proposal-history' + (transfers ? ' transfer-history' : '');
  dialog.setAttribute('aria-labelledby', 'proposal-history-title');
  const append = (parent, tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.translate = false;
    parent.append(el);
    return el;
  };
  const header = append(dialog, 'header', '');
  append(header, 'h2', t(transfers ? 'transfer.title' : 'projectMenu.proposals')).id = 'proposal-history-title';
  const close = append(header, 'button', t('proposal.close'));
  close.className = 'secondary-action';
  close.onclick = () => dialog.close();
  append(dialog, 'strong', project);
  const list = append(dialog, 'div', t(transfers ? 'transfer.reading' : 'proposal.reading'));
  list.setAttribute('role', 'status');
  const controller = new AbortController();
  dialog.addEventListener('close', () => {
    controller.abort();
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  try {
    if (transfers) {
      const content = document.createDocumentFragment();
      append(content, 'p', t('transfer.note'));
      const records = [];
      for (const side of ['inbound', 'outbound']) {
        const response = await apiFetch('/api/' + side, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        for (const receipt of data.receipts) records.push(receipt);
      }
      if (!dialog.open) return;
      if (!records.length) append(content, 'p', t('transfer.empty'));
      const titles = { E10:'facts', E11:'observations', E12:'validated', E13:'quality',
        E14:'links', E15:'finding', E19:'returned' };
      for (const r of records.sort((a,b) => b.generation - a.generation)) {
        const row = append(content, 'section', '');
        append(row, 'h3', t('transfer.' + titles[r.purpose]) + ' · ' + r.packageId + ' · ' + r.revision);
        append(row, 'strong', t(r.direction === 'inbound' ? 'transfer.registered' : 'transfer.prepared'));
        const time = new Date(r.recordedAt).toLocaleString(currentLanguage(), { timeZone: 'UTC' }) + ' UTC';
        append(row, 'p', r.actorId + ' · ' + time);
        const summary = r.summary;
        if (r.purpose === 'E19') {
          append(row, 'p', t('transfer.returnDetails', { element: summary.elementId, view: summary.savedViewId,
            revision: summary.modelRevision, release: summary.releaseId }));
          append(row, 'p', summary.reason);
          append(row, 'p', summary.requirement);
          append(row, 'p', t('transfer.owner', { owner: summary.responsibleId, due: summary.dueAt }));
        } else if (r.purpose === 'E12') {
          append(row, 'p', t('transfer.validatedCount', { checked: (summary.valueStatuses.checked || 0) + (summary.linkStatuses.checked || 0),
            agreed: (summary.valueStatuses.agreed || 0) + (summary.linkStatuses.agreed || 0) }));
        } else if (r.purpose === 'E13') {
          append(row, 'p', t('transfer.qualityCount', { total: summary.findings, blocking: summary.coverage.blocking }));
        } else if (r.purpose === 'E15') {
          append(row, 'p', t('transfer.subject', { subject: summary.subjectId }));
        } else {
          append(row, 'p', t('transfer.count', { count: summary.observations ?? summary.links ?? summary.elements }));
        }
        const proof = append(row, 'details', '');
        append(proof, 'summary', t('transfer.receipt'));
        append(proof, 'p', t('transfer.number', { id: r.receiptId }));
        append(proof, 'p', t('transfer.digest', { sha: r.manifestSha256 }));
      }
      list.replaceChildren(content);
      return;
    }
    const response = await apiFetch('/api/collab/proposals', { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error();
    const { proposals } = await response.json();
    if (!dialog.open) return;
    const content = document.createDocumentFragment();
    const time = value => new Date(value).toLocaleString(currentLanguage(), { timeZone: 'UTC' }) + ' UTC';
    for (const item of proposals.reverse()) {
      const row = append(content, 'section', '');
      append(row, 'h3', '№ ' + item.id + ' · ' + item.title);
      const status = ['pending', 'approved', 'rejected'].includes(item.status) ? item.status : 'unknown';
      append(row, 'strong', t('proposal.' + status));
      append(row, 'p', t('proposal.author', { actor: item.createdBy, time: time(item.createdAt) }));
      if (item.decidedAt) append(row, 'p', t('proposal.decision', { actor: item.decidedBy, time: time(item.decidedAt) }));
      if (item.decisionReason) append(row, 'p', t('proposal.reason', { reason: item.decisionReason }));
    }
    list.replaceChildren(proposals.length ? content : t('proposal.empty'));
  } catch {
    if (dialog.open) list.textContent = t(transfers ? 'transfer.failed' : 'proposal.failed');
  }
}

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
  const { projects, permissions } = await projectsResp.json();
  select.replaceChildren(...projects.map(({ name, path }) => {
    const option = new Option(name, path);
    if (path === '/' && name === 'Demo · Pump station') setI18nText(option, 'project.defaultName');
    else option.translate = false;
    return option;
  }));
  if (permissions?.session) {
    select.append(setI18nText(new Option('', 'access'), 'projectMenu.access'));
    if (projects.some(p => p.path === activePath)) {
      select.append(setI18nText(new Option('', 'proposals'), 'projectMenu.proposals'));
      if (projectPrefix) select.append(setI18nText(new Option('', 'transfers'), 'transfer.title'));
    }
  }
  if (!permissions || permissions.create) select.append(setI18nText(new Option('', 'new'), 'projectMenu.newProject'));
  const current = projects.find(({ path }) => path === projectPrefix);
  if (current && (!permissions || permissions.edit)) select.append(setI18nText(new Option('', 'delete'), 'projectMenu.deleteProjectOption'));
  select.value = activePath;
  select.hidden = false;
  get('model-name').hidden = true;
  select.addEventListener('change', async () => {
    const selected = select.value;
    if ((selected === 'proposals' || selected === 'transfers' && projectPrefix) && permissions?.session) {
      select.value = activePath;
      await showProposals(select.selectedOptions[0].textContent, selected === 'transfers');
      return;
    }
    if (selected === 'access') {
      select.value = activePath;
      location.assign('/access?lang='+currentLanguage());
      return;
    }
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
