// EW-03 training-only scene-review HTTP boundary for the standard 3D server and
// Portable local API. State persists in the project catalog settings. It is a
// training review slice, not product acceptance and not a general scene editor.
import seed from '../core/ew03/scene-review-seed.json' with { type: 'json' };
import { createEw03SceneReview } from '../core/ew03/scene-review.mjs';
import { checkEditPrecondition, editVersion } from './edit-conflict.mjs';

export const EW03_SCENE_SETTING_KEY = 'ew03.scene.review.v2';
export const EW03_SCENE_ROUTE = '/api/ew03/scene';

function makeScene() { return createEw03SceneReview(structuredClone(seed)); }
function response(scene, extra = {}) { return { status: 200, json: { ok: true, schema: 'ew03-scene-api-1', state: scene.snapshot(), version: editVersion(scene.exportState()), ...extra } }; }
function fail(status, error, message) { return { status, json: { ok: false, error, message } }; }
function criteriaFrom(body = {}) {
  const criteria = {};
  for (const key of ['color', 'text', 'tag', 'bindingStatus']) if (body[key] != null && body[key] !== '') criteria[key] = String(body[key]);
  return criteria;
}

export function createEw03SceneApi({ catalog }) {
  if (!catalog?.settings?.get || !catalog?.settings?.set) throw new Error('EW03 scene API requires catalog.settings');
  function load() {
    const saved = catalog.settings.get(EW03_SCENE_SETTING_KEY, null);
    const scene = makeScene();
    if (saved) scene.restoreState(saved);
    return scene;
  }
  function save(scene) {
    catalog.settings.set(EW03_SCENE_SETTING_KEY, scene.exportState());
    return scene;
  }
  function handle(method, pathname, body = {}, context = {}) {
    try {
      if (!pathname.startsWith(EW03_SCENE_ROUTE)) return null;
      const rest = pathname.slice(EW03_SCENE_ROUTE.length);
      if (rest === '/exercise' && method === 'GET') return { status: 200, json: load().exportState() };
      if (rest !== '' && !['/reset', '/revision', '/paint', '/clear-color', '/filter', '/finding/open', '/finding/close', '/finding/reopen'].includes(rest)) return null;
      if (rest === '' && method === 'GET') return response(load());
      if (method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', 'Use GET for the snapshot or POST for an action.');
      const scene = load();
      // Any mutating action must be based on the version the caller actually read.
      if (rest !== '/filter') {
        const conflict = checkEditPrecondition({ ifMatch: context.ifMatch, version: editVersion(scene.exportState()), required: Boolean(context.requirePrecondition) });
        if (conflict) return conflict;
      }
      if (rest === '/reset') return response(save(makeScene()));
      if (rest === '/revision') { scene.setRevision(body.revision); return response(save(scene)); }
      if (rest === '/paint') {
        const selector = body.elementId != null ? { elementId: body.elementId } : body.tag != null ? { tag: body.tag } : {};
        scene.paint(selector, body.color); return response(save(scene));
      }
      if (rest === '/clear-color') { scene.clearColor(String(body.elementId ?? '')); return response(save(scene)); }
      if (rest === '/filter') { const criteria = criteriaFrom(body); return response(scene, { criteria, matches: scene.filter(criteria) }); }
      if (rest === '/finding/open') { const view = scene.openFinding(body.findingId); return response(save(scene), { view }); }
      if (rest === '/finding/close') { scene.closeFinding(); return response(save(scene)); }
      if (rest === '/finding/reopen') { const view = scene.reopenFinding(body.findingId); return response(save(scene), { view }); }
      return null;
    } catch (error) {
      return fail(400, error.code || 'EW03_SCENE_ERROR', error.message);
    }
  }
  return { handle, load, exportState: () => load().exportState() };
}
