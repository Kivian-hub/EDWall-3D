import { element, countNwdRanges, groupNwdRanges } from '../features/dom-helpers.js';
import { t } from '../i18n.js';

export function createSavedSetActions(ctx) {
  let setOperation;
  let setPending = false;

  async function loadSavedSets() {
    try {
      const { sets } = await ctx.read('/api/tag-sets');
      ctx.savedSets = sets;
      ctx.setsReady = true;
      ctx.updateProjectSearchActions();
      ctx.renderSavedSets();
      ctx.renderSelection();
    } catch (error) {
      ctx.setList.replaceChildren(element('p', error.message));
    }
  }

  async function activateSavedSet(set) {
    const revision = ++ctx.selectionRevision;
    await ctx.releaseScenePreviews();
    if (revision !== ctx.selectionRevision) return;
    try {
      if (set.rules) {
        const [{ tags: latest }, current] = await Promise.all([
          ctx.read('/api/tags'), ctx.read('/api/tag-sets/' + set.id)
        ]);
        if (revision !== ctx.selectionRevision) return;
        ctx.setRegistry(latest);
        ctx.savedSets = ctx.savedSets.map((item) => item.id === current.id ? current : item);
        set = current;
      }
      const missing = new Set();
      for (const ref of set.nwdNodes ?? []) {
        const model = ctx.availableModels.find(({ filename, sizeBytes }) => filename === ref.model && sizeBytes === ref.size);
        if (model && !ctx.federatedUrls.has(model.url)) missing.add(model);
      }
      for (const model of missing) {
        if (revision !== ctx.selectionRevision) return;
        await ctx.addFederatedModel(model);
      }
      if (revision !== ctx.selectionRevision) return;
      const views = new Map([...ctx.nwdTreeViews.values()].map(v => [v.filename, v]));
      if (set.nwdNodes?.some(ref => ref.revision && views.get(ref.model)?.session.contentHash !== ref.revision)) {
        ctx.toaster.show(t('main.setRequiresOriginalNwd'));
        return;
      }
      applySavedSet(set, false, true);
    } catch (error) {
      if (revision === ctx.selectionRevision) ctx.selectionStatus.textContent = error.message;
    }
  }

  function applySavedSet(set, preserveView = false, load = false) {
    ctx.selectionRevision++;
    ctx.activeNwd = undefined;
    const wasScoped = Boolean(ctx.queryResult);
    ctx.clearQueryContext();
    ctx.checkedSelection = new Set(set.codes);
    ctx.setCheckedNwd(set.nwdNodes);
    ctx.bulkSearchGeometry = set.geometryIds?.length
      ? { revision: ctx.selectionRevision, ids: set.geometryIds, source: 'saved' } : undefined;
    if (set.rules) {
      ctx.queryResult = { source: 'set', rules: set.rules, codes: new Set(set.codes) };
      ctx.search.value = '';
      ctx.clearExactResults();
    }
    ctx.activeSetId = set.id;
    ctx.activeGroup = undefined;
    if (!preserveView) {
      ctx.activeTag = undefined;
      ctx.isolated = false;
    }
    ctx.tagLink();
    if (wasScoped || set.rules) ctx.renderTree();
    else ctx.syncTree();
    ctx.syncSavedSets();
    ctx.renderSelection({ activate: true });
    ctx.renderCard();
    ctx.showModel({ focus: !preserveView });
    const loading = ctx.refreshCheckedNwd({ load, focus: !preserveView });
    if (ctx.compactMode && ctx.activeDrawer === 'catalog') ctx.setDrawer('none');
    return loading;
  }

  function toggleManualTag(code, enabled) {
    ctx.checkedSelection ??= new Set();
    if (enabled) ctx.checkedSelection.add(code);
    else ctx.checkedSelection.delete(code);
    finishManualSelection();
  }

  function finishManualSelection() {
    ctx.selectionRevision++;
    ctx.activeNwd = undefined;
    if (ctx.queryResult) {
      if (ctx.queryResult.source === 'set') ctx.activeSetId = undefined;
      ctx.queryResult = { ...ctx.queryResult, rules: [], source: 'manual' };
    }
    if (!ctx.checkedSelection?.size && !ctx.activeSetId) ctx.checkedSelection = undefined;
    ctx.checkedNwdGuids = [];
    ctx.activeGroup = undefined;
    ctx.tagLink();
    ctx.syncTree();
    ctx.renderSelection({ activate: true });
    ctx.renderCard();
    ctx.showModel();
    void ctx.refreshCheckedNwd({ focus: true });
    ctx.saveSessionContext();
  }

  function saveResult(result) {
    if (result.codes.length || result.geometryIds?.length || result.nwdNodes?.length) openSetDialog('create', undefined, result);
  }

  const destination = ctx.get('set-existing');
  function setDestination(append) {
    ctx.get('set-new').setAttribute('aria-pressed', String(!append));
    ctx.get('set-append').setAttribute('aria-pressed', String(append));
    ctx.get('set-existing-field').hidden = destination.disabled = !append;
    ctx.get('set-name-field').hidden = ctx.setName.disabled = append;
    ctx.setSubmit.textContent = append ? t('main.add') : t('main.save');
    const selected = ctx.savedSets.find(set => set.id === Number(destination.value));
    const note = ctx.get('set-append-note');
    note.hidden = !append;
    note.textContent = selected?.rules
      ? t('main.appendRulesNote')
      : t('main.appendItemsNote');
    if (append && selected && !selected.rules && setOperation.codes.length &&
        !setOperation.nwdNodes.length && !setOperation.geometryIds.length) {
      const current = new Set(selected.codes);
      const codes = new Set(setOperation.codes);
      const added = [...codes].filter(code => !current.has(code)).length;
      note.textContent = added
        ? t('main.newTagsSummary', { added, duplicates: codes.size - added, total: current.size + added })
        : t('main.allTagsAlreadyInSet');
    }
    ctx.setError.hidden = true;
  }
  ctx.get('set-new').onclick = () => { setDestination(false); ctx.setName.select(); };
  ctx.get('set-append').onclick = () => { setDestination(true); destination.focus(); };
  destination.onchange = () => setDestination(true);

  function openSetDialog(action, set, result) {
    const deleting = action === 'delete';
    const rename = action === 'rename';
    const singleNode = ctx.activeNwd && !ctx.checkedNwd.size && !ctx.checkedSelection;
    const bulk = ctx.bulkSearchGeometry?.revision === ctx.selectionRevision ? ctx.bulkSearchGeometry : null;
    const snapshot = result ?? (rename || deleting ? set : {
      codes: ctx.checkedNwd.size ? [...(ctx.checkedSelection ?? [])] : singleNode ? [] : ctx.selectedTags().map(t => t.code),
      nwdNodes: singleNode ? [ctx.nwdNodeRef(ctx.activeNwd.view, ctx.activeNwd.node)] : [...ctx.checkedNwd.values()],
      geometryIds: bulk?.ids ?? []
    });
    const { codes, nwdNodes = [], geometryIds = [], rules } = snapshot;
    setOperation = { action, set, codes, nwdNodes, geometryIds, rules, result };
    ctx.get('set-dialog-title').textContent = deleting ? t('main.deleteSet') : rename ? t('main.renameSet') :
      action === 'update' ? t('main.editSet') : t('main.saveSet');
    ctx.get('set-dialog-note').textContent = deleting ? t('main.deleteSetConfirm', { name: set.name }) :
      rules ? ctx.describeRules(rules) : [
        codes.length && t('main.tagsCountLong', { count: codes.length }),
        nwdNodes.length && t('main.nwdNodesCount', { count: countNwdRanges(groupNwdRanges(nwdNodes)) }),
        geometryIds.length && t('main.objects3dCount', { count: geometryIds.length }),
        result?.partial && t('main.withoutUnavailableNwd'),
        result?.skipped && t('main.rowsWithoutValidTag', { count: result.skipped }),
        result?.unlinked && t('main.codesForRegistry', { count: result.unlinked })
      ].filter(Boolean).join(' · ');
    ctx.get('set-destination').hidden = action !== 'create';
    destination.replaceChildren(...ctx.savedSets.map(item => new Option(item.name, String(item.id))));
    if (ctx.activeSetId != null && ctx.savedSets.some(s => s.id === ctx.activeSetId)) destination.value = String(ctx.activeSetId);
    ctx.get('set-append').disabled = !ctx.savedSets.length;
    ctx.get('set-append').title = ctx.savedSets.length ? '' : t('main.noSetsYet');
    setDestination(false);
    ctx.get('set-name-field').hidden = deleting;
    ctx.setName.disabled = deleting;
    ctx.setName.value = deleting ? '' : (set?.name ?? result?.name ?? '').slice(0,80);
    ctx.setSubmit.textContent = deleting ? t('main.delete') : t('main.save');
    ctx.setSubmit.classList.toggle('danger-submit', deleting);
    ctx.setError.hidden = true;
    ctx.setDialog.showModal();
    if (deleting) ctx.setCancel.focus();
    else ctx.setName.select();
  }

  ctx.get('set-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!setOperation || setPending) return;
    const { action, set, codes, nwdNodes, geometryIds, rules, result } = setOperation;
    const deleting = action === 'delete';
    const appendTo = action === 'create' && !destination.disabled ? Number(destination.value) : undefined;
    setPending = true;
    ctx.get('set-destination').inert = true;
    ctx.setName.readOnly = true;
    ctx.setSubmit.disabled = true;
    ctx.setCancel.disabled = true;
    ctx.setError.hidden = true;
    try {
      const path = '/api/tag-sets' + (set ? '/' + set.id : '');
      if (result?.importSheet) {
        await result.importSheet({ createSet:true, appendTo, setName:ctx.setName.value });
        ctx.setDialog.close();
        return;
      }
      if (deleting) {
        await ctx.read(path, { method: 'DELETE' });
        ctx.savedSets = ctx.savedSets.filter((item) => item.id !== set.id);
        ctx.activeSetId = undefined;
        if (ctx.queryResult?.source === 'set') ctx.queryResult.source = 'rules';
        ctx.renderSavedSets();
        ctx.renderSelection();
        ctx.toaster.show(t('main.setDeletedToast', { name: set.name }));
      } else {
        const name = ctx.setName.value;
        const saved = result?.path
          ? await ctx.write(result.path, 'POST', { ...result.options, save: { name, appendTo, codes, unlinked:result.unlinked } })
          : await ctx.write(path, action === 'create' ? 'POST' : 'PUT',
              { name, appendTo, ...(rules ? { rules } : { codes, nwdNodes, geometryIds }) });
        ctx.rememberSet(saved);
        if (result?.unlinked) {
          try {
            ctx.setRegistry((await ctx.read('/api/tags')).tags);
            ctx.renderTree();
            result.reload();
          } catch {
            ctx.toaster.show(t('main.setSavedPageRefresh'));
          }
        }
        if (result && appendTo === ctx.activeSetId && appendTo != null) {
          // Keep the source filters and the current selection, but don't let a stale
          // selection overwrite the expanded set via “Save changes”.
          ctx.activeSetId = undefined;
          ctx.syncSavedSets();
        }
        if (!result && action !== 'rename') applySavedSet(saved, true);
        else ctx.renderSelection();
        ctx.toaster.show(action === 'create' && !appendTo ? t('main.setSavedName', { name: saved.name }) : t('main.setUpdatedName', { name: saved.name }));
      }
      ctx.setDialog.close();
      const details = ctx.setList.closest('details');
      if (ctx.savedSets.length) details.open = true;
      if (result) return;
      const focus = ctx.setList.querySelector('[aria-pressed="true"]') ?? details.querySelector('summary');
      focus.focus({ preventScroll: true });
    } catch (error) {
      ctx.setError.textContent = error.message;
      ctx.setError.hidden = false;
    } finally {
      setPending = false;
      ctx.get('set-destination').inert = false;
      ctx.setName.readOnly = false;
      ctx.setSubmit.disabled = false;
      ctx.setCancel.disabled = false;
    }
  });
  ctx.setCancel.addEventListener('click', () => ctx.setDialog.close());
  ctx.setDialog.addEventListener('cancel', (event) => {
    if (setPending) event.preventDefault();
  });

  return {
    saveResult, openSetDialog, toggleManualTag, activateSavedSet, finishManualSelection,
    applySavedSet, loadSavedSets
  };
}
