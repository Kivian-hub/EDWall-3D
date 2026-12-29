// A separate temporary renderer keeps the open project, its filters and its camera unchanged.
import { createViewer } from '../viewer.js';
import { t } from '../i18n.js';

export function setupRevisionPreview(dialog) {
  const root = document.createElement('section');
  const title = document.createElement('h3');
  const stage = document.createElement('div');
  const note = document.createElement('p');
  const close = document.createElement('button');
  root.className = 'revision-preview';
  note.setAttribute('role','status');
  close.type = 'button';
  close.className = 'secondary-action';
  root.hidden = true;
  root.append(title,stage,note,close);
  dialog.querySelector('#audit-results').before(root);
  let active,trigger;
  function clear() {
    active?.dispose();
    active = null;
    stage.replaceChildren();
    root.hidden = true;
  }
  close.onclick = () => {
    clear();
    trigger?.focus();
  };
  dialog.addEventListener('close',clear);
  function button(file, code, ids) {
    const open = document.createElement('button');
    open.textContent = t('audit.earlier');
    open.type='button';
    open.className='secondary-action';
    open.onclick = async () => {
      clear();
      trigger=open;
      root.hidden=false;
      close.textContent=t('common.close');
      title.textContent=t('audit.earlier')+' · '+code+' · '+file.name;
      note.textContent=t('audit.reading');
      close.focus();
      root.scrollIntoView({block:'nearest'});
      let viewer;
      try {
        viewer=createViewer(stage,()=>{},{persistentCache:false});
        active=viewer;
        await viewer.load('previous.ifc',new Map(),{format:'ifc',fetchModel:async()=>new Response(file)});
        if (active!==viewer) return;
        if (!ids.length || !ids.every(id=>viewer.hasGeometry(id))) throw new Error();
        viewer.present(ids,{isolate:true,showShell:true});
        viewer.fit(ids,{resetDirection:true});
        if (!ids.every(id=>viewer.isGeometryVisible(id))) throw new Error();
        note.textContent=t('audit.priorOnly',{count:ids.length});
      } catch {
        if (active!==viewer && viewer) return;
        viewer?.dispose();
        stage.replaceChildren();
        active=null;
        note.textContent=t('audit.priorFailed');
      }
    };
    return open;
  }
  return {button,clear};
}
