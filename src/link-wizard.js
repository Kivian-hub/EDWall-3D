import { computeTagLinks, scanIfcCandidateKeys } from '../core/catalog/tag-linker.mjs';
import { checkAuditSize } from '../core/excel/audit-limit.mjs';
import { bindDialogFocusReturn, currentLanguage, t } from './i18n.js';
import { apiFetch } from './transport.js';

export function setupLinkWizard({ getTags, getElementsMeta, getFormat, request, write, onLinked, toaster }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'link-wizard-dialog';
  dlg.className = 'set-dialog link-wizard-dialog';
  dlg.setAttribute('aria-labelledby', 'link-wizard-title');
  bindDialogFocusReturn(dlg);
  document.body.append(dlg);

  let lastResult = null;
  let savedRules = [];

  async function loadRules() {
    try {
      const res = await request('/api/link-rules');
      savedRules = res.rules || [];
    } catch {
      savedRules = [];
    }
  }

  async function open() {
    const tags = getTags();
    const elements = getElementsMeta();
    await loadRules();

    dlg.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'link-wizard-body';

    const h2 = document.createElement('h2');
    h2.id = 'link-wizard-title';
    h2.textContent = t('linkWizard.title', { format: getFormat() || t('linkWizard.ifcOrRvm') });
    const lead = document.createElement('p');
    lead.className = 'form-note';
    lead.textContent = t('linkWizard.lead', { tags: tags.length, elements: elements.length });
    wrap.append(h2, lead);

    if (!elements.length) {
      const note = document.createElement('p');
      note.className = 'form-error';
      note.textContent = t('linkWizard.noElements');
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'detail-action';
      closeBtn.textContent = t('linkWizard.close');
      closeBtn.addEventListener('click', () => dlg.close());
      wrap.append(note, closeBtn);
      dlg.append(wrap);
      dlg.showModal();
      return;
    }

    const candidates = scanIfcCandidateKeys(elements);

    // Saved rules bar
    const rulesRow = document.createElement('div');
    rulesRow.className = 'lw-row';
    const ruleSelect = document.createElement('select');
    ruleSelect.setAttribute('aria-label', t('linkWizard.savedRule'));
    const refreshRuleSelect = () => {
      ruleSelect.replaceChildren(
        new Option(t('linkWizard.newRuleOption'), ''),
        ...savedRules.map((r) => new Option(`${r.name} (${r.ifcKey} ↔ ${r.registryKey})`, String(r.id)))
      );
    };
    refreshRuleSelect();
    const delRuleBtn = document.createElement('button');
    delRuleBtn.type = 'button';
    delRuleBtn.className = 'secondary-action';
    delRuleBtn.textContent = t('linkWizard.deleteRule');
    delRuleBtn.hidden = true;
    rulesRow.append(ruleSelect, delRuleBtn);

    // Key selectors
    const form = document.createElement('div');
    form.className = 'lw-grid';

    const ifcKeySelect = document.createElement('select');
    ifcKeySelect.id = 'lw-ifc-key';
    for (const c of candidates) {
      const sampleText = c.samples.length ? t('linkWizard.sampleSuffix', { sample: c.samples[0].slice(0, 28) }) : '';
      ifcKeySelect.append(new Option(`${c.key} (${c.pct}%${sampleText})`, c.key));
    }

    const regKeySelect = document.createElement('select');
    regKeySelect.id = 'lw-reg-key';
    regKeySelect.append(
      new Option(t('linkWizard.tagCodeOption'), 'code'),
      new Option(t('linkWizard.displayNameOption'), 'displayName'),
      new Option(t('linkWizard.elementNameOption'), 'ifcName')
    );

    const makeField = (labelText, control) => {
      const lbl = document.createElement('label');
      lbl.className = 'lw-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      lbl.append(span, control);
      return lbl;
    };

    const regexInput = document.createElement('input');
    regexInput.type = 'text';
    regexInput.placeholder = t('linkWizard.regexPlaceholder');

    const prefixInput = document.createElement('input');
    prefixInput.type = 'text';
    prefixInput.placeholder = t('linkWizard.prefixPlaceholder');

    const suffixInput = document.createElement('input');
    suffixInput.type = 'text';
    suffixInput.placeholder = t('linkWizard.suffixPlaceholder');

    const ruleNameInput = document.createElement('input');
    ruleNameInput.type = 'text';
    ruleNameInput.placeholder = t('linkWizard.ruleNamePlaceholder');
    ruleNameInput.value = t('linkWizard.defaultRule');

    form.append(
      makeField(t('linkWizard.modelProperty'), ifcKeySelect),
      makeField(t('linkWizard.registerField'), regKeySelect),
      makeField(t('linkWizard.regexField'), regexInput),
      makeField(t('linkWizard.removePrefix'), prefixInput),
      makeField(t('linkWizard.removeSuffix'), suffixInput),
      makeField(t('linkWizard.ruleNameField'), ruleNameInput)
    );

    // Checkboxes
    const checks = document.createElement('div');
    checks.className = 'lw-checks';
    const makeCheck = (text, checked) => {
      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      lbl.append(cb, ' ' + text);
      return { lbl, cb };
    };
    const cbCase = makeCheck(t('linkWizard.caseInsensitive'), false);
    const cbSep = makeCheck(t('linkWizard.ignoreSeparators'), false);
    const cbHomo = makeCheck(t('linkWizard.homoglyphs'), false);
    const cbInside = makeCheck(t('linkWizard.matchInsideName'), false);
    const cbReplace = makeCheck(t('linkWizard.replaceExisting'), false);
    checks.append(cbCase.lbl, cbSep.lbl, cbHomo.lbl, cbInside.lbl, cbReplace.lbl);

    const samplesBox = document.createElement('p');
    samplesBox.className = 'form-note';

    const errBox = document.createElement('p');
    errBox.className = 'form-error';
    errBox.hidden = true;

    const statsBox = document.createElement('div');
    statsBox.className = 'lw-stats';

    const previewTableWrap = document.createElement('div');
    previewTableWrap.className = 'lw-preview-wrap';

    const getOptions = () => ({
      regex: regexInput.value.trim(),
      stripPrefix: prefixInput.value.trim(),
      stripSuffix: suffixInput.value.trim(),
      ignoreCase: cbCase.cb.checked,
      ignoreSeparators: cbSep.cb.checked,
      homoglyphs: cbHomo.cb.checked,
      matchInsideName: cbInside.cb.checked
    });

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'detail-action';
    applyBtn.textContent = t('linkWizard.applyLinks');

    const exportDiffBtn = document.createElement('button');
    exportDiffBtn.type = 'button';
    exportDiffBtn.className = 'secondary-action';
    exportDiffBtn.textContent = t('linkWizard.exportMismatches');

    function recompute() {
      errBox.hidden = true;
      const cand = candidates.find((c) => c.key === ifcKeySelect.value);
      samplesBox.textContent = cand?.samples?.length
        ? t('linkWizard.sampleValues', { samples: cand.samples.join(' · ') })
        : '';

      try {
        lastResult = computeTagLinks({
          tags,
          elements,
          ifcKey: ifcKeySelect.value,
          registryKey: regKeySelect.value,
          options: getOptions()
        });
      } catch (e) {
        lastResult = null;
        errBox.textContent = t('linkWizard.regexError', { message: e.message });
        errBox.hidden = false;
        applyBtn.disabled = true;
        return;
      }

      const st = lastResult.stats;
      const makeBadge = (cls, prefix, count, suffix = '') => {
        const span = document.createElement('span');
        span.className = 'lw-badge ' + cls;
        const b = document.createElement('b');
        b.textContent = String(count);
        span.append(prefix, b, suffix);
        return span;
      };
      const badges = [
        makeBadge('ok', t('linkWizard.matchedTagsPrefix'), st.matchedTags, t('linkWizard.matchedElementsSuffix', { count: st.matchedElements })),
        makeBadge('warn', t('linkWizard.tagsWithout3dPrefix'), st.tagsWithout3d),
        makeBadge('info', t('linkWizard.ifcWithoutTagPrefix'), st.ifcWithoutTag)
      ];
      if (st.ambiguous) badges.push(makeBadge('fail', t('linkWizard.ambiguousPrefix'), st.ambiguous));
      statsBox.replaceChildren(...badges);
      applyBtn.disabled = st.matchedTags === 0;
      applyBtn.textContent = st.matchedTags ? t('linkWizard.applyLinksCount', { count: st.matchedTags }) : t('linkWizard.noMatches');

      previewTableWrap.replaceChildren();
      const tbl = document.createElement('table');
      tbl.className = 'lw-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const heading of [t('linkWizard.registerTag'), t('linkWizard.modelValue'), t('linkWizard.objects3d')]) {
        const th = document.createElement('th');
        th.textContent = heading;
        headRow.append(th);
      }
      thead.append(headRow);
      const tb = document.createElement('tbody');
      for (const m of lastResult.matches.slice(0, 40)) {
        const tr = document.createElement('tr');
        for (const value of [m.code, m.sampleValue, String(m.globalIds.length)]) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        tb.append(tr);
      }
      if (!lastResult.matches.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 3;
        td.className = 'form-note';
        td.textContent = t('linkWizard.noMatchesDetail');
        tr.append(td);
        tb.append(tr);
      }
      tbl.append(thead, tb);
      previewTableWrap.append(tbl);
    }

    ruleSelect.addEventListener('change', () => {
      const rule = savedRules.find((r) => String(r.id) === ruleSelect.value);
      delRuleBtn.hidden = !rule;
      if (!rule) return;
      if ([...ifcKeySelect.options].some((o) => o.value === rule.ifcKey)) ifcKeySelect.value = rule.ifcKey;
      regKeySelect.value = rule.registryKey || 'code';
      ruleNameInput.value = rule.name || '';
      const o = rule.options || {};
      regexInput.value = o.regex || '';
      prefixInput.value = o.stripPrefix || '';
      suffixInput.value = o.stripSuffix || '';
      cbCase.cb.checked = o.ignoreCase === true;
      cbSep.cb.checked = o.ignoreSeparators === true;
      cbHomo.cb.checked = o.homoglyphs === true;
      cbInside.cb.checked = o.matchInsideName === true;
      recompute();
    });

    delRuleBtn.addEventListener('click', async () => {
      const id = Number(ruleSelect.value);
      if (!id) return;
      await request('/api/link-rules/' + id, { method: 'DELETE' });
      await loadRules();
      refreshRuleSelect();
      delRuleBtn.hidden = true;
      toaster?.show(t('linkWizard.ruleDeleted'));
    });

    for (const el of [ifcKeySelect, regKeySelect, regexInput, prefixInput, suffixInput, cbCase.cb, cbSep.cb, cbHomo.cb, cbInside.cb]) {
      el.addEventListener('input', recompute);
      el.addEventListener('change', recompute);
    }

    applyBtn.addEventListener('click', async () => {
      if (!lastResult || !lastResult.matches.length) return;
      applyBtn.disabled = true;
      try {
        const res = await write('/api/geometry/apply-links', 'POST', {
          links: lastResult.matches.map((m) => ({ code: m.code, globalIds: m.globalIds })),
          replaceExisting: cbReplace.cb.checked
        });
        // Save rule for future IFC revisions
        const existingId = Number(ruleSelect.value) || undefined;
        await write(existingId ? '/api/link-rules/' + existingId : '/api/link-rules', existingId ? 'PUT' : 'POST', {
          name: ruleNameInput.value.trim() || t('linkWizard.defaultRule'),
          ifcKey: ifcKeySelect.value,
          registryKey: regKeySelect.value,
          options: getOptions()
        });
        toaster?.show(t('linkWizard.linkedCount', { count: res.linked }));
        dlg.close();
        await onLinked?.();
      } catch (e) {
        errBox.textContent = e.message;
        errBox.hidden = false;
      } finally {
        applyBtn.disabled = false;
      }
    });

    exportDiffBtn.addEventListener('click', async () => {
      if (!lastResult) return;
      const lang = currentLanguage();
      errBox.hidden = true;
      try {
        checkAuditSize(lastResult.tagsWithout3d.length+lastResult.ambiguous.length+lastResult.ifcWithoutTag.length,lang);
        const differences = [
          ...lastResult.tagsWithout3d.map((tag) => ({ code: tag.code, status: t('linkWizard.statusTagWithout3d'), before: [], after: [] })),
          ...lastResult.ambiguous.map((a) => ({ code: a.candidateCodes.join(' / '), status: t('linkWizard.statusAmbiguous'), before: [a.ifcValue], after: [a.guid] })),
          ...lastResult.ifcWithoutTag.map((e) => ({ code: e.ifcValue || e.guid, status: t('linkWizard.status3dWithoutTag', { ifcClass: e.ifcClass }), before: [e.guid], after: [] }))
        ];
        const res = await apiFetch('/api/export/audit.xlsx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ differences, lang })
        });
        if (!res.ok) throw new Error(t([401,403].includes(res.status)?'support.modelAccess':'audit.exportFailed'));
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'link-mismatches.xlsx';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        errBox.textContent = e instanceof TypeError ? t('audit.exportFailed') : e.message;
        errBox.hidden = false;
      }
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'secondary-action';
    closeBtn.textContent = t('linkWizard.close');
    closeBtn.addEventListener('click', () => dlg.close());

    const actions = document.createElement('div');
    actions.className = 'set-dialog-actions';
    actions.append(exportDiffBtn, closeBtn, applyBtn);

    wrap.append(rulesRow, form, samplesBox, checks, errBox, statsBox, previewTableWrap, actions);
    dlg.append(wrap);
    recompute();
    dlg.showModal();
  }

  return { open };
}
