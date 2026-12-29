// Late opens and progress messages must not change the newly selected project.
export function projectSession(){
  let opening,active;
  return {
    get opening(){return opening;},
    start(initialize){
      const owner=active={};
      const current=()=>active===owner;
      const result=initialize(current);
      if(current())opening=result;
      return result;
    }
  };
}

export function loadInitialScene(viewer,url,classes,model,progress,current){
  return viewer.load(url,classes,{
    ...progress,
    onProgress:message=>{if(current())progress.onProgress(message);},
    onPercent:percent=>{if(current())progress.onPercent(percent);},
    sizeBytes:model?.sizeBytes,attSizeBytes:model?.attSizeBytes,
    meshUrl:model?.meshUrl,attUrl:model?.attUrl||'',format:model?.format||''
  });
}

// Snapshot only navigation state. Model and worker ownership stays with the viewer.
export function captureSceneSession(viewer, federatedUrls, pendingLayerLoads, nwdTreeViews) {
  const camera = viewer?.captureCamera();
  const section = viewer?.getSections();
  const projection = viewer?.getProjection();
  const layers = new Map((viewer?.getLoadedModels() || []).map(layer => [layer.key, layer]));
  const originalUrls = new Set([...federatedUrls, ...pendingLayerLoads.keys()]);
  const hiddenNodes = new Map([...nwdTreeViews.values()].map(view => [view.session, new Set(view.hidden)]));
  return {
    camera, section, projection,
    restoreLayers(viewer, cachedNavigationLayers) {
      for (const layer of viewer?.getLoadedModels() || []) {
        const original = layers.get(layer.key);
        const visible = original?.visible ?? originalUrls.has(layer.key);
        if (layer.visible !== visible) viewer.setModelVisibility(layer.key, visible);
        if (original && layer.opacity !== original.opacity) viewer.setModelOpacity(layer.key, original.opacity);
        if (!original && !originalUrls.has(layer.key)) cachedNavigationLayers.add(layer.key);
      }
      return new Set(originalUrls);
    },
    restoreNodes(nwdTreeViews) {
      for (const view of nwdTreeViews.values()) {
        if (hiddenNodes.has(view.session)) view.hidden = new Set(hiddenNodes.get(view.session));
      }
    }
  };
}

function isHidden({ hiddenCodes, hiddenGeometry, tagByGuid }, guid) {
  return hiddenGeometry.has(guid) || hiddenCodes.has(tagByGuid.get(guid)?.code);
}

export function hierarchyVisible(state, key, guid, layerVisible) {
  return layerVisible && !state.clearedLayers.has(key) && !isHidden(state, guid);
}

export function toggleHierarchy(state, key, ids) {
  const { viewer, clearedLayers, hiddenCodes, hiddenGeometry, tagByGuid } = state;
  const layer = viewer.getLoadedModels().find(model => model.key === key);
  if (!layer) return false;
  const show = !layer.visible || clearedLayers.has(key) || ids.every(id => isHidden(state, id));
  if (show) {
    clearedLayers.delete(key);
    viewer.setModelVisibility(key, true);
  }
  for (const id of ids) {
    if (show) {
      hiddenGeometry.delete(id);
      hiddenCodes.delete(tagByGuid.get(id)?.code);
    } else hiddenGeometry.add(id);
  }
  return true;
}

export function collectHidden({ hiddenCodes, hiddenGeometry, tagsByCode, registryNwdGuids, nwdTreeViews }) {
  const hiddenIds = new Set([...hiddenCodes].flatMap(code =>
    [...(tagsByCode.get(code)?.geometryIds ?? []), ...registryNwdGuids(code)]));
  for (const guid of hiddenGeometry) hiddenIds.add(guid);
  for (const view of nwdTreeViews.values()) {
    for (const guid of view.hidden) hiddenIds.add(guid);
  }
  return hiddenIds;
}
