import { currentLanguage, t } from './i18n.js';

const operations = () => ({ eq:t('datasetWorkspace.opEq'), ne:t('datasetWorkspace.opNe'), gt:t('datasetWorkspace.opGt'), gte:t('datasetWorkspace.opGte'), lt:t('datasetWorkspace.opLt'), lte:t('datasetWorkspace.opLte'), contains:t('datasetWorkspace.opContains'), empty:t('datasetWorkspace.opEmpty'), notEmpty:t('datasetWorkspace.opNotEmpty') });
const types = () => ({ text:t('datasetWorkspace.typeText'), number:t('datasetWorkspace.typeNumber'), date:t('datasetWorkspace.typeDate'), boolean:t('datasetWorkspace.typeBoolean') });
const palette = ['#13796e','#9a5d27','#485eb0','#a34c71','#47783b','#77539a','#326d8c','#a05236'];
const scale = ['#c9e5e1','#94c8be','#5ba99a','#278679','#095e55'];
const locale = () => (currentLanguage() === 'en' ? 'en-US' : 'ru-RU');
const fmt = value => value == null ? '—'
  : typeof value === 'boolean' ? (value ? t('valueOrigins.yes') : t('valueOrigins.no'))
  : typeof value === 'number' ? value.toLocaleString(locale()) : String(value);
const el = (tag, value) => { const node = document.createElement(tag); if (value !== undefined) node.textContent = value; return node; };
function options(select, pairs, previous = select.value) {
  select.replaceChildren(...pairs.map(([value,title]) => new Option(title, String(value))));
  if ([...select.options].some(item => item.value === String(previous))) select.value = previous;
}
function action(text, click) {
  const button = el('button', text); button.type = 'button'; button.className = 'secondary-action';
  button.addEventListener('click', click); return button;
}
function localDate() {
  const now = new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}

