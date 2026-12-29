import {version} from '../../package.json';
import {bindDialogFocusReturn, currentLanguage, onLanguageChange, setI18nText, setLanguage, t} from '../i18n.js';
import {button, downloadBlob, element} from './dom-helpers.js';
import {apiFetch,isPortableMode} from '../transport.js';
import './model-support.css';

// Store a reason from this small vocabulary only. No exception, file or project is retained.
const reasons = new Map([
  ['NAVISWORKS_CONVERSION_REQUIRED', 'navisworks.conversionHint'],
  ['NWD_MODEL_TOO_LARGE', 'model.limitIntro'],
  ['MODEL_UPLOAD_LIMIT', 'support.modelSize'],
  ['ATT_UPLOAD_LIMIT', 'support.attSize'],
  ['MODEL_STORAGE', 'support.modelStorage'],
  ['ATT_UNCONFIRMED', 'transport.checkSaved'],
  ['SAVE_UNCONFIRMED', 'support.checkModelSaved'],
  ['MODEL_SOURCE_CHANGED', 'support.modelChanged'],
  ['MODEL_DOWNLOAD_FAILED', 'support.modelTransfer'],
  ['format', 'support.modelFormat'],
  ['access', 'support.modelAccess'],
  ['attributes', 'support.attributes']
]);

export function createModelSupport(ctx) {
  const wrap = ctx.get('scene-progress-wrap');
  const dialog = bindDialogFocusReturn(element('dialog',undefined,'set-dialog model-support'));
  dialog.id = 'model-support';
  dialog.setAttribute('aria-labelledby','model-support-title');
  const title = setI18nText(element('h2'), 'support.preview');
  title.id = 'model-support-title';
  const details = element('pre');
  details.setAttribute('translate','no');
  const hint = setI18nText(element('p'), 'support.privacy');
  const controls = element('div');
  const language = button('','secondary-action',()=>setLanguage(currentLanguage()==='en'?'ru':'en'));
  const cancel = setI18nText(button('','secondary-action',()=>dialog.close()),'support.cancel');
  const save = setI18nText(button('','detail-action',async()=>{
    if (!note || !dialog.open || details.textContent !== text()) return;
    if (note.server) {
      const current=note, shown=text(), attempt=generation;
      save.disabled=true;
      let valid=false;
      try {
        const response=await apiFetch('/api/collab/support');
        valid=response.ok && (await response.json()).history.some(
          row=>row.id===current.id && row.time===current.time && row.action==='model');
      } catch { /* Keep the file local if access cannot be checked. */ }
      if (generation!==attempt || current!==note || !dialog.open) return;
      save.disabled=false;
      if (!valid) {
        clear();
        ctx.setSceneProgress(t('support.modelAccess'),0);
        return;
      }
      if (shown!==text() || shown!==details.textContent) return;
    }
    const label = currentLanguage()==='ru'?'Для поддержки':'Support';
    downloadBlob(new Blob([text()],{type:'text/plain;charset=utf-8'}),label+' - 3D-'+note.id+'.txt');
    dialog.close();
  }),'support.save');
  save.id = 'save-model-support';
  controls.append(language,cancel,save);
  dialog.append(title,hint,details,controls);
  document.body.append(dialog);
  let note, generation=0;
  const text = () => [
    'EDWall 3D '+(isPortableMode()?'Portable':'Server')+' '+version,
    t('support.number')+' · '+note.id,
    t('support.time')+' · '+note.time,
    t('support.action')+' · '+t('support.open'),
    t('support.reason')+' · '+t(note.key)
  ].join('\n');
  const render = () => {
    if (!note) return;
    ctx.get('scene-message').textContent = t(note.key);
    language.textContent = currentLanguage()==='en'?'Русский':'English';
    details.textContent = text();
  };
  const view = setI18nText(button('','secondary-action',()=>{
    if (!note) return;
    render();
    generation++;
    save.disabled=false;
    dialog.showModal();
    cancel.focus();
  }),'support.preview');
  view.id = 'show-model-support';
  const dismiss = setI18nText(button('','secondary-action',()=>{
    clear();
    ctx.setSceneProgress('',0);
    if (!ctx.modelReady) ctx.showFileStart(true);
    ctx.get('catalog-toggle-model')?.focus();
  }),'support.dismiss');
  dismiss.id = 'dismiss-model-support';
  const actions = element('div',undefined,'model-support-actions');
  actions.append(view,dismiss);
  actions.hidden = true;
  wrap.append(actions);
  onLanguageChange(render);
  function clear() {
    if (!note) return;
    note = null;
    dialog.close();
    details.textContent = '';
    actions.hidden = true;
  }
  function failed(code,details,reference) {
    const key = reasons.get(code) || 'support.geometry';
    ctx.setSceneProgress(t(key),0);
    if (ctx.report) return;
    const id = Array.from(crypto.getRandomValues(new Uint32Array(3)),
      x=>String(x%1000000).padStart(6,'0')).join('-');
    const server=!isPortableMode() && code==='access' && reference?.action==='model' &&
      typeof reference.id==='string' && /^\d{6}-\d{6}-\d{6}$/.test(reference.id) &&
      typeof reference.time==='string' && /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(reference.time) &&
      Number.isFinite(Date.parse(reference.time)) && new Date(reference.time).toISOString()===reference.time;
    note = server ? {id:reference.id,time:reference.time,key,server:true} : {id,time:new Date().toISOString(),key};
    actions.hidden = false;
    render();
    const {triangles,records,limit} = details || {};
    const measured = code==='NWD_MODEL_TOO_LARGE' && [triangles,records,limit].every(Number.isFinite);
    ctx.toaster?.show(measured ? t('nwd.modelTooLarge',{
      triangles,limit,records:new Intl.NumberFormat(currentLanguage()==='ru'?'ru-RU':'en-US').format(records)
    }) : t(key));
  }
  return {failed,clear};
}
