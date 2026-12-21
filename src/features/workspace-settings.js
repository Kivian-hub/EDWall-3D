import { onLanguageChange, setI18nText, t } from '../i18n.js';
import { NWD_DETAIL_LEVELS, NWD_GEOMETRY_BUDGETS, NWD_GEOMETRY_BUDGET_8GB, NWD_GEOMETRY_BUDGET_16GB, NWD_GEOMETRY_BUDGET_32GB, NWD_GEOMETRY_BUDGET_SAFE, deviceMemoryHintGb, readNwdDetailLevel, readNwdGeometryBudget, writeNwdDetailLevel, writeNwdGeometryBudget } from '../nwd-geometry-budget.js';

export function enhanceFilePickers() {
  for (const input of document.querySelectorAll('.file-picker-input')) {
    const id = input.id;
    const trigger = document.querySelector(`[data-file-trigger="${id}"]`);
    const nameEl = document.querySelector(`[data-file-name="${id}"]`);
    if (!trigger || !nameEl) continue;
    const sync = () => {
      const files = input.files;
      if (files?.length) {
        nameEl.removeAttribute('data-i18n');
        nameEl.removeAttribute('data-i18n-vars');
        nameEl.textContent = files.length === 1 ? files[0].name : `${files[0].name} (+${files.length - 1})`;
        nameEl.title = nameEl.textContent;
      } else {
        setI18nText(nameEl, 'common.noFileChosen');
        nameEl.title = '';
      }
    };
    trigger.addEventListener('click', () => input.click());
    input.addEventListener('change', sync);
    input.addEventListener('file-picker-sync', sync);
    input.form?.addEventListener('reset', () => setTimeout(sync, 0));
    sync();
  }
}

export function setupNwdGeometryBudgetSettings({ getViewer, loadModelList }) {
  const dialog = document.getElementById('settings-dialog');
  if (!dialog || document.getElementById('settings-nwd-budget')) return;
  const section = document.createElement('section');
  section.id = 'settings-performance';
  section.className = 'settings-section';
  const heading = document.createElement('h3');
  heading.className = 'settings-section-title';
  setI18nText(heading, 'settings.performance');
  const label = document.createElement('label');
  label.className = 'settings-field';
  label.htmlFor = 'settings-nwd-budget';
  setI18nText(label, 'settings.nwdBudget');
  const select = document.createElement('select');
  select.id = 'settings-nwd-budget';
  const hint = document.createElement('p');
  hint.className = 'settings-hint';
  hint.id = 'settings-nwd-budget-hint';
  setI18nText(hint, 'settings.nwdBudgetHint');
  const device = document.createElement('p');
  device.className = 'settings-hint';
  device.id = 'settings-nwd-budget-device';
  const fillOptions = () => {
    const current = select.value || String(readNwdGeometryBudget());
    select.replaceChildren(
      new Option(t('settings.nwdBudget5'), String(NWD_GEOMETRY_BUDGET_SAFE)),
      new Option(t('settings.nwdBudget8'), String(NWD_GEOMETRY_BUDGET_8GB)),
      new Option(t('settings.nwdBudget16'), String(NWD_GEOMETRY_BUDGET_16GB)),
      new Option(t('settings.nwdBudget32'), String(NWD_GEOMETRY_BUDGET_32GB))
    );
    const numeric = Number(current);
    select.value = String(NWD_GEOMETRY_BUDGETS.includes(numeric) ? numeric : readNwdGeometryBudget());
  };
  const renderDevice = () => {
    const gb = deviceMemoryHintGb();
    device.textContent = gb === null ? t('settings.nwdBudgetDeviceUnknown') : t('settings.nwdBudgetDevice', { gb });
  };
  fillOptions();
  renderDevice();
  select.addEventListener('change', () => {
    const requested = Number(select.value);
    if (requested > NWD_GEOMETRY_BUDGET_SAFE && readNwdGeometryBudget() !== requested) {
      if (!window.confirm(t('settings.nwdBudgetWarn'))) {
        select.value = String(readNwdGeometryBudget());
        return;
      }
    }
    const chosen = writeNwdGeometryBudget(requested);
    select.value = String(chosen);
    getViewer()?.setNwdGeometryBudget?.(chosen);
    void loadModelList();
  });
  onLanguageChange(() => { fillOptions(); renderDevice(); });
  window.addEventListener('tectum:nwd-budget-fallback', () => {
    writeNwdGeometryBudget(NWD_GEOMETRY_BUDGET_SAFE);
    select.value = String(NWD_GEOMETRY_BUDGET_SAFE);
    void loadModelList();
  });
  const detailLabel = document.createElement('label');
  detailLabel.className = 'settings-field';
  detailLabel.htmlFor = 'settings-nwd-detail';
  setI18nText(detailLabel, 'settings.nwdDetail');
  const detail = document.createElement('select');
  detail.id = 'settings-nwd-detail';
  const detailHint = document.createElement('p');
  detailHint.className = 'settings-hint';
  detailHint.id = 'settings-nwd-detail-hint';
  setI18nText(detailHint, 'settings.nwdDetailHint');
  const fillDetail = () => {
    const current = Number(detail.value) || readNwdDetailLevel();
    detail.replaceChildren(
      new Option(t('settings.nwdDetailFull'), '1'),
      new Option(t('settings.nwdDetailHalf'), '0.5'),
      new Option(t('settings.nwdDetailQuarter'), '0.25')
    );
    detail.value = NWD_DETAIL_LEVELS.includes(current) ? String(current) : '1';
  };
  fillDetail();
  detail.addEventListener('change', () => {
    const chosen = writeNwdDetailLevel(Number(detail.value));
    detail.value = String(chosen);
    getViewer()?.setNwdLod?.(chosen);
  });
  onLanguageChange(() => { fillDetail(); });
  section.append(heading, label, select, hint, device, detailLabel, detail, detailHint);
  dialog.append(section);
}