export function setupDatasetWorkspace({ standardField, read, write, geometryKind, paint, clearPaint, openSource, openScene, onClose, martUrl, downloadMart }) {
  const get = id => document.getElementById(id);
  const dialog = get('dataset-dialog');
  const size = 50;
  let sources = [], columns = [], list = [], envelope, recipe, selectedGroup, offset = 0, generation = 0;
  let savedId, revision, formDirty = false, lastTrigger, linkedRow, editingLive;
  let savedJoin;
  let sheetSelection;
  const fieldTypes = new Map();
  const status = value => { get('dataset-status').textContent = value; };
  let publicationTicket = 0;
  function publicationMessage(info) {
    const line = get('ds-publication');
    line.hidden = !savedId || revision == null;
    get('ds-publish').hidden = !info.enabled;
    if (!info.enabled) {
      line.textContent = location.protocol==='file:' ? t('datasetWorkspace.portableLocal') :
        t('datasetWorkspace.publicationDisabled');
      return;
    }
    if (info.revision == null) {
      line.textContent = info.local ? t('datasetWorkspace.notPublishedLocal') : t('datasetWorkspace.notPublishedServer');
      return;
    }
    line.textContent = t('datasetWorkspace.publishedVersion', { revision: info.revision }) + ' · ' +
      new Date(info.publishedAt).toLocaleString(locale()) + ' · ' +
      (info.local ? t('datasetWorkspace.martFile') : t('datasetWorkspace.serverFile')) + info.path;
  }
  async function refreshPublication() {
    const ticket = ++publicationTicket;
    publicationMessage({ enabled:false });
    if (!savedId || revision == null) return;
    try {
      const info = await read('/api/datasets/' + savedId + '/publication');
      if (ticket === publicationTicket) publicationMessage(info);
    } catch (error) {
      if (ticket === publicationTicket) status(error.message);
    }
  }
  function source(id) { return sources.find(item => String(item.id) === String(id)); }
  function applySheetSelection(selection) {
    sheetSelection = selection;
    get('ds-sheet-selection').hidden = !selection;
    get('ds-sheet-selection-note').textContent = selection ?
      t('datasetWorkspace.sourceSelection') + (selection.query ? t('datasetWorkspace.searchQuery', { query: selection.query }) : '') +
      (selection.filters?.length ? t('datasetWorkspace.columnFiltersCount', { count: selection.filters.length }) : '') +
      (selection.geometry === 'missing' ? t('datasetWorkspace.geometryMissing') :
        selection.geometry === 'linked' ? t('datasetWorkspace.geometryLinked') : '') +
      (selection.sort ? t('datasetWorkspace.sheetSort') : '') : '';
  }
  const caption = item => [item.sheet || item.name, item.source].filter(Boolean).join(' · ');
  const colTitle = col => (col.ref[0]==='L'?t('datasetWorkspace.mainRole'):t('datasetWorkspace.secondRole')) + ' · ' + col.letter + ' · ' + col.label;
  function refreshColumns(selectedTypes) {
    const left = source(get('ds-left').value), right = source(get('ds-right').value);
    columns = [[left,'L'],[right,'R']].flatMap(([item,role]) => (item?.columns || []).map(col => ({...col,ref:role + ':' + col.letter})));
    if(standardField)columns.sort((a,b)=>Number(standardField(b.label))-Number(standardField(a.label)));
    for (const [id,side] of [['ds-key-left','L'],['ds-key-right','R']]) {
      const fields = columns.filter(col=>col.ref[0] === side);
      options(get(id), fields.map(col=>[col.ref,colTitle(col)]), get(id).value || fields.find(col=>col.isTag)?.ref);
    }
    const items = columns.map(col=>[col.ref,colTitle(col)]);
    for (const id of ['ds-due','ds-completed','ds-group','ds-a','ds-b','ds-measure']) {
      const none = id === 'ds-group' ? t('datasetWorkspace.noGrouping') : id === 'ds-completed' ? t('datasetWorkspace.notSet') : t('datasetWorkspace.selectField');
      options(get(id), [['',none],...items]);
    }
    const chosen = new Map([...get('ds-publish-fields').querySelectorAll('input')].map(c=>[c.value,c.checked]));
    get('ds-publish-fields').replaceChildren(...columns.map(col=>{
      const label=el('label');label.className='dataset-check';
      const input=el('input');input.type='checkbox';input.value=col.ref;input.checked=chosen.get(col.ref)??true;
      label.append(input,document.createTextNode(colTitle(col)));return label;
    }));
    const box = get('ds-types');
    box.replaceChildren(...columns.map(col => {
      const label = el('label', colTitle(col));
      const input = el('select');
      input.dataset.typeRef = col.ref;
      options(input, [['',t('datasetWorkspace.detectAuto')],...Object.entries(types())], selectedTypes?.[col.ref] || fieldTypes.get(col.ref) || '');
      input.onchange = () => fieldTypes.set(col.ref,input.value);
      label.append(input); return label;
    }));
    for (const rule of get('ds-filters').children) options(rule.querySelector('select'),items);
    visibility();
  }
  function fillSources(left, right) {
    const items = sources.map(item=>[item.id,caption(item)]);
    options(get('ds-left'),items,left ?? get('ds-left').value);
    options(get('ds-right'),[['',t('datasetWorkspace.noSecondTable')], ...items.filter(([id])=>String(id)!==get('ds-left').value)],right ?? get('ds-right').value);
    refreshColumns();
  }
  function visibility() {
    const calc = get('ds-calc').value;
    for (const [marker,visible] of [['join',Boolean(get('ds-right').value)],['overdue',calc==='overdue' || calc==='late-completion'],['compare',calc==='compare'],['calculated',Boolean(calc)]]) {
      for (const label of dialog.querySelectorAll('[data-ds-'+marker+']')) label.hidden = !visible;
    }
    const sum = get('ds-metric').value === 'sum', measure = get('ds-measure').value;
    get('ds-measure-wrap').hidden = !sum;
    get('ds-fact-key-wrap').hidden = !sum || !measure;
    options(get('ds-fact-key'), [['', t('datasetWorkspace.oneRecordPerRow')],
      ...columns.filter(col => col.ref[0] === measure[0] && col.ref !== measure).map(col => [col.ref, colTitle(col)])]);
  }
  function addFilter(rule = {}) {
    const row = el('div'); row.className='dataset-filter';
    const field=el('select'), op=el('select'), input=el('input');
    field.setAttribute('aria-label',t('datasetWorkspace.conditionField')); op.setAttribute('aria-label',t('datasetWorkspace.condition')); input.setAttribute('aria-label',t('datasetWorkspace.conditionValue'));
    options(field, columns.map(col=>[col.ref,colTitle(col)]),rule.field);
    options(op,Object.entries(operations()),rule.op || 'eq');
    input.value=rule.value ?? '';
    const change=()=>{ input.hidden=['empty','notEmpty'].includes(op.value); }; op.onchange=change; change();
    row.append(field,op,input,action(t('datasetWorkspace.removeCondition'),()=>{row.remove(); dirty();}));
    get('ds-filters').append(row);
  }
  function collectRecipe() {
    const leftTableId=Number(get('ds-left').value), rightTableId=Number(get('ds-right').value);
    if (!leftTableId) throw new Error(t('datasetWorkspace.selectMainTable'));
    const typed = new Map([...get('ds-types').querySelectorAll('select')].filter(s=>s.value).map(s=>[s.dataset.typeRef,s.value]));
    const required = (id, msg) => { const value=get(id).value; if(!value) throw new Error(msg); return value; };
    const filters = [...get('ds-filters').children].map(row => {
      const [field,op,input] = row.querySelectorAll('select,input');
      return { field:field.value, op:op.value, ...(!['empty','notEmpty'].includes(op.value) && {value:input.value}) };
    });
    let calculation;
    const calcMode = get('ds-calc').value;
    if (calcMode === 'overdue' || calcMode === 'late-completion') {
      const field=required('ds-due',t('datasetWorkspace.selectDueColumn'));
      const completedField = calcMode === 'late-completion' ? required('ds-completed',t('datasetWorkspace.selectActualDate')) : get('ds-completed').value;
      calculation={ kind:'overdue', field, asOf:required('ds-date',t('datasetWorkspace.selectAsOfDate')),
        ...(completedField && { completedField }), ...(calcMode === 'late-completion' && { rule:calcMode }) };
      typed.set(field,'date'); if (completedField) typed.set(completedField,'date');
    } else if (get('ds-calc').value === 'compare') {
      calculation={kind:'compare',left:required('ds-a',t('datasetWorkspace.selectFirstCompare')),op:get('ds-op').value,right:required('ds-b',t('datasetWorkspace.selectSecondCompare'))};
    }
    if (calculation && get('ds-only').checked) filters.push({field:'calc:'+calculation.kind,op:'eq',value:true});
    const metric={op:get('ds-metric').value};
    if (metric.op === 'sum') {
      metric.field = required('ds-measure',t('datasetWorkspace.selectSumField'));
      typed.set(metric.field, 'number');
      const factKey = get('ds-fact-key').value;
      if (factKey) { metric.factKey = factKey; typed.set(factKey, 'text'); }
    }
    const leftKey = get('ds-key-left').value, rightKey = get('ds-key-right').value;
    const keepSavedJoin = savedJoin?.leftTableId === leftTableId && savedJoin.rightTableId === rightTableId &&
      savedJoin.join?.left === leftKey && savedJoin.join?.right === rightKey;
    const publishFields=[...get('ds-publish-fields').querySelectorAll('input:checked')].map(c=>c.value);
    const requiredFields=[metric.field,metric.factKey,get('ds-group').value].filter(Boolean);
    if (!publishFields.length || requiredFields.some(ref=>!publishFields.includes(ref)))
      throw new Error(t('datasetWorkspace.includeMetabaseFields'));
    return {leftTableId,publishFields, ...(rightTableId && {rightTableId,join:{left:leftKey,right:rightKey,
      ...(keepSavedJoin ? savedJoin.join : {mode:'exact-tag'})}}),
      grain:'row',fields:[...typed].map(([ref,type])=>({ref,type})), ...(calculation && {calculation}), filters,
      ...(sheetSelection && { sheetSelection }), groupBy:get('ds-group').value || null,metric,
      visualization:{color:get('ds-color').value}};
  }
  function setRecipe(value) {
    savedJoin = value;
    applySheetSelection(value.sheetSelection);
    get('ds-color').value=value.visualization?.color || 'category';
    fieldTypes.clear(); for(const field of value.fields || []) fieldTypes.set(field.ref,field.type);
    fillSources(value.leftTableId, value.rightTableId || '');
    for (const input of get('ds-publish-fields').querySelectorAll('input')) input.checked=!value.publishFields || value.publishFields.includes(input.value);
    get('ds-key-left').value=value.join?.left || get('ds-key-left').value;
    get('ds-key-right').value=value.join?.right || get('ds-key-right').value;
    const calc=value.calculation;
    get('ds-calc').value=calc?.rule === 'late-completion' ? calc.rule : calc?.kind || '';
    get('ds-due').value=calc?.field || ''; get('ds-completed').value=calc?.completedField || '';
    get('ds-date').value=calc?.asOf || localDate(); get('ds-a').value=calc?.left || ''; get('ds-b').value=calc?.right || '';
    get('ds-op').value=calc?.op || 'gt'; get('ds-group').value=value.groupBy || ''; get('ds-metric').value=value.metric.op;
    get('ds-measure').value=value.metric.field || '';
    visibility();
    get('ds-fact-key').value=value.metric.factKey || '';
    get('ds-filters').replaceChildren(); get('ds-only').checked=false;
    for(const f of value.filters || []) { if(f.field === 'calc:'+calc?.kind && f.op === 'eq' && f.value === true) get('ds-only').checked=true; else addFilter(f); }
    visibility();
  }
  function dirty() {
    if (!envelope) return;
    formDirty=true; generation++; clearPaint(); get('dataset-result').hidden=true;
    status(t('datasetWorkspace.paramsChanged'));
  }
  function colors(groups) {
    const values = groups.map(g=>g.value).filter(Number.isFinite);
    const lo=values.reduce((a,b)=>Math.min(a,b),Infinity), hi=values.reduce((a,b)=>Math.max(a,b),-Infinity);
    return groups.map((group,index) => {
      const pos=hi>lo ? Math.round((group.value-lo)/(hi-lo)*(scale.length-1)) : 2;
      const color = get('ds-color').value==='category' ? palette[index%palette.length] : Number.isFinite(group.value) ? scale[pos] : '#78828a';
      return {...group,color};
    });
  }
  function selectGroup(key) { selectedGroup=key;linkedRow=undefined; offset=0; void pageData(true); }
  function legend(groups) {
    const visible=selectedGroup===undefined?groups:groups.filter(g=>g.key===selectedGroup);
    const groupTags=[...new Set(visible.flatMap(g=>g.tags || []))];
    const states=groupTags.map(geometryKind);
    const missing=states.filter(state=>state==='data').length, pending=states.filter(state=>['pending','unavailable'].includes(state)).length;
    const untagged=visible.reduce((n,g)=>n+(g.untaggedRows || 0),0);
    const noDue=envelope.result.totals.missingDueRows;
    const colorByTag = new Map(), conflictTags = new Set();
    for (const group of visible) {
      for (const tag of group.tags || []) {
        if (colorByTag.has(tag) && colorByTag.get(tag) !== group.key) conflictTags.add(tag);
        colorByTag.set(tag, group.key);
      }
    }
    get('ds-coverage').textContent=t('datasetWorkspace.coverage', { tags: groupTags.length, linked: states.filter(s=>s==='linked').length, missing, pending, untagged })+(noDue==null?'':t('datasetWorkspace.noDueSuffix', { count: noDue }));
    const scaleText=get('ds-color').value==='number' ? t('datasetWorkspace.groupValue') : t('datasetWorkspace.categories');
    const modelLegend=get('dataset-scene-legend');
    modelLegend.replaceChildren(el('strong', scaleText));
    for (const g of visible) {
      const item=el('span'); const swatch=el('i'); swatch.style.backgroundColor=g.color; swatch.className='status-swatch';
      item.append(swatch,document.createTextNode(g.label+' · '+fmt(g.value))); modelLegend.append(item);
    }
    modelLegend.append(el('span',t('datasetWorkspace.tagsWithout3dCount', { count: missing })),el('span',t('datasetWorkspace.untaggedRows', { count: untagged })));
    if (conflictTags.size) modelLegend.append(el('span',t('datasetWorkspace.conflictGroups', { count: conflictTags.size })));
    if(noDue!=null) modelLegend.append(el('span',t('datasetWorkspace.noDueLegend', { count: noDue })));
    get('ds-scene').disabled=!compatible() || !states.some(state=>state==='linked' || state==='pending');
    return visible;
  }
  function draw() {
    const r=envelope.result, groups=colors(r.groups || []);
    const selected=groups.find(g=>g.key===selectedGroup);
    get('dataset-result').hidden=false; get('ds-heading').textContent=envelope.name || t('datasetWorkspace.result');
    get('ds-total').textContent=t('datasetWorkspace.totalFiltered', { filtered: fmt(r.totals.filteredRows), input: fmt(r.totals.inputRows), metric: recipe.metric.op==='sum'?t('datasetWorkspace.sum'):t('datasetWorkspace.count'), value: fmt(r.totals.value) });
    if (r.totals.factCount != null && recipe.metric.op === 'sum') {
      get('ds-total').textContent = t('datasetWorkspace.totalFact', { label: recipe.metric.factKey ? t('datasetWorkspace.records') : t('datasetWorkspace.sourceRowsLabel'), count: fmt(r.totals.factCount), source: fmt(r.totals.sourceCount), value: fmt(r.totals.value) });
    }
    const rule = get('ds-rule'), calc = recipe.calculation;
    rule.hidden = calc?.kind !== 'overdue';
    if (!rule.hidden) {
      const field = ref => r.columns.find(c => c.ref === ref)?.label || ref;
      rule.textContent = (calc.rule === 'late-completion' ? t('datasetWorkspace.lateCompletion') :
        calc.completedField ? t('datasetWorkspace.openOverdue') : t('datasetWorkspace.deadlinePassed')) +
        t('datasetWorkspace.ruleAsOf', { date: fmt(calc.asOf) }) + t('datasetWorkspace.rulePlan', { field: field(calc.field) }) +
        (calc.completedField ? t('datasetWorkspace.ruleFact', { field: field(calc.completedField) }) : t('datasetWorkspace.ruleNoCompletion'));
    }
    const warnings = get('ds-warnings');
    warnings.replaceChildren(...(r.warnings || []).map(w => {
      const line = el('p', w.message + ' · ' + w.count);
      for (const origin of (w.examples || []).filter(item => item.tableId && item.rowNumber).slice(0, 5)) {
        const target = (origin.sheet || t('datasetWorkspace.sourceFallback')) + ' · ' + origin.rowNumber + (origin.letter ? ' · ' + origin.letter : '');
        line.append(' ', action(target, event => leaveFor(event.currentTarget, () => openSource(origin.tableId, origin.rowNumber))));
      }
      return line;
    }));
    if (envelope.modelCompatibility?.message) warnings.append(el('p', envelope.modelCompatibility.message));
    const max=groups.reduce((n,g)=>Math.max(n, Math.abs(g.value || 0)),0);
    get('ds-chart').replaceChildren(...(recipe.groupBy ? groups : []).map(g=>{
      const btn=action('',()=>selectGroup(selectedGroup===g.key?undefined:g.key));
      btn.dataset.group=g.key; btn.setAttribute('aria-pressed',String(g.key===selectedGroup));
      btn.setAttribute('aria-label',t('datasetWorkspace.groupAria', { label: g.label, value: fmt(g.value), count: g.rowCount }));
      const mark=el('span'); mark.className='dataset-bar'; mark.style.backgroundColor=g.color;
      mark.style.width=max ? (Math.abs(g.value || 0)/max*100)+'%' : '0';
      const track=el('span'); track.className='dataset-track'; track.append(mark);
      btn.append(el('span',g.label),track,el('strong',fmt(g.value))); return btn;
    }));
    get('ds-all').hidden=selectedGroup===undefined;
    const table=get('ds-table'), head=el('tr');
    const hasTags = r.columns.some(c => c.isTag) || Boolean(r.tags?.length);
    get('ds-scene').hidden = get('ds-coverage').hidden = !hasTags;
    get('ds-color').closest('.dataset-head').hidden = !recipe.groupBy;
    const headings = [t('datasetWorkspace.sourceRowsHeading')];
    if (hasTags) headings.push(t('datasetWorkspace.tagsHeading'));
    if (recipe.rightTableId) headings.push(t('datasetWorkspace.joinHeading'));
    for (const title of [...headings, ...r.columns.map(c=>c.label)]) head.append(el('th',title));
    table.tHead.replaceChildren(head);
    const joins={single:t('datasetWorkspace.joinSingle'),matched:t('datasetWorkspace.joinMatched'),unmatched:t('datasetWorkspace.joinUnmatched'),ambiguous:t('datasetWorkspace.joinAmbiguous'),missingKey:t('datasetWorkspace.joinMissingKey')};
    table.tBodies[0].replaceChildren(...r.rows.map(row=>{
      const tr=el('tr'), links=el('td');
      tr.dataset.key=row.key;
      if(row.key===linkedRow) tr.setAttribute('aria-current','true');
      for(const origin of [...(row.origins || []),...(row.joinCandidateOrigins || [])]) {
        const candidate=(row.joinCandidateOrigins || []).includes(origin);
        const btn=action((candidate?t('datasetWorkspace.candidatePrefix'):'')+origin.sheet+' · '+origin.rowNumber,event=>leaveFor(event.currentTarget,() => openSource(origin.tableId,origin.rowNumber)));
        btn.append(el('small',(origin.role==='R'?t('datasetWorkspace.secondRole'):t('datasetWorkspace.mainRole'))+' · '+origin.source));
        btn.title=origin.source+' / '+origin.sheet; links.append(btn);
      }
      tr.append(links);
      if (hasTags) tr.append(Object.assign(el('td',(row.tags || []).join(', ') || '—'),{translate:false}));
      if (recipe.rightTableId) tr.append(el('td',joins[row.joinStatus] || row.joinStatus));
      for(const c of r.columns) tr.append(Object.assign(el('td',fmt(row.values[c.ref])),{translate:false})); return tr;
    }));
    const total=envelope.totalRows ?? selected?.rowCount ?? r.totals.filteredRows;
    get('ds-range').textContent=total ? t('datasetWorkspace.range', { from: offset+1, to: offset+r.rows.length, total }) : t('datasetWorkspace.noRows');
    get('ds-prev').disabled=offset===0; get('ds-next').disabled=offset+r.rows.length>=total;
    legend(groups);
    get('ds-freeze').hidden=!savedId || envelope.mode!=='live' || revision!=null;
    get('ds-versions').textContent=(envelope.sourceVersions || []).map(s=>s.sheet+' · '+s.source+t('datasetWorkspace.versionSuffix', { revision: s.revision })).join(' / ');
    const link=get('ds-permalink'), mart=get('ds-mart');
    link.hidden=mart.hidden=!savedId || revision==null;
    get('ds-export-help').textContent = mart.hidden
      ? t('datasetWorkspace.metabaseSaveHint')
      : t('datasetWorkspace.metabaseLocalHint');
    if(!link.hidden) {
      const url=new URL(location.href); const params=url.protocol==='file:' ? new URLSearchParams() : url.searchParams;
      params.set('dataset',savedId);params.set('revision',revision);params.set('asOf',envelope.createdAt);if(url.protocol==='file:')url.hash=params;
      link.href=url.href;
      const endpoint=martUrl(savedId,revision);mart.href=endpoint || '#';mart.onclick=endpoint?null:event=>{
        event.preventDefault();void downloadMart(savedId,revision).catch(err=>status(err.message));
      };
    }
    void refreshPublication();
  }
  function compatible() { return revision==null || envelope?.modelCompatibility?.status==='verified'; }
  async function applyPaint(current,focus) {
    if(!compatible()) { clearPaint(); return; }
    const groups=colors(envelope.result.groups);
    await paint(groups,selectedGroup,current,focus);
  }
  async function pageData(highlight=false) {
    const ticket=++generation;
    const current=()=>ticket===generation;
    const runningRecipe=recipe;
    if(!runningRecipe) return;
    status(t('datasetWorkspace.computing'));
    try {
      const paging={offset,limit:size,...(selectedGroup!==undefined && {groupKey:selectedGroup})};
      const params=new URLSearchParams(paging);
      if(revision!=null) params.set('revision',revision);
      const data=savedId && !formDirty ? await read('/api/datasets/'+savedId+'?'+params) :
        await write('/api/datasets/preview','POST',{recipe:runningRecipe,...paging});
      if(!current()) return;
      envelope=data; recipe=data.recipe || runningRecipe; revision=data.revision ?? null;
      draw(); status('');
      if(highlight) await applyPaint(current,false);
    } catch(err) { if(current()) status(err.message); }
  }
  async function refreshLibrary() {
    const [a,b]=await Promise.all([read('/api/datasets/sources'),read('/api/datasets')]);
    sources=a.sources; list=b.datasets;
    get('dataset-config').hidden = !sources.length;
    get('dataset-library').closest('.dataset-library').hidden = !list.length;
    options(get('dataset-library'),[['',t('datasetWorkspace.newMart')],...list.map(d=>[d.id,d.name+' · '+(d.mode==='live'?t('datasetWorkspace.liveMart'):t('datasetWorkspace.snapshotMode'))])],savedId || '');
    fillSources();
  }
  function versionChoices(data) {
    const versions=data.versions || [];
    const pairs=versions.map(v=>[v.revision,t('datasetWorkspace.versionOption', { revision: v.revision })+' · '+new Date(v.createdAt).toLocaleString(locale())]);
    if(data.mode==='live') pairs.unshift(['',t('datasetWorkspace.currentData')]);
    options(get('dataset-version'),pairs,data.revision ?? '');
    get('dataset-version-field').hidden=!pairs.length;
  }
  function loadRecord(data) {
    envelope=data; recipe=data.recipe; savedId=data.id; revision=data.revision ?? null; formDirty=false;
    editingLive=data.mode==='live' && revision==null ? {id:data.id,name:data.name} : undefined;
    // A snapshot can refer to older physical sheets outside the current-source list.
    for(const item of data.sourceVersions || []) if(!source(item.id ?? item.tableId)) sources.push({...item,id:item.id ?? item.tableId});
    const activeIds=Object.fromEntries((data.sourceVersions || []).map(s=>[s.role,s.tableId]));
    setRecipe({...recipe,leftTableId:activeIds.L ?? recipe.leftTableId,rightTableId:activeIds.R ?? recipe.rightTableId});
    get('ds-name').value=data.name; get('ds-save-mode').value=data.mode;
    get('dataset-config').open=false; versionChoices(data); draw(); status('');
  }
  async function openRecord(id, version, link) {
    const ticket=++generation;
    clearPaint(); selectedGroup=link?.get('groupKey') ?? undefined; linkedRow=link?.get('row') ?? undefined;offset=0;
    if(!id) {
      savedId=editingLive=undefined; revision=null; envelope=recipe=undefined; formDirty=false;
      get('dataset-config').open=true;get('dataset-version-field').hidden=get('dataset-result').hidden=true;
      get('ds-name').value='';get('ds-save-mode').value='live';status('');return;
    }
    status(t('datasetWorkspace.openingMart'));
    try {
      const params=new URLSearchParams({limit:size});
      if(version!=null) params.set('revision',version);
      if(link?.has('asOf')) params.set('asOf',link.get('asOf'));
      if(selectedGroup!==undefined) params.set('groupKey',selectedGroup);
      if(linkedRow) params.set('row',linkedRow);
      const data=await read('/api/datasets/'+encodeURIComponent(id)+'?'+params);
      if(ticket!==generation) return;
      offset=data.offset || 0;
      loadRecord(data);
      if(linkedRow) {
        const row=get('ds-table').querySelector('tr[aria-current=true]');
        if (!row) throw new Error(t('datasetWorkspace.linkedRowMissing'));
        row.scrollIntoView({block:'nearest'});
      }
    } catch(err) { if(ticket===generation) status(err.message); }
  }
  async function show(id, version, link) {
    if(!dialog.open) { lastTrigger=document.activeElement;dialog.showModal(); }
    status(t('datasetWorkspace.loadingTables'));
    try {
      await refreshLibrary();
      if(id) {get('dataset-library').value=id; await openRecord(id,version,link);}
      else if(savedId) await openRecord(savedId,revision);
      else status(sources.length?'':t('datasetWorkspace.importHint'));
    } catch(err) { status(err.message); }
  }
  async function showSource(tableId, group, { query = '', filters = [], sort, geometry } = {}) {
    reset();
    lastTrigger = document.activeElement;
    dialog.showModal();
    status(t('datasetWorkspace.loadingTable'));
    get('dataset-form').inert = true;
    try {
      await refreshLibrary();
      if (!source(tableId)) throw new Error(t('datasetWorkspace.sheetUnavailable'));
      get('dataset-library').value = '';
      const hasSelection = query.trim() || filters.length || sort || geometry;
      const preset = { leftTableId: tableId, metric: { op: 'count' }, fields: [], filters: [],
        groupBy: group ? 'L:' + group : null, ...(hasSelection && { sheetSelection: { query, filters, sort, geometry } }) };
      setRecipe(preset);
      status('');
      get('dataset-form').inert = false;
      if (group) get('dataset-form').requestSubmit();
      else get('ds-left').focus();
    } catch (error) { status(error.message); }
  }
  function close() {
    ++generation; clearPaint(); dialog.close(); onClose?.(); lastTrigger?.focus?.({preventScroll:true});
  }
  function leaveFor(trigger, open, scene=false) {
    const top=get('dataset-dialog').querySelector('.dataset-content').scrollTop;
    const table=get('ds-table-scroll'), pos=[table.scrollLeft,table.scrollTop];
    dialog.close();
    const restore=()=>{
      get('dataset-scene-legend').hidden=true;
      if(!dialog.open) dialog.showModal();
      dialog.querySelector('.dataset-content').scrollTop=top;
      table.scrollTo(...pos);trigger?.focus({preventScroll:true});
    };
    void openScene(async()=>{
      const ticket=++generation;
      if(scene) {
        await applyPaint(()=>generation===ticket,true);
        if(generation===ticket) get('dataset-scene-legend').hidden=false;
      } else await open();
    },restore,trigger,scene).catch(err=>{restore();status(err.message);});
  }
  get('dataset-close').addEventListener('click',close);
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  get('ds-date').value=localDate();
  options(get('ds-op'),Object.entries(operations).filter(([k])=>['eq','ne','gt','gte','lt','lte'].includes(k)),'gt');
  get('ds-left').onchange=()=>{fieldTypes.clear();applySheetSelection();fillSources();};
  get('ds-clear-sheet-selection').onclick=()=>{applySheetSelection();dirty();};
  get('ds-right').onchange=()=>{fieldTypes.clear();refreshColumns();};
  get('ds-calc').onchange=get('ds-metric').onchange=visibility;
  get('ds-measure').onchange = visibility;
  get('ds-add-filter').onclick=()=>{addFilter();dirty();};
  get('dataset-form').addEventListener('input',dirty);
  get('dataset-form').onsubmit=async event=>{
    event.preventDefault();
    try {
      recipe=collectRecipe(); savedId=undefined;revision=null;selectedGroup=undefined;offset=0;formDirty=false;
      clearPaint();get('dataset-library').value='';get('dataset-version-field').hidden=true;
      await pageData();if(!get('dataset-result').hidden)get('dataset-config').open=false;
    } catch(err) {status(err.message);}
  };
  get('ds-all').onclick=()=>selectGroup(undefined);
  get('ds-prev').onclick=()=>{offset=Math.max(0,offset-size);void pageData();};
  get('ds-next').onclick=()=>{offset+=size;void pageData();};
  get('ds-color').onchange=async()=>{
    if(!envelope)return;
    const ticket=++generation; recipe={...recipe,visualization:{color:get('ds-color').value}};
    draw();try{await applyPaint(()=>generation===ticket,false);}catch(err){if(generation===ticket)status(err.message);}
  };
  get('ds-scene').onclick=event=>leaveFor(event.currentTarget,null,true);
  get('dataset-library').onchange=event=>void openRecord(event.target.value);
  get('dataset-version').onchange=event=>void openRecord(savedId,event.target.value || undefined);
  async function store(freeze) {
    const name=get('ds-name').value.trim();
    if(!freeze && !name) {status(t('datasetWorkspace.enterMartName'));get('ds-name').focus();return;}
    const button=get(freeze?'ds-freeze':'ds-save');button.disabled=true;
    try {
      const data=freeze ? await write('/api/datasets/'+savedId+'/snapshots','POST',{}) :
        await write('/api/datasets','POST',{name,mode:get('ds-save-mode').value,
          ...(name===editingLive?.name && get('ds-save-mode').value==='live' && {id:editingLive.id}),
          recipe:{...recipe,visualization:{color:get('ds-color').value}}});
      selectedGroup=undefined;offset=0;await refreshLibrary();get('dataset-library').value=data.id;
      await openRecord(data.id,data.revision);status(t('datasetWorkspace.martSaved'));
    }catch(err){status(err.message);}finally{button.disabled=false;}
  }
  get('ds-save').onclick=()=>void store(false); get('ds-freeze').onclick=()=>void store(true);
  get('ds-publish').onclick=async()=>{
    if (!savedId || revision == null) return;
    const names=envelope.result.columns.filter(c=>!recipe.publishFields||recipe.publishFields.includes(c.ref)).map(c=>c.label);
    if (!window.confirm([
      t('datasetWorkspace.publishConfirm', { name: envelope.name, revision }),
      location.pathname,
      get('ds-total').textContent,
      get('ds-versions').textContent,
      get('ds-publication').textContent,
      t('datasetWorkspace.publishColumns', { columns: names.join(', ') }),
      t('datasetWorkspace.publishRecipients')
    ].join('\n'))) return;
    const ticket = publicationTicket;
    const control = get('ds-publish');
    control.disabled = true;
    try {
      const info = await write('/api/datasets/' + savedId + '/publication?revision=' + revision, 'POST', {});
      if (ticket === publicationTicket) publicationMessage(info);
    } catch (error) { if (ticket === publicationTicket) status(error.message); }
    finally { control.disabled = false; }
  };
  function reset() {
    publicationTicket++;
    applySheetSelection();
    get('dataset-form').inert = false;
    generation++; savedId=revision=envelope=recipe=selectedGroup=editingLive=savedJoin=undefined; offset=0; fieldTypes.clear();
    if(dialog.open) dialog.close();
    get('dataset-config').open=true; get('dataset-version-field').hidden=get('dataset-result').hidden=true;
    clearPaint();
  }
  return {show,showSource,reset,refreshCoverage(){if(envelope && !get('dataset-result').hidden)legend(colors(envelope.result.groups));}};
}
