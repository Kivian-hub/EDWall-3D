import { computeTagLinks, scanIfcCandidateKeys } from '../core/catalog/tag-linker.mjs';
import { currentLanguage, translateText } from './i18n.js';
import { apiFetch } from './transport.js';

export function setupLinkWizard({ getTags, getElementsMeta, getFormat, request, write, onLinked, toaster }) {
  const dlg = document.createElement('dialog');
  dlg.id = 'link-wizard-dialog';
  dlg.className = 'set-dialog link-wizard-dialog';
  dlg.setAttribute('aria-labelledby', 'link-wizard-title');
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
    h2.textContent = 'Связать реестр с моделью ' + (getFormat() || 'IFC или RVM');
    const lead = document.createElement('p');
    lead.className = 'form-note';
    lead.textContent = `В реестре: ${tags.length} тегов · В загруженной 3D-модели: ${elements.length} элементов с метаданными.`;
    wrap.append(h2, lead);

    if (!elements.length) {
      const note = document.createElement('p');
      note.className = 'form-error';
      note.textContent = 'Включите слой IFC или RVM с данными элементов.';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'detail-action';
      closeBtn.textContent = 'Закрыть';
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
    ruleSelect.setAttribute('aria-label', 'Сохранённое правило');
    const refreshRuleSelect = () => {
      ruleSelect.replaceChildren(
        new Option('— Новое правило —', ''),
        ...savedRules.map((r) => new Option(`${r.name} (${r.ifcKey} ↔ ${r.registryKey})`, String(r.id)))
      );
    };
    refreshRuleSelect();
    const delRuleBtn = document.createElement('button');
    delRuleBtn.type = 'button';
    delRuleBtn.className = 'secondary-action';
    delRuleBtn.textContent = 'Удалить правило';
    delRuleBtn.hidden = true;
    rulesRow.append(ruleSelect, delRuleBtn);

    // Key selectors
    const form = document.createElement('div');
    form.className = 'lw-grid';

    const ifcKeySelect = document.createElement('select');
    ifcKeySelect.id = 'lw-ifc-key';
    for (const c of candidates) {
      const sampleText = c.samples.length ? ` · напр. ${c.samples[0].slice(0, 28)}` : '';
      ifcKeySelect.append(new Option(`${c.key} (${c.pct}%${sampleText})`, c.key));
    }

    const regKeySelect = document.createElement('select');
    regKeySelect.id = 'lw-reg-key';
    regKeySelect.append(
      new Option('Код тега (code)', 'code'),
      new Option('Наименование (displayName)', 'displayName'),
      new Option('Имя элемента', 'ifcName')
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
    regexInput.placeholder = 'напр. ^(\\S+)\\s*/ (необязательно)';

    const prefixInput = document.createElement('input');
    prefixInput.type = 'text';
    prefixInput.placeholder = 'Удалить префикс (напр. EQ-)';

    const suffixInput = document.createElement('input');
    suffixInput.type = 'text';
    suffixInput.placeholder = 'Удалить суффикс';

    const ruleNameInput = document.createElement('input');
    ruleNameInput.type = 'text';
    ruleNameInput.placeholder = 'Название правила для сохранения';
    ruleNameInput.value = translateText('Основное правило');

    form.append(
      makeField('Свойство модели', ifcKeySelect),
      makeField('Поле в реестре', regKeySelect),
      makeField('Регулярное выражение для свойства', regexInput),
      makeField('Удалить префикс', prefixInput),
      makeField('Удалить суффикс', suffixInput),
      makeField('Имя правила (для повторных ревизий)', ruleNameInput)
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
    const cbCase = makeCheck('Без учёта регистра', false);
    const cbSep = makeCheck('Игнорировать пробелы, дефисы, слэши', false);
    const cbHomo = makeCheck('Похожие рус/лат буквы (Р/P, С/C, А/A…)', false);
    const cbInside = makeCheck('Искать тег внутри длинного имени элемента', false);
    const cbReplace = makeCheck('Заменить старые привязки у совпавших тегов', false);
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
    applyBtn.textContent = 'Применить связи';

    const exportDiffBtn = document.createElement('button');
    exportDiffBtn.type = 'button';
    exportDiffBtn.className = 'secondary-action';
    exportDiffBtn.textContent = 'Выгрузить несовпадения (.xlsx)';

    function recompute() {
      errBox.hidden = true;
      const cand = candidates.find((c) => c.key === ifcKeySelect.value);
      samplesBox.textContent = cand?.samples?.length
        ? 'Примеры значений: ' + cand.samples.join(' · ')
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
        errBox.textContent = 'Ошибка в регулярном выражении: ' + e.message;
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
        makeBadge('ok', 'Совпало тегов: ', st.matchedTags, ` (${st.matchedElements} 3D-объектов)`),
        makeBadge('warn', 'Тегов без 3D: ', st.tagsWithout3d),
        makeBadge('info', '3D без тега: ', st.ifcWithoutTag)
      ];
      if (st.ambiguous) badges.push(makeBadge('fail', 'Неоднозначных: ', st.ambiguous));
      statsBox.replaceChildren(...badges);
      applyBtn.disabled = st.matchedTags === 0;
      applyBtn.textContent = st.matchedTags ? `Применить связи (${st.matchedTags})` : 'Совпадений нет';

      previewTableWrap.replaceChildren();
      const tbl = document.createElement('table');
      tbl.className = 'lw-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const heading of ['Тег реестра', 'Значение в модели', 'Объектов 3D']) {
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
        td.textContent = 'Нет совпадений по выбранному полю. Попробуйте другое свойство модели или регулярное выражение.';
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
      toaster?.show('Правило удалено');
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
          name: ruleNameInput.value.trim() || 'Основное правило',
          ifcKey: ifcKeySelect.value,
          registryKey: regKeySelect.value,
          options: getOptions()
        });
        toaster?.show(`Связано объектов: ${res.linked}`);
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
      const localize = (value) => (lang === 'en' ? translateText(value) : value);
      const differences = [
        ...lastResult.tagsWithout3d.map((t) => ({ code: t.code, status: localize('Тег без 3D'), before: [], after: [] })),
        ...lastResult.ambiguous.map((a) => ({ code: a.candidateCodes.join(' / '), status: localize('Неоднозначное совпадение'), before: [a.ifcValue], after: [a.guid] })),
        ...lastResult.ifcWithoutTag.slice(0, 5000).map((e) => ({ code: e.ifcValue || e.guid, status: localize('3D без тега (' + e.ifcClass + ')'), before: [e.guid], after: [] }))
      ];
      try {
        const res = await apiFetch('/api/export/audit.xlsx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ differences, lang })
        });
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'link-mismatches.xlsx';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        toaster?.show(e.message);
      }
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'secondary-action';
    closeBtn.textContent = 'Закрыть';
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
