import { action, el } from './nwd-evidence.js';

export function showBatch({list, rows, commit, close}) {
  const selected = new Map();
  const choices = new Map();
  const pending = rows.filter(row=>row.selected == null && row.candidates.length);
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Код тега, модель или путь';
  search.setAttribute('aria-label','Поиск кандидатов');
  const choicesList = el('div','','nwd-batch-list');
  const summary = el('strong');
  summary.setAttribute('role','status');
  const message = el('p','','form-error');
  message.setAttribute('role','alert');
  const buttons = el('div','','selection-actions');
  const submit = action('Подтвердить выбранные', save, true);
  const clear = action('Снять выбор',()=>{selected.clear();draw();});
  const select = action('Выбрать однозначные',()=>{
    for (const row of visible()) {
      const ref = row.candidates[0];
      const exact = !ref.property && ref.name.trim() === row.code.trim();
      if (row.count === 1 && usable(row,ref) && !row.history?.length &&
          (ref.assembly === 'equipment' || (!ref.parts && !ref.assembly && exact)) && selected.size < 500)
        selected.set(row.code,ref);
    }
    draw();
  });
  const back = action('К проверке по одному',close);
  const only = el('input');
  only.type='checkbox';
  const chosen = el('label','','nwd-add-candidate');
  chosen.append(only,'Только выбранные');
  const note = el('p','Отметьте нужные связи. Для нескольких вариантов укажите объект. «Выбрать однозначные» отмечает только точные имена и сборки по иерархии. Нумерованные детали и ALT отмечайте вручную. До подтверждения ничего не записывается.','form-note');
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
    summary.textContent = 'Выбрано связей — '+n+' из '+pending.length+' · Деталей — '+
      [...selected.values()].reduce((s,ref)=>s+ref.geometry,0)+(hidden?' · Вне фильтра — '+hidden:'');
    submit.disabled=!n || Boolean(hidden);
    clear.disabled=!n;
    select.disabled=only.checked || n>=500;
    message.textContent = hidden ? 'Очистите поиск, чтобы проверить все выбранные связи.' : n>=500 ? 'Выбрано 500 связей. Остальные можно подтвердить следующей группой.' : '';
  }
  function draw() {
    const top=choicesList.scrollTop;
    choicesList.replaceChildren();
    const filtered=visible();
    if (!filtered.length) choicesList.append(el('p','Нет подходящих строк.'));
    for (const row of filtered) {
      const line=el('div','','nwd-batch-line');
      const check=el('input');
      check.type='checkbox';
      check.setAttribute('aria-label','Выбрать '+row.code);
      const detail=el('div');
      detail.append(el('b',row.code));
      let ref = choices.get(row.code) || (row.count===1 ? row.candidates[0] : null);
      if (row.count>1) {
        const menu=el('select');
        menu.setAttribute('aria-label','Вариант для '+row.code);
        menu.add(new Option('Укажите объект',''));
        row.candidates.forEach((c,i)=>{
          const opt=new Option(c.model+' · '+c.path+' · № '+c.id,String(i));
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
          ref.assembly==='alt' ? 'ALT · проверьте исполнение' :
          ref.assembly==='numbered' ? 'Проверьте нумерованные детали' :
          ref.parts ? 'По иерархии оборудования' : 'По имени';
        detail.append(el('small',why+' · '+ref.geometry+(ref.parts?' из '+ref.total:'')+' дет.'),
          el('small',ref.model+' · '+ref.path+' · № '+ref.id));
        if (check.disabled) detail.append(el('small','Недоступно для группового подтверждения.'));
      }
      check.onchange=()=>{
        if (check.checked && selected.size>=500) {check.checked=false;message.textContent='За один раз можно подтвердить до 500 связей.';return;}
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
      close('Подтверждено связей — '+items.length+'.');
    } catch (error) {
      message.textContent=error.message+' Пакет не сохранён.';
    } finally {wrap.inert=false;}
  }
  search.oninput=draw;
  only.onchange=draw;
  draw();
  search.focus();
}
