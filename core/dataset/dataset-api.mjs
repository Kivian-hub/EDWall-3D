import {checkSnapshot} from '../soma/soma-snapshot.mjs';
import { datasetPage } from './dataset-store.mjs';
import { createDatasetMart } from './dataset-mart.mjs';
import { TagSetError } from '../catalog/tag-sets.mjs';

async function evidence(nwdSearch) {
  if (!nwdSearch) return {complete:false,models:[]};
  try {
    const {complete,models} = await nwdSearch.search(new URLSearchParams());
    return { complete, models:models.map(({model,status,revision}) => ({model,status,revision})) };
  } catch { return {complete:false,models:[]}; }
}

function compatible(saved, current) {
  const verified = ev => ev?.complete && ev.models?.length && ev.models.every(m => m.status === 'ready' && m.revision);
  if (!verified(saved) || !verified(current)) {
    return { status:'unverified',message:'Для сравнения нужны завершённые индексы ревизий NWD в снимке и текущем проекте.' };
  }
  const equal = saved.models.length === current.models.length &&
    saved.models.every(s => current.models.some(m => m.model === s.model && m.revision === s.revision));
  return equal ? {status:'verified',message:'Ревизии NWD соответствуют снимку.'}
    : {status:'changed',message:'Состав или ревизия NWD изменились после создания снимка.'};
}

export function createDatasetApi({evaluateSoma,catalog,nwdSearch,getDatasetSql,publisher,sheetCoverage}) {
  const store = catalog.datasets;
  const ok = (json,status=200) => ({json,status});
  const live = {status:'live',message:'Текущие источники проекта.'};
  const coverageFor = geometry => geometry ? sheetCoverage?.() : undefined;
  return async function datasetApi({method,pathname,searchParams,body,portalUrl}) {
    const paging = method === 'GET' ? Object.fromEntries(searchParams) : body ?? {};
    if (pathname === '/api/datasets/sources' && method === 'GET') return ok({sources:store.sources()});
    if (pathname === '/api/datasets/sources/revision' && method === 'POST') return ok(store.linkRevision(body));
    if (pathname === '/api/datasets/preview' && method === 'POST') {
      return ok(datasetPage({...store.preview(body?.recipe, await coverageFor(body?.recipe?.sheetSelection?.geometry)),
        modelCompatibility:live},paging));
    }
    if (pathname === '/api/datasets' && method === 'GET') return ok({datasets:store.list()});
    let modelState;
    let data;
    if (pathname === '/api/datasets' && method === 'POST') {
      if (body?.mode === 'snapshot') modelState = await evidence(nwdSearch);
      data = store.save(body,modelState,await coverageFor(body?.recipe?.sheetSelection?.geometry));
    } else {
      const match = pathname.match(/^\/api\/datasets\/([1-9]\d*)(?:\/(snapshots|mart\.sqlite|publication))?$/);
      if (!match) return null;
      const id = Number(match[1]);
      const requested = searchParams.get('revision');
      if (requested != null && !/^[1-9]\d*$/.test(requested)) throw new TagSetError(400,'Укажите номер снимка.');
      if (match[2] === 'publication') {
        if (!publisher) return ok({ enabled: false });
        if (method === 'GET') return ok({ enabled: true, ...await publisher.status(id) });
        if (method !== 'POST') return null;
        if (!requested) throw new TagSetError(400, 'Выберите снимок для публикации.');
        if (!portalUrl) throw new TagSetError(409, 'Укажите адрес Kladis 3D для ссылок в Metabase.');
        data = store.get(id, Number(requested));
        await checkSnapshot(data,evaluateSoma);
        const bytes = createDatasetMart(await getDatasetSql(), data, portalUrl);
        return ok({ enabled: true, ...await publisher.publish({ id, revision: data.revision, bytes, expectedFacts: data.result.sourceFacts }) });
      }
      if (match[2] === 'snapshots' && method === 'POST') {
        modelState = await evidence(nwdSearch);
        data = store.snapshot(id,modelState,await coverageFor(store.geometryFor(id, true)));
      } else if (match[2] === 'mart.sqlite' && method === 'GET') {
        if (!requested) throw new TagSetError(400,'Для экспорта витрины укажите сохранённую ревизию.');
        data = store.get(id,Number(requested));
        await checkSnapshot(data,evaluateSoma);
        const bytes = createDatasetMart(await getDatasetSql(),data,portalUrl);
        return {status:200,bytes,contentType:'application/vnd.sqlite3',filename:'dataset-'+id+'-r'+requested+'.sqlite'};
      } else if (!match[2] && method === 'GET') {
        const revision = requested == null ? null : Number(requested);
        data = store.get(id, revision, revision == null ? await coverageFor(store.geometryFor(id)) : undefined);
        if (searchParams.has('asOf') && (!requested || data.createdAt !== searchParams.get('asOf'))) {
          throw new TagSetError(409,'Дата снимка по ссылке отличается от открытого проекта.');
        }
      } else return null;
    }
    const modelCompatibility = data.revision == null ? live : compatible(data.modelEvidence,modelState ?? await evidence(nwdSearch));
    return ok(datasetPage({...data,modelCompatibility},paging),method === 'POST' ? 201 : 200);
  };
}
