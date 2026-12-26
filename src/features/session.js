

export function createSessionController(ctx) {
  function saveSessionContext() {
    try {
      const sec = ctx.viewer?.getSections?.();
      const hasSec = sec && (sec.x < 100 || sec.y < 100 || sec.z < 100 || sec.minX > 0 || sec.minY > 0 || sec.minZ > 0);
      const payload = {
        codes: ctx.checkedSelection?.size ? [...ctx.checkedSelection] : [],
        nwdNodes: [...ctx.checkedNwd.values()],
        hidden: ctx.hiddenCodes.size ? [...ctx.hiddenCodes] : [],
        isolated: Boolean(ctx.isolated),
        ...(hasSec ? { section: sec } : {})
      };
      if (!payload.codes.length && !payload.nwdNodes.length && !payload.hidden.length && !payload.section) {
        sessionStorage.removeItem(ctx.SESSION_STATE_KEY);
      } else {
        sessionStorage.setItem(ctx.SESSION_STATE_KEY, JSON.stringify(payload));
      }
    } catch {}
  }
  function clearSessionContext() {
    try { sessionStorage.removeItem(ctx.SESSION_STATE_KEY); } catch {}
  }
  function restoreSessionContext() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(ctx.SESSION_STATE_KEY) || 'null');
      if (!saved) return;
      if (Array.isArray(saved.hidden) && saved.hidden.length) {
        ctx.hiddenCodes = new Set(saved.hidden.filter((c) => ctx.tagsByCode.has(c)));
      }
      if (saved.section && ctx.viewer) {
        ctx.viewer.section(saved.section);
        ctx.syncSectionInputs(saved.section);
      }
      const valid = Array.isArray(saved.codes) ? saved.codes.filter((code) => ctx.tagsByCode.has(code)) : [];
      ctx.setCheckedNwd(Array.isArray(saved.nwdNodes) ? saved.nwdNodes : []);
      if (valid.length || ctx.checkedNwd.size) {
        const revision = ctx.selectionRevision;
        ctx.checkedSelection = valid.length ? new Set(valid) : undefined;
        ctx.isolated = Boolean(saved.isolated);
        ctx.syncTree();
        ctx.renderSelection({ activate: true });
        ctx.renderCard();
        void ctx.refreshCheckedNwd().then(() => {
          if (ctx.selectionRevision === revision) {
            ctx.isolated = Boolean(saved.isolated);
            ctx.showModel();
          }
        });
      }
    } catch {}
  }

  return { saveSessionContext, clearSessionContext, restoreSessionContext };
}
