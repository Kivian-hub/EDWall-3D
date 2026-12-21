import { exactTagKey } from '../core/catalog/tag-identity.mjs';
import { action, el } from './nwd-evidence.js';
import { t } from './i18n.js';

export function showBatch({list, rows, commit, close}) {
  const selected = new Map();
  const choices = new Map();
  const pending = rows.filter(row=>row.selected == null && row.candidates.length);
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('nwd.batchSearchPlaceholder');
  search.setAttribute('aria-label',t('nwd.batchSearchAria'));
  const choicesList = el('div','','nwd-batch-list');
  const summary = el('strong');
  summary.setAttribute('role','status');
  const message = el('p','','form-error');
  message.setAttribute('role','alert');
  const buttons = el('div','','selection-actions');
  const submit = action(t('nwd.batchConfirm'), save, true);
  const clear = action(t('nwd.batchClear'),()=>{selected.clear();draw();});
  const select = action(t('nwd.batchSelectUnambiguous'),()=>{
    for (const row of visible()) {
      const ref = row.candidates[0];
      const exact = !ref.property && exactTagKey(ref.name) === exactTagKey(row.code);
      if (row.count === 1 && usable(row,ref) && !row.history?.length &&
          (ref.assembly === 'equipment' || (!ref.parts && !ref.assembly && exact)) && selected.size < 500)
        selected.set(row.code,ref);
    }
    draw();
  });
  const back = action(t('nwd.batchBack'),close);
  const only = el('input');
  only.type='checkbox';
  const chosen = el('label','','nwd-add-candidate');
  chosen.append(only,t('nwd.batchOnlySelected'));
  const note = el('p',t('nwd.batchNote'),'form-note');
  buttons.append(select,clear,back);
  const wrap = el('div','','nwd-batch');
  wrap.append(note,search,buttons,chosen,choicesList,summary,message,submit);
  list.replaceChildren(wrap);
  function usable(row,ref) {
    return ref?.geometry && ref.revision && row.history?.findLast(e=>e.candidate?.model===ref.model &&
      e.candidate.id===ref.id && e.candidate.revision===ref.revision && e.candidate.path===ref.path)?.action !== 'reject';
  }
  function visible() {
    const query = search.value.trim().toLowerCase();
    return pending.filter(row=>(!only.checked || selected.has(row.code)) &&
      (!query || [row.code,...row.candidates.flatMap(r=>[r.path,r.model])].some(s=>s?.toLowerCase().includes(query))));
  }
  function counts() {
    const n=selected.size;
    const hidden = n-visible().filter(row=>selected.has(row.code)).length;
    summary.textContent = t('nwd.batchSummary', { selected: n, total: pending.length, parts: [...selected.values()].reduce((s,ref)=>s+ref.geometry,0) }) + (hidden ? t('nwd.batchOutside', { hidden }) : '');
    submit.disabled=!n || Boolean(hidden);
    clear.disabled=!n;
    select.disabled=only.checked || n>=500;
    message.textContent = hidden ? t('nwd.batchClearSearch') : n>=500 ? t('nwd.batchLimitNote') : '';
  }
  function draw() {
    const top=choicesList.scrollTop;
    choicesList.replaceChildren();
    const filtered=visible();
    if (!filtered.length) choicesList.append(el('p',t('nwd.batchNoRows')));
    for (const row of filtered) {
      const line=el('div','','nwd-batch-line');
      const check=el('input');
      check.type='checkbox';
      check.setAttribute('aria-label',t('nwd.batchSelectRow', { code: row.code }));
      const detail=el('div');
      detail.append(el('b',row.code));
      let ref = choices.get(row.code) || (row.count===1 ? row.candidates[0] : null);
      if (row.count>1) {
        const menu=el('select');
        menu.setAttribute('aria-label',t('nwd.batchCandidateFor', { code: row.code }));
        menu.add(new Option(t('nwd.batchChooseObject'),''));
        row.candidates.forEach((c,i)=>{
          const opt=new Option(t('nwd.batchCandidateLabel', { model: c.model, path: c.path, id: c.id }),String(i));
          opt.disabled=!usable(row,c);menu.add(opt);
        });
        menu.value=ref?String(row.candidates.indexOf(ref)):'';
        menu.onchange=()=>{
          selected.delete(row.code);
          choices.set(row.code,row.candidates[menu.value]);
          draw();
        };
        detail.append(menu);
      }
      check.disabled=!usable(row,ref);
      check.checked=selected.has(row.code);
      if (ref) {
        const why = ref.property ? ref.property.name+' = '+ref.property.value :
          ref.assembly==='alt' ? t('nwd.batchWhyAlt') :
          ref.assembly==='numbered' ? t('nwd.batchWhyNumbered') :
          ref.parts ? t('nwd.batchWhyParts') : t('nwd.batchWhyName');
        detail.append(el('small',ref.parts ? t('nwd.batchDetailTotal', { why, count: ref.geometry, total: ref.total }) : t('nwd.batchDetail', { why, count: ref.geometry })),
          el('small',t('nwd.batchCandidateLabel', { model: ref.model, path: ref.path, id: ref.id })));
        if (check.disabled) detail.append(el('small',t('nwd.batchUnavailable')));
      }
      check.onchange=()=>{
        if (check.checked && selected.size>=500) {check.checked=false;message.textContent=t('nwd.batchLimit');return;}
        if (check.checked) selected.set(row.code,ref); else selected.delete(row.code);
        if (only.checked) draw(); else counts();
      };
      line.append(check,detail);
      choicesList.append(line);
    }
    choicesList.scrollTop=top;
    counts();
  }
  async function save() {
    const items=Array.from(selected,([code,candidate])=>({code,candidate}));
    if (!items.length || submit.disabled) return;
    wrap.inert=true;
    message.textContent='';
    try {
      await commit({action:'confirmMany',items});
      close(t('nwd.batchConfirmed', { count: items.length }));
    } catch (error) {
      message.textContent=t('nwd.batchNotSaved', { message: error.message });
    } finally {wrap.inert=false;}
  }
  search.oninput=draw;
  only.onchange=draw;
  draw();
  search.focus();
}
