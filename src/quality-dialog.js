import { bindDialogFocusReturn, currentLanguage, setI18nAriaLabel, setI18nText, t } from './i18n.js';
import { apiFetch } from './transport.js';

export function setupQualityDialog({ request, onSelectTag, onOpenLinkWizard, getFormat, toaster }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'quality-dialog';
  dlg.className = 'set-dialog quality-dialog';
  setI18nAriaLabel(dlg, 'quality.dialogLabel');
  bindDialogFocusReturn(dlg);
  document.body.append(dlg);

  async function open() {
    if (dlg.open) return;
    const loading = document.createElement('p');
    loading.setAttribute('role', 'status');
    setI18nText(loading, 'quality.loading');
    const dismiss = document.createElement('button');
    setI18nText(dismiss, 'common.close');
    dismiss.addEventListener('click', () => dlg.close());
    dlg.replaceChildren(loading, dismiss);
    dlg.showModal();
    let report;
    try {
      report = await request('/api/quality');
    } catch (err) {
      if (dlg.contains(loading)) loading.textContent = t('quality.errorPrefix', { message: err.message });
      toaster?.show(err.message);
      return;
    }
    if (!dlg.open || !dlg.contains(loading)) return;

    dlg.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'quality-body';

    const h2 = document.createElement('h2');
    setI18nText(h2, 'quality.heading');

    // KPI cards
    const kpis = document.createElement('div');
    kpis.className = 'quality-kpis';
    const addKpi = (titleKey, val, tone = '') => {
      const card = document.createElement('div');
      card.className = 'quality-kpi ' + tone;
      const b = document.createElement('strong');
      b.textContent = String(val);
      const s = document.createElement('span');
      setI18nText(s, titleKey);
      card.append(b, s);
      kpis.append(card);
    };
    addKpi('quality.kpi.total', report.total);
    if(Number.isInteger(report.geometryCount))addKpi('quality.kpi.objects',report.geometryCount);
    if(report.multipleObjects)addKpi('quality.kpi.multiple',report.multipleObjects,'warn');
    addKpi('quality.kpi.coverage', `${report.coveragePct}% (${report.with3d})`, report.coveragePct >= 80 ? 'ok' : 'warn');
    addKpi('quality.kpi.without3d', report.without3dCount, report.without3dCount ? 'warn' : 'ok');
    if (report.unverifiedCount) addKpi('quality.kpi.unverified', report.unverifiedCount, 'warn');
    addKpi('quality.kpi.missingStatus', report.missingStatus);
    addKpi('quality.kpi.missingModule', report.missingModule);

    // Coverage progress bar
    const barWrap = document.createElement('div');
    barWrap.className = 'quality-bar';
    const barFill = document.createElement('div');
    barFill.className = 'quality-bar-fill';
    barFill.style.width = report.coveragePct + '%';
    barWrap.append(barFill);

    // Status distribution
    const statusBox = document.createElement('div');
    statusBox.className = 'quality-section';
    const sh = document.createElement('h4');
    setI18nText(sh, 'quality.statusHeading');
    const chips = document.createElement('div');
    chips.className = 'lw-stats';
    for (const [label, count] of Object.entries(report.byStatus || {}).sort((a, b) => b[1] - a[1])) {
      const span = document.createElement('span');
      span.className = 'lw-badge';
      span.textContent = `${label}: ${count}`;
      chips.append(span);
    }
    statusBox.append(sh, chips);

    // Unlinked tags preview
    const missBox = document.createElement('div');
    missBox.className = 'quality-section';
    const mh = document.createElement('h4');
    setI18nText(mh, 'quality.without3dHeading', { count: report.without3dCount });
    missBox.append(mh);

    if (report.without3d?.length) {
      const tableWrap = document.createElement('div');
      tableWrap.className = 'lw-preview-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'lw-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const headingKey of ['quality.table.tag', 'quality.table.name', 'quality.table.class']) {
        const th = document.createElement('th');
        setI18nText(th, headingKey);
        headRow.append(th);
      }
      thead.append(headRow);
      const tb = document.createElement('tbody');
      tbl.append(thead, tb);
      for (const item of report.without3d.slice(0, 80)) {
        const tr = document.createElement('tr');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link-inline-btn';
        btn.textContent = item.code;
        btn.addEventListener('click', () => {
          dlg.close();
          onSelectTag?.(item.code);
        });
        const td0 = document.createElement('td');
        td0.append(btn);
        const td1 = document.createElement('td');
        td1.textContent = item.name || '—';
        const td2 = document.createElement('td');
        td2.textContent = item.category || '—';
        tr.append(td0, td1, td2);
        tb.append(tr);
      }
      tableWrap.append(tbl);
      missBox.append(tableWrap);
    } else {
      const okP = document.createElement('p');
      okP.className = 'form-note';
      setI18nText(okP, report.unverifiedCount ? 'quality.unverifiedNote' : 'quality.allLinkedNote');
      missBox.append(okP);
    }

    const actions = document.createElement('div');
    actions.className = 'set-dialog-actions';

    if (report.without3dCount > 0) {
      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'secondary-action';
      setI18nText(exportBtn, 'quality.exportMissing');
      exportBtn.addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/export/tags.xlsx', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ codes: report.without3d.map((item) => item.code), lang: currentLanguage() })
          });
          if (!res.ok) throw new Error(t('quality.exportError'));
          const blob = await res.blob();
          const u = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = u;
          a.download = 'tags-without-3d.xlsx';
          a.click();
          setTimeout(() => URL.revokeObjectURL(u), 1000);
        } catch (err) {
          toaster?.show(err.message);
        }
      });

      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'secondary-action';
      const format = getFormat();
      linkBtn.hidden = !format;
      setI18nText(linkBtn, 'quality.linkWithFormat', { format });
      linkBtn.addEventListener('click', () => {
        dlg.close();
        onOpenLinkWizard?.();
      });
      actions.append(exportBtn, linkBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'detail-action';
    setI18nText(closeBtn, 'common.close');
    closeBtn.addEventListener('click', () => dlg.close());
    actions.append(closeBtn);

    const breakdown=document.createElement('details');
    const heading=document.createElement('summary');
    heading.textContent=t('main.moduleLabel')+' · '+t('somaCard.discipline');
    breakdown.append(heading);
    for(const item of report.byModuleDiscipline||[]){
      const line=document.createElement('div');
      line.textContent=[item.module||'—',item.discipline||'—',t('quality.group',{tags:item.count,objects:item.objects})].join(' · ');
      breakdown.append(line);
    }
    wrap.append(h2, kpis, barWrap, breakdown, statusBox, missBox, actions);
    dlg.append(wrap);
    closeBtn.focus();
  }

  return { open };
}
