import { button, element, rows, percent, downloadBlob } from './dom-helpers.js';
import { t } from '../i18n.js';
import { tagFields, nwdFields } from '../soma-card.js';
import { isPortalPath } from '../../server/local-policy.mjs';
import { valueOriginsPanel } from '../value-origins.js';
import { apiFetch, isPortableMode } from '../transport.js';
import { formatBytes, openTagQrDialog } from '../portal-ui.js';

// The card is rebuilt on language changes. Labels from the model or
// workbook can contain words that also occur in the interface dictionary.
function sourceRows(values) {
  const list = rows(values);
  list.translate = false;
  return list;
}

export function createTagCardController(ctx) {
  let updatePairSection;
  function renderCard({ activate = false } = {}) {
    updatePairSection = null;
    ctx.card.replaceChildren();
    if (activate) ctx.get('detail-content').scrollTop = 0;
    ctx.syncDetailVisibility();
    const hasSelection = Boolean(ctx.activeNwd || ctx.activeTag || ctx.activeGroup || ctx.checkedSelection?.size || ctx.checkedNwd.size);
    if (ctx.selectionStatus) ctx.selectionStatus.classList.toggle('is-clickable', ctx.compactMode && hasSelection);
    if (!ctx.activeTag) {
      const pair=ctx.bulkSearchGeometry;
      if(pair?.revision===ctx.selectionRevision && pair.source==='pair'){
        const panel=element('div','','pair-inspection');
        const actions=[];
        const names=pair.ids.map(id=>ctx.viewer.getElementMeta(id)?.tag || id);
        panel.append(element('h3',t('exchange.pairLegend',{first:names[0],second:names[1]})));
        for(const [i,id] of [...pair.ids,null].entries()){
          const action=button(id?names[i]:t('exchange.bothSides'),'secondary-action',()=>{
            if(ctx.bulkSearchGeometry!==pair || pair.revision!==ctx.selectionRevision)return;
            pair.side=id;
            ctx.isolated=true;
            ctx.showModel({focus:true});
            for(const btn of actions)btn.setAttribute('aria-pressed',String(btn===action));
          });
          action.dataset.side=String(i);
          action.setAttribute('aria-pressed',String((pair.side??null)===id));
          actions.push(action);
          panel.append(action);
          if(id)panel.append(element('code',id));
        }
        const status=element('div','','pair-status');
        status.setAttribute('role','status');
        const warning = element('div', '', 'pair-section-warning');
        const reason = element('p');
        reason.setAttribute('role', 'status');
        const reset = button(t('main.resetSections'), 'secondary-action', () => {
          if (ctx.bulkSearchGeometry !== pair || pair.revision !== ctx.selectionRevision) return;
          ctx.resetSections();
          ctx.showModel({ focus: true });
          compare.focus();
        });
        warning.append(reason, reset);
        panel.prepend(warning);
        const compare=button(t('exchange.splitPair'),'secondary-action',()=>{
          if(ctx.bulkSearchGeometry!==pair || pair.revision!==ctx.selectionRevision)return;
          if (updatePairSection()) return;
          const previous=pair.side, isolated=ctx.isolated;
          const dialog=element('dialog','','pair-frames');
          const title=t('exchange.splitPair');
          dialog.setAttribute('aria-label',title);
          const head=element('header');
          head.append(element('h3',title),button(t('common.close'),'secondary-action',()=>dialog.close()));
          const grid=element('div','','pair-grid');
          dialog.append(head,element('p',t('exchange.fixedView')),grid);
          status.textContent='';
          // Use the current camera for both frames. Never reveal a hidden layer,
          // change the user's clipping planes or capture unrelated objects.
          try{
            for(const [i,id] of pair.ids.entries()){
              pair.side=id;
              ctx.isolated=true;
              ctx.showModel();
              if(!ctx.viewer.isGeometryVisible(id) ||
                ctx.viewer.getLoadedGuids().some(k=>k!==id && ctx.viewer.isGeometryVisible(k))){
                status.textContent=t('exchange.pairUnavailable');
                return;
              }
              const frame=ctx.viewer.printFrame();
              if(!frame){status.textContent=t('exchange.pairUnavailable');return}
              const fig=element('figure'),label=element('figcaption',names[i]);
              label.append(element('code',id));
              frame.setAttribute('role','img');
              frame.setAttribute('aria-label',names[i]+' '+id);
              fig.append(label,frame);
              grid.append(fig);
            }
          }finally{
            pair.side=previous;
            ctx.isolated=isolated;
            ctx.showModel();
          }
          document.body.append(dialog);
          dialog.addEventListener('close',()=>{dialog.remove();compare.focus()},{once:true});
          dialog.showModal();
        });
        compare.dataset.compareFrames='true';
        updatePairSection = () => {
          if (ctx.bulkSearchGeometry !== pair || pair.revision !== ctx.selectionRevision) return false;
          const outside = names.filter((_, i) => ctx.viewer.isOutsideSection(pair.ids[i]));
          const blocked = outside.length > 0;
          warning.hidden = !blocked;
          compare.disabled = blocked;
          const message = blocked ? t('exchange.outsideSection', { names: outside.join(', ') }) : '';
          if (reason.textContent !== message) reason.textContent = message;
          return blocked;
        };
        updatePairSection();
        panel.append(compare,status);
        ctx.card.append(panel);
        return;
      }
      if(ctx.soma.active && ctx.bulkSearchGeometry?.revision===ctx.selectionRevision && ctx.bulkSearchGeometry.source==='frame' &&
         ctx.bulkSearchGeometry.ids.length===1 && !ctx.activeNwd && !ctx.checkedSelection?.size){
        const guid=ctx.bulkSearchGeometry.ids[0];
        const meta=ctx.viewer?.getElementMeta(guid);
        ctx.card.append(element('h3',meta?.name||guid));
        ctx.standardCard({element:'geometry:'+guid,category:meta?.ifcClass},async()=>tagFields({},[{id:guid,meta}],[]));
        return;
      }
      if (ctx.activeNwd) {
        ctx.renderNwdCard(ctx.activeNwd);
        return;
      }
      if (ctx.selectionPanel.hidden) ctx.card.append(element('p', t('main.selectObjectHint'), 'empty-card'));
      return;
    }
    const tag = ctx.activeTag;
    const registryGeometry = ctx.registryNwdGuids(tag.code);
    const picked=ctx.bulkSearchGeometry;
    const physical=picked?.revision===ctx.selectionRevision && picked.source==='pick' && picked.ids.length===1 &&
      tag.geometryIds.includes(picked.ids[0]) ? picked.ids[0] : null;
    const geometry = ctx.activeNwd?.guids ?? (physical?[physical]:[...tag.geometryIds, ...registryGeometry]);
    const firstMeta = geometry[0] ? ctx.viewer?.getElementMeta?.(geometry[0]) : null;
    const modelFormat = ctx.activeNwd || firstMeta?.nwdOccurrence != null ? 'NWD' : 'IFC';
    const crumbs = ctx.activeNwd?.path.map(({ name }) => name) ?? [
      tag.storey || firstMeta?.storey,
      firstMeta?.system || tag.discipline,
      tag.module,
      tag.code
    ].filter(Boolean);
    let pathInfo;
    if (crumbs.length > 1) {
      const bc = element('nav', undefined, 'card-breadcrumbs');
      bc.setAttribute('aria-label', t('main.objectPath'));
      bc.textContent = crumbs.join(' › ');
      pathInfo = bc;
    }
    const sourceRow = ctx.excelSourceContext?.code === tag.code ? ctx.excelSourceContext : null;
    const sourceName = sourceRow?.fields.find(([field]) => /^\u043d\u0430\u0438\u043c\u0435\u043d\u043e\u0432\u0430\u043d\u0438\u0435$/i.test(field.trim()));
    const rawLabel = tag.displayName || tag.ifcName || '';
    const cleanedIfcLabel = !tag.displayName && rawLabel
      ? rawLabel.replace(/\s+unknown$/i, '').trim()
      : rawLabel;
    const label = cleanedIfcLabel && cleanedIfcLabel !== tag.code ? cleanedIfcLabel : '';
    const show = button(t('main.showOnModel'), 'detail-action', () => {
      if (ctx.isolated && (ctx.checkedSelection || ctx.checkedNwd.size) && !ctx.checkedSelection?.has(tag.code)) {
        ctx.isolated = false;
        ctx.showModel();
      }
      ctx.viewer.fit(geometry);
    });
    show.disabled = !ctx.modelReady || !geometry.length;
    ctx.card.append(element('h3', tag.code));
    ctx.soma.mark(ctx.card.lastElementChild,tag.code);
    if (firstMeta?.psets?.['EDWall.Project']) {
      const p=firstMeta.psets;
      if(tag.geometryIds.length>1 && !ctx.activeNwd){
        const label=element('label',t('quality.group',{tags:1,objects:tag.geometryIds.length}));
        const picker=element('select');
        picker.id='physical-object';
        picker.style.maxWidth='100%';
        picker.add(new Option(t('exchange.allSelected'),''));
        for(const guid of tag.geometryIds){
          const id=ctx.viewer.getElementMeta(guid)?.psets?.['EDWall.RecordId'];
          picker.add(new Option((id?id+' · ':'')+guid,guid));
        }
        picker.value=physical||'';
        picker.onchange=async()=>{
          const guid=picker.value;
          await ctx.chooseTag(tag.code,true,true,undefined,undefined,guid);
          ctx.card.querySelector('#physical-object')?.focus();
        };
        label.append(picker);
        ctx.card.append(label);
      }
      const facts=[[t('exchange.destination'),p['EDWall.Project']],[t('main.moduleLabel'),p['EDWall.Module']],
        [t('somaCard.discipline'),p['EDWall.Discipline']],['GlobalId',geometry[0]],['RecordId',p['EDWall.RecordId']],
        [t('exchange.equipment'),p['EDWall.Equipment']]];
      if(firstMeta.placement?.length===3) facts.push([t('exchange.origin'),firstMeta.placement.map((n,i)=>'XYZ'[i]+' '+Number(n.toFixed(6))).join(' · ')]);
      if(geometry.length===1)ctx.card.append(rows(facts));
      if(!ctx.report && geometry.length===1){
        const second=element('input');
        second.id='compare-guid';
        second.placeholder=t('exchange.second');
        second.setAttribute('aria-label',second.placeholder);
        second.addEventListener('input',()=>second.setCustomValidity(''));
        const pair=button(t('exchange.pair'),'secondary-action',()=>{
          if(!ctx.inspectPair(geometry[0],second.value)){
            second.setCustomValidity(t('exchange.unknown'));
            second.reportValidity();
          }
        });
        second.addEventListener('keydown',event=>{
          if(event.key==='Enter'){event.preventDefault();pair.click();}
        });
        ctx.card.append(second,pair);
      }
    }
    if (label && label !== sourceName?.[1]) ctx.card.append(element('p', label, 'ifc-name'));
    const relation = ctx.searchGeometryKind(tag);
    if (!geometry.length && !ctx.activeNwd && !ctx.report) {
      const note = { data: t('main.no3d'), pending: t('main.checkingLink'), unavailable: t('main.linkNotChecked'), linked: t('main.partModelNotLoaded') };
      ctx.card.append(element('p', note[relation], 'card-relation'));
      if (relation === 'linked') {
        ctx.card.append(button(t('main.loadAndShow'), 'detail-action', () => void ctx.chooseTag(tag.code, true, true)));
      } else if (relation !== 'pending') {
        ctx.card.append(button(t('main.checkLink'), 'secondary-action', () => ctx.openCatalogSection('links')));
      }
    }
    if (!sourceRow && !ctx.soma.active) ctx.card.append(rows([
      [t('main.statusLabel'), tag.excelSource ? undefined : tag.status], [t('main.classLabel'), tag.category, true], [t('main.moduleLabel'), tag.module, true]
    ]));
    if (sourceRow) {
      const context = sourceRow;
      const box = element('section', undefined, 'tag-links-box');
      box.append(element('h4', t('main.sheetRowTitle', { sheet: context.sheet, row: context.row })));
      if (sourceName) {
        const title = element('strong', sourceName[1], 'source-name');
        title.translate = false;
        box.append(title);
      }
      if(!ctx.soma.active)box.append(sourceRows(context.fields.filter(entry => entry !== sourceName)));
      box.title = context.source || context.sheet;
      const steps = element('div', undefined, 'card-tool-row');
      if (context.previous) steps.append(button(t('main.previousRow'), 'secondary-action', context.previous));
      if (context.next) steps.append(button(t('main.nextRow'), 'secondary-action', context.next));
      if (steps.children.length) box.append(steps);
      ctx.card.append(box);
    }
    if (!show.disabled || ctx.report) {
      if (!ctx.report) {
        show.textContent = t('main.zoomIn');
        show.className = 'secondary-action';
      }
      ctx.card.append(show);
    }
    const cachedDocumentCount = ctx.documentCountCache.get(tag.code);
    const documentsButton = button(cachedDocumentCount > 0 ? t('main.documentsCount', { count: cachedDocumentCount }) : t('main.documents'), 'secondary-action', () => void ctx.documentWorkspace.show(tag.code));
    if (cachedDocumentCount === undefined) {
      void ctx.documentWorkspace.mentionedCount(tag.code).then(count => {
        ctx.documentCountCache.set(tag.code, count);
        if (documentsButton.isConnected) {
          if (count > 0) documentsButton.textContent = t('main.documentsCount', { count });
        } else if (ctx.activeTag?.code === tag.code) renderCard();
      }).catch(() => {});
    }
    const anchorsBox = element('section', undefined, 'card-document-anchors');
    anchorsBox.hidden = true;
    const renderAnchorList = (anchors) => {
      if (!anchors?.length) { anchorsBox.hidden = true; return; }
      anchorsBox.replaceChildren(element('h4', t('viewer.linkedDocuments')));
      for (const anchor of anchors.slice(0, 6)) {
        const labelText = anchor.page != null
          ? t('documents.openAnchor', { file: anchor.name, page: anchor.page })
          : anchor.location
            ? t('documents.openLocation', { file: anchor.name, location: anchor.location })
            : anchor.name;
        const btn = button(undefined, 'secondary-action card-document-anchor-btn', () => void ctx.documentWorkspace.openAnchor(tag.code, anchor));
        btn.append(element('span', labelText));
        anchorsBox.append(btn);
      }
      anchorsBox.hidden = false;
    };
    const cachedAnchors = ctx.documentAnchorsCache.get(tag.code);
    if (cachedAnchors) {
      renderAnchorList(cachedAnchors);
    } else if (!ctx.report) {
      void ctx.documentWorkspace.anchorsForTag(tag.code).then(anchors => {
        ctx.documentAnchorsCache.set(tag.code, anchors);
        if (anchorsBox.isConnected && ctx.activeTag?.code === tag.code) renderAnchorList(anchors);
      }).catch(() => {});
    }
    ctx.card.append(anchorsBox);
    const cardTools = element('div', undefined, 'card-tool-row');
    cardTools.append(
      button(t('main.colorTag'), 'secondary-action paint-tag-button', () =>
        ctx.modelColors.open({ codes: [tag.code] }, t('main.tagLabel', { code: tag.code }))),
      button(t('main.edit'), 'secondary-action', () => ctx.openTagEdit(tag)),
      documentsButton,
      ...(!ctx.report ? [button(t('documents.register'), 'secondary-action card-register', () =>
        void ctx.documentWorkspace.openRegister(tag.code))] : []),
      button(t('main.qrLabel'), 'secondary-action', () => openTagQrDialog(tag.code, label))
    );
    if (!tag.geometryIds.length && !registryGeometry.length && !ctx.activeNwd && ctx.modelReady && !ctx.indexingNwdLinks) {
      const linkBtn = button(ctx.linkingTagCode === tag.code ? t('main.cancelLinking') : t('main.linkTo3d'), 'secondary-action', () => {
        ctx.linkingTagCode = ctx.linkingTagCode === tag.code ? null : tag.code;
        ctx.selectionStatus.textContent = ctx.linkingTagCode
          ? t('main.clickObjectToLink', { code: tag.code })
          : t('main.linkingCanceled');
        renderCard();
      });
      ctx.card.append(linkBtn);
    }
    const actions = element('details', undefined, 'card-options');
    actions.append(element('summary', t('main.tagActions')), cardTools);
    ctx.card.append(actions);
    const hasExcelStatus = Boolean(tag.excelSource && tag.excelAttributes?.some(({ value }) => String(value ?? '').trim() === tag.status));
    const storeyDisplay = tag.storey === 'Plant level' ? t('main.plantLevel') : tag.storey;
    const mainRows = [
      [t('main.classLabel'), sourceRow && tag.category || '', true], [t('main.formatClass', { format: modelFormat }), tag.ifcClass], [t('main.discipline'), tag.discipline, true],
      [t('main.moduleLabel'), sourceRow && tag.module || '', true], ['PBS', tag.pbs, true], [t('main.level'), storeyDisplay, true],
      [t('main.statusLabel'), hasExcelStatus || (!sourceRow && !tag.excelSource) ? '' : tag.status],
      [t('main.nameInFormat', { format: modelFormat }), tag.displayName ? tag.ifcName : '']
    ];
    if (!tag.geometryIds.length && !ctx.activeNwd) {
      const linkLabel = { pending: t('main.checkingModelLink'), unavailable: t('main.checkUnavailable'),
        linked: t('main.byNwdBranch'), data: t('main.noLink') };
      mainRows.push([t('main.link3d'), linkLabel[ctx.searchGeometryKind(tag)], true]);
    }
    const properties = element('details', undefined, 'card-options');
    properties.append(element('summary', t('main.modelProperties')));
    if (pathInfo) properties.append(pathInfo);
    properties.append(rows(mainRows));
    if(ctx.soma.active){
      if(pathInfo)ctx.card.append(pathInfo);
      const nwd=ctx.activeNwd;
      ctx.standardCard(tag,async()=>[
        ...tagFields(tag,[...new Set(geometry)].map(id=>({id,meta:ctx.viewer?.getElementMeta?.(id)})),mainRows),
        ...(nwd?await nwdFields(nwd,ctx.viewer):[])
      ]);
    }else ctx.card.append(properties);
    if (tag.geometryIds.length) {
      const tech = element('details', undefined, 'tech-meta');
      tech.append(element('summary', t('main.technicalData', { format: modelFormat })), rows([
        ['GlobalId', physical||tag.geometryIds.join(', ')]
      ]));
      properties.append(tech);
    }

    if (tag.links?.length) {
      const linksBox = element('section', undefined, 'tag-links-box');
      linksBox.append(element('h4', t('main.documentsAndLinks')));
      const ul = element('ul', undefined, 'tag-links-list');
      for (const item of tag.links) {
        const li = element('li');
        if (isPortableMode() || !isPortalPath(item.url)) {
          li.textContent = item.label + t('main.linkDisabledSuffix');
          ul.append(li);
          continue;
        }
        const a = element('a', item.label);
        a.href = item.url;
        a.target = '_blank';
        a.rel = 'noopener';
        li.append(a);
        ul.append(li);
      }
      linksBox.append(ul);
      ctx.card.append(linksBox);
    }

    // Local attachments (PDF / photos)
    const attSection = element('details', undefined, 'card-options');
    attSection.append(element('summary', t('main.filesAndPhotos')));
    const attHead = element('div', undefined, 'attachments-head');
    attHead.append(element('span', t('main.attachments')));
    const attInput = document.createElement('input');
    attInput.type = 'file';
    attInput.accept = '.pdf,.png,.jpg,.jpeg,.webp,.svg,.txt,.csv,.xlsx,.docx';
    attInput.hidden = true;
    const attAddBtn = button(t('main.plusFile'), 'secondary-action', () => attInput.click());
    attInput.addEventListener('change', async () => {
      const file = attInput.files?.[0];
      attInput.value = '';
      if (!file) return;
      attAddBtn.disabled = true;
      try {
        const res = await apiFetch('/api/attachments?entityType=tag&entityId=' + encodeURIComponent(tag.code), {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name)
          },
          body: file
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error || t('main.fileUploadFailed'));
        let message = t('main.fileAttached', { name: file.name });
        if (/[.]pdf$/i.test(file.name)) {
          try {
            await ctx.documentWorkspace.indexAttachment(file,tag.code);
          } catch { message += ' ' + t('documents.scanFailed'); }
        }
        ctx.toaster.show(message);
        await ctx.chooseTag(tag.code, false, false);
      } catch (error) {
        ctx.toaster.show(error.message);
      } finally {
        attAddBtn.disabled = false;
      }
    });
    attHead.append(attAddBtn, attInput);
    attSection.append(attHead);
    const attList = element('div', undefined, 'attachments-box');
    const atts = tag.attachments || [];
    if (!atts.length) {
      attList.append(element('p', t('main.attachmentEmptyHint'), 'form-note'));
    } else {
      for (const att of atts) {
        const row = element('div', undefined, 'attachment-row');
        const fileUrl = '/api/attachments/' + att.id + '/file';
        if (att.mimeType?.startsWith('image/')) {
          const img = document.createElement('img');
          img.alt = att.originalName;
          img.className = 'attachment-thumb';
          if (isPortableMode()) {
            void apiFetch(fileUrl).then((r) => r.blob()).then((b) => { img.src = URL.createObjectURL(b); }).catch(() => {});
          } else {
            img.src = fileUrl;
          }
          row.append(img);
        }
        const a = element('a', `${att.originalName} (${formatBytes(att.sizeBytes)})`);
        a.href = isPortableMode() ? '#' : fileUrl;
        a.target = '_blank';
        a.rel = 'noopener';
        if (isPortableMode()) {
          a.addEventListener('click', async (ev) => {
            ev.preventDefault();
            try {
              const r = await apiFetch(fileUrl);
              const blob = await r.blob();
              downloadBlob(blob, att.originalName);
            } catch (err) { ctx.toaster.show(err.message); }
          });
        }
        const del = button('×', 'mini-del-btn', async () => {
          const ok = await ctx.confirmDialog({
            title: t('main.deleteAttachment'),
            message: t('main.deleteAttachmentConfirm', { name: att.originalName, code: tag.code }),
            confirmLabel: t('main.delete'),
            danger: true
          });
          if (!ok) return;
          try {
            await ctx.read('/api/attachments/' + att.id, { method: 'DELETE' });
            ctx.toaster.show(t('main.fileDeleted', { name: att.originalName }));
            await ctx.chooseTag(tag.code, false, false);
          } catch (err) {
            ctx.toaster.show(err.message);
          }
        });
        del.title = t('main.deleteAttachment');
        del.setAttribute('aria-label', t('main.deleteAttachmentAria', { name: att.originalName }));
        row.append(a, del);
        attList.append(row);
      }
    }
    attSection.append(attList);
    ctx.card.append(attSection);

    // Live IFC PropertySets from loaded model (Source: IFC)
    if (firstMeta && !ctx.soma.active) {
      const psetRows = [
        [t('main.ifcClass'), firstMeta.ifcClass],
        ['IFC Name', firstMeta.name],
        ['IFC Tag', firstMeta.tag],
        ['ObjectType', firstMeta.objectType],
        [t('main.floorIfc'), firstMeta.storey],
        [t('main.systemIfc'), firstMeta.system],
        [t('main.description'), firstMeta.description],
        ...Object.entries(firstMeta.psets || {})
      ].filter(([, v]) => v);
      if (psetRows.length) {
        const det = document.createElement('details');
        det.className = 'card-extra-details';
        const sum = document.createElement('summary');
        sum.textContent = t('main.modelPropertiesCount', { format: modelFormat, count: psetRows.length });
        det.append(sum, sourceRows(psetRows));
        ctx.card.append(det);
      }
    }

    // Change history (Source: Audit log)
    if (Array.isArray(tag.history) && tag.history.length) {
      const det = document.createElement('details');
      det.className = 'card-extra-details';
      const sum = document.createElement('summary');
      sum.textContent = t('main.changeHistoryCount', { count: tag.history.length });
      const list = document.createElement('ul');
      list.className = 'tag-history-list';
      for (const h of tag.history.slice(0, 15)) {
        const li = document.createElement('li');
        const field = h.field==='GlobalId' && h.source==='IFC' ? t('audit.linkDecision') : h.field;
        li.textContent = `${h.changedAt.slice(0, 16)} · ${field}: «${h.oldValue || '—'}» → «${h.newValue || '—'}»`;
        list.append(li);
      }
      det.append(sum, list);
      ctx.card.append(det);
    }

    if (tag.excelSource) {
      const section = element('section', undefined, 'excel-card');
      section.append(element('h4', t('main.excelAttributes')), element('p', t('main.lastImport', { source: tag.excelSource }), 'excel-source'));
      if (tag.excelAttributes?.length) {
        section.append(sourceRows(tag.excelAttributes.map(({ label, value }) => [label, value])));
      }
      if (sourceRow) {
        const lastImport = element('details', undefined, 'card-options');
        lastImport.append(element('summary', t('main.lastImportAttributes')), section);
        if(!ctx.soma.active)ctx.card.append(lastImport);
      } else if(!ctx.soma.active)ctx.card.append(section);
      ctx.card.append(valueOriginsPanel(tag.code, ctx.read, (tableId, rowNumber) => {
        if (ctx.compactMode) ctx.setDrawer('none');
        void ctx.excelTables.openRow(tableId, rowNumber);
      }, async choice=>{
        const updated=await ctx.write('/api/tags/'+encodeURIComponent(tag.code)+'/value-origins','POST',choice);
        const latest=await ctx.read('/api/tags');
        ctx.setRegistry(latest.tags);
        if (ctx.activeTag?.code===tag.code) {ctx.activeTag=updated;renderCard();}
        ctx.renderTree();
        ctx.toaster.show(t('main.valueSourceChosen', { code: tag.code }));
      }));
    }

    if(ctx.soma.active)return;
    if (ctx.activeNwd) ctx.renderNwdProperties(ctx.activeNwd);

    const scan = tag.attributes;
    const { IFC: importedIfc, ...scanAttributes } = scan || {};
    if (importedIfc && Object.keys(importedIfc).length) {
      const section = element('details', undefined, 'card-extra-details');
      section.append(element('summary', t('main.attributesImportedIfc')), sourceRows(Object.entries(importedIfc)));
      ctx.card.append(section);
    }
    if (Object.keys(scanAttributes).length) {
      const section = element('details', undefined, 'scan');
      section.append(element('summary', t('main.scanProperties')), rows([
        [t('main.scanObjectType'), scanAttributes.ScanType], [t('main.subtype'), scanAttributes.Subtype],
        [t('main.observation'), scanAttributes.Status], [t('main.measuredFraction'), percent(scanAttributes.ObservedFraction)],
        [t('main.confidenceScore'), percent(scanAttributes.Confidence)], [t('main.note'), scanAttributes.OcclusionNote]
      ]));
      ctx.card.append(section);
    }
  }

  return { renderCard, syncPairSection: () => updatePairSection?.() };
}
