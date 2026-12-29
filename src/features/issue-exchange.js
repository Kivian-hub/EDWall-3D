import { createView, readTopic, restoreView, writeTopic } from '../../core/ifc/issue-view.mjs';
import { t, setI18nText, onLanguageChange } from '../i18n.js';
import { downloadBlob } from './dom-helpers.js';

const messages = new Set(['topicFields','visualFields','invalid','camera','objects','revision','clipping','fields','size','version','model','changed']);
export function setupIssueExchange(ctx, tools) {
  const el = key => ctx.get('issue-'+key);
  const dialog = el('dialog');
  function translate() {
    setI18nText(el('open'),'issue.open');
    for (const label of dialog.querySelectorAll('[data-i18n]')) setI18nText(label,label.dataset.i18n);
    el('preview').alt=t('issue.preview');
  }
  translate();
  onLanguageChange(translate);
  el('choose').addEventListener('click',()=>el('file').click());
  let topic, previewUrl;
  const notice = key => setI18nText(el('notice'),'issue.'+key);
  const fail = error => notice(messages.has(error.message)?error.message:'invalid');
  function scene() {
    const info = ctx.modelReady && !ctx.report && ctx.viewer?.issueScene();
    if (!info) throw new Error('model');
    info.selected = ctx.selectedGeometryIds();
    return info;
  }

  function show(next) {
    topic = next;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const when = value => value.replace('T',' ').replace(/(?:\.\d+)?Z$/, ' UTC');
    el('preview').hidden = !topic;
    el('apply').hidden = !topic;
    el('title').value = topic?.title || '';
    el('assignee').value = topic?.assignee || '';
    el('comment').value = '';
    el('author').value = '';
    el('thread').replaceChildren();
    for (const row of topic?.comments || []) {
      const line = document.createElement('li');
      line.textContent = [row.author,when(row.date),row.body].join(' · ');
      el('thread').append(line);
    }
    if (topic) {
      previewUrl = URL.createObjectURL(new Blob([topic.image],{type:'image/png'}));
      el('preview').src = previewUrl;
      el('owner').textContent = [topic.author, when(topic.created)].join(' · ');
    } else {
      el('owner').textContent = '';
      el('preview').removeAttribute('src');
      previewUrl = null;
    }
    dialog.scrollTop=0;
    notice(topic?'loaded':'help');
  }

  function lock(value) {
    for (const control of dialog.querySelectorAll('button, input, textarea')) control.disabled=value;
  }
  el('open').hidden = Boolean(ctx.report);
  el('open').addEventListener('click',()=>{
    translate();
    tools.closeSceneTools();
    show(null);
    dialog.showModal();
    try { scene(); } catch (error) { fail(error); }
  });
  el('close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>show(null));
  dialog.addEventListener('cancel',event=>{ if (el('save').disabled) event.preventDefault(); });
  el('file').addEventListener('change', async event=>{
    const file = event.target.files[0];
    event.target.value='';
    if (!file) return;
    lock(true);
    try {
      if (file.size>16*1024*1024) throw new Error('size');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = scene();
      const parsed = await readTopic(bytes,info.revision);
      restoreView(parsed.view,info);
      const bitmap = await createImageBitmap(new Blob([parsed.image],{type:'image/png'}));
      bitmap.close();
      if (scene().revision!==parsed.revision) throw new Error('revision');
      show(parsed);
    } catch (error) {
      // A rejected second import must not leave the first one's Apply action enabled.
      if (topic) show(null);
      fail(error);
    }
    finally { lock(false); }
  });
  el('apply').addEventListener('click',()=>{
    try {
      const info=scene();
      if (info.revision!==topic.revision) throw new Error('revision');
      const state=restoreView(topic.view,info);
      tools.setMeasure(false);
      ctx.viewer.clearMeasurements();
      ctx.clearDatasetPaintState();
      ctx.resetSelection({overview:false});
      ctx.hiddenCodes.clear();
      ctx.clearedLayers.clear();
      ctx.showShell=true;
      ctx.hiddenGeometry=new Set(state.hidden);
      const codes = [...new Set(state.selected.map(id=>ctx.tagByGuid.get(id)?.code).filter(Boolean))];
      ctx.commitProjectSelection(codes,state.selected,false,{focus:false,source:'tree'});
      ctx.viewer.section(state.section);
      tools.syncSectionInputs(state.section);
      ctx.viewer.setProjection(state.projection);
      ctx.get('ortho-toggle')?.setAttribute('aria-pressed',String(state.projection==='ortho'));
      ctx.viewer.restoreCamera(state.camera);
      ctx.saveSessionContext();
      dialog.close();
    } catch (error) { fail(error); }
  });
  el('form').addEventListener('submit',async event=>{
    event.preventDefault();
    const title=el('title').value.trim(), author=el('author').value.trim();
    const assignee=el('assignee').value.trim(), body=el('comment').value.trim();
    if (!title || !author) return notice('required');
    lock(true);
    try {
      const info=scene();
      const date=new Date().toISOString();
      let previous=topic;
      if (previous && info.revision!==previous.revision) throw new Error('revision');
      if (!previous) {
        const view=createView(info);
        restoreView(view,info);
        const raw=await ctx.viewer.snapshotPng();
        const actual=scene();
        if (actual.revision!==info.revision || JSON.stringify(createView(actual))!==JSON.stringify(view))
          throw new Error('changed');
        previous={revision:info.revision,id:crypto.randomUUID(),viewId:crypto.randomUUID(),
          author,created:date,comments:[],image:Uint8Array.from(atob(raw.split(',')[1]),ch=>ch.charCodeAt(0)),view};
      }
      const comments=[...previous.comments];
      if (body) comments.push({id:crypto.randomUUID(),author,body,date});
      const next={...previous,title,assignee,comments};
      const archive=writeTopic(next);
      downloadBlob(new Blob([archive],{type:'application/zip'}),'Model review.bcfzip');
      show(next);
      notice('saved');
    } catch (error) { fail(error); }
    finally { lock(false); }
  });
}
