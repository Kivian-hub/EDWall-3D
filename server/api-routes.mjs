import { TagSetError } from '../core/catalog/tag-sets.mjs';
import { PUBLIC_VERSION } from '../scripts/release-identity.mjs';
import { fuzzySearchTags, tryFastInterpret } from '../core/dataset/query-rules.mjs';
import { createDatasetApi } from '../core/dataset/dataset-api.mjs';
import { createEw03SceneApi } from './ew03-scene-api.mjs';
import { checkEditPrecondition, editVersion } from './edit-conflict.mjs';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Compact live read used by Hub to compare a receipt with the 3D active revision.
// It exposes only the active edition identity; it does not verify receipts or mutate state.
export function activeRevisionProjection(state) {
  const manifest = state?.data?.Manifest?.[0] ?? null;
  const active = state?.active ?? null;
  const edition = active ? (state?.editions ?? []).find(item => item.id === active) ?? null : null;
  return { active: Boolean(active), activeRevision: manifest?.revision ?? null, activePackageId: active,
    activeDataDigest: edition?.digest ?? null, activeProjectId: manifest?.project_id ?? null,
    activeProfile: manifest?.profile ?? null, activeProfileVersion: manifest?.profile_version ?? null,
    activeSchemaVersion: manifest?.schema_version ?? null, activeFormat: edition?.format ?? null,
    stateVersion: state?.version ?? null, historyLength: state?.history?.length ?? 0,
    historyHead: state?.history?.[0]?.id ?? null };
}

export function createApiRouter({
  catalog,
  readNwdCoverage,
  nwdRevisions,
  nwdSearch,
  getDatasetSql,
  evaluateSoma,
  publisher,
  postgresSources,
  getProject = () => ({ name: 'Проект', modelUrl: '' }),
  interpretQuery = null,
  queryStatus = () => ({ model: 'rules+fuzzy', loaded: true, warming: false, cachedQueries: 0 }),
  queryWarmup = () => ({ model: 'rules+fuzzy', loaded: true, warming: false }),
  modelName = 'rules+fuzzy',
  isPortable = false,
  strictEditPreconditions = false
}) {
  const datasetApi = createDatasetApi({evaluateSoma,catalog,nwdSearch,getDatasetSql,publisher, sheetCoverage});
  const ew03SceneApi = createEw03SceneApi({catalog});
  function registryValues() {
    const tags = catalog.tags();
    const statuses = new Set();
    const disciplines = new Set();
    const modules = new Set();
    for (const t of tags) {
      if (t.status) statuses.add(t.status);
      if (t.discipline) disciplines.add(t.discipline);
      if (t.module) modules.add(t.module);
    }
    return { statuses: [...statuses], disciplines: [...disciplines], modules: [...modules] };
  }

  async function geometrySnapshot() {
    const tags = catalog.tags();
    const coverage = readNwdCoverage && await readNwdCoverage(tags, catalog.nwdTagMatches.list());
    return { tags, coverage };
  }

  async function sheetCoverage() {
    const { tags, coverage } = await geometrySnapshot();
    return { linked: new Set([...(coverage?.linked ?? []), ...tags.filter(tag => tag.geometryIds.length).map(tag => tag.code)]),
      unverified: coverage?.unverified };
  }

  function ok(data, status = 200) {
    return { status, json: data };
  }

  function binary(bytes, contentType, filename) {
    return { status: 200, bytes, contentType, filename };
  }

  return async function handleApi({ method, pathname, searchParams = new URLSearchParams(), body = undefined, portalUrl, ifMatch = '' }) {
    const ew03Scene = ew03SceneApi.handle(method, pathname, body || {}, { ifMatch, requirePrecondition: strictEditPreconditions });
    if (ew03Scene) return ew03Scene;
    if (pathname === '/api/soma/active-revision' && method === 'GET') return ok(activeRevisionProjection(catalog.soma.state()));
    if (pathname === '/api/soma' && method==='GET') return ok({...catalog.soma.state(),project:getProject().name});
    if (pathname === '/api/soma/spellings' && method==='GET') return ok({variants:catalog.soma.spellings()});
    if (pathname === '/api/soma/fields' && method==='GET') return ok({fields:catalog.soma.cells(searchParams.get('code'))});
    if (method==='POST' && pathname==='/api/soma/preview') return ok(catalog.soma.preview(body||{}));
    if (method==='POST' && pathname==='/api/soma/apply') return ok(catalog.soma.apply(body||{}));
    if (method==='POST' && pathname==='/api/soma/choose') return ok(catalog.soma.choose(body||{}));
    if (pathname === '/api/postgres-sources' && method === 'GET') return ok({ sources: postgresSources?.list() ?? [] });
    const sqlSource = pathname.match(/^\/api\/postgres-sources\/([A-Za-z_]\w*)\/(preview|import)$/);
    if (sqlSource && postgresSources && method === 'POST') {
      return sqlSource[2] === 'preview' ? ok(await postgresSources.preview(sqlSource[1])) :
        ok(await postgresSources.import(sqlSource[1], body), 201);
    }
    if (pathname === '/api/documents') {
      if (method === 'POST') { const document = catalog.documents.add(body); await catalog.documents.flush?.(); return ok(document, 201); }
      if (method === 'GET') {
        const code = searchParams.get('tag');
        return ok(code == null ? { documents: catalog.documents.list() } : { mentions: catalog.documents.mentions(code), documentCount: catalog.documents.mentionedCount(code) });
      }
    }
    if (pathname === '/api/documents/links') {
      if (method === 'GET') {
        const code = searchParams.get('tag');
        if (!code) throw new TagSetError(400, 'Tag code is required.');
        return ok({ links: catalog.documents.links(code) });
      }
      if (method === 'POST') return ok(catalog.documents.addLink(body || {}), 201);
    }
    const documentById = pathname.match(/^\/api\/documents\/([1-9]\d*)$/);
    if (documentById && method === 'DELETE') return ok(catalog.documents.remove(Number(documentById[1])));
    const documentTags = pathname.match(/^\/api\/documents\/([1-9]\d*)\/tags$/);
    if (documentTags && method === 'GET') return ok({ tags: catalog.documents.tags(Number(documentTags[1])) });
    const documentLocations = pathname.match(/^\/api\/documents\/([1-9]\d*)\/locations$/);
    if (documentLocations && method === 'GET') {
      const id = Number(documentLocations[1]);
      if (!catalog.documents.file(id)) throw new TagSetError(404, 'Document not found.');
      return ok({ locations: catalog.documents.locations(id) || [] });
    }
    const documentFile = pathname.match(/^\/api\/documents\/([1-9]\d*)\/file$/);
    if (documentFile && method === 'GET') {
      const document = catalog.documents.file(Number(documentFile[1]));
      if (!document) throw new TagSetError(404, 'Document not found.');
      const name = document.name.toLowerCase();
      const type = name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.xlsx') ? XLSX_TYPE :
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      return binary(document.bytes, type, document.name);
    }
    if (pathname === '/api/datasets' || pathname.startsWith('/api/datasets/')) {
      return datasetApi({method,pathname,searchParams,body,portalUrl});
    }
    // Health
    if (pathname === '/api/health' && ['GET', 'HEAD'].includes(method)) {
      return ok({ app: 'tectum', version: PUBLIC_VERSION, portable: isPortable, ts: Date.now() });
    }

    if (pathname === '/api/nwd-search' && method === 'GET' && nwdSearch) return ok(await nwdSearch.search(searchParams));

    // AI search
    if (pathname === '/api/ai-search/status' && method === 'GET') {
      return ok(queryStatus());
    }
    if (pathname === '/api/ai-search/warmup' && method === 'POST') {
      void queryWarmup();
      return ok(queryStatus(), 202);
    }
    if (pathname === '/api/ai-search' && method === 'POST') {
      const query = typeof body?.query === 'string' ? body.query.trim() : '';
      if (!query || query.length > 300) {
        return ok({ error: 'Введите поисковый запрос длиной до 300 символов.' }, 400);
      }
      const customSynonyms = catalog.settings?.get('searchSynonyms', []) ?? [];
      let interpretation;
      let usedModel = modelName;

      if (interpretQuery) {
        try {
          interpretation = await interpretQuery(query);
        } catch (error) {
          return ok({ error: 'Локальная модель поиска недоступна. Повторите запрос.' }, 503);
        }
      } else {
        interpretation = tryFastInterpret(query, {
          customSynonyms,
          allowLeftoverText: true,
          registryValues: registryValues()
        });
        usedModel = 'Правила + нечёткий поиск';
      }

      const resolved = catalog.search.resolve(query, interpretation || '{}');
      // If strict rule/text match returned 0 results in portable/fallback mode, enhance with fuzzy search
      if (!resolved.codes.length && !interpretQuery) {
        const fuzzy = fuzzySearchTags(catalog.tags(), query, { limit: 150 });
        if (fuzzy.length) {
          return ok({
            ...resolved,
            codes: fuzzy.map((f) => f.code),
            reasons: Object.fromEntries(fuzzy.map((f) => [f.code, { field: f.field, value: f.value, score: f.score }])),
            fuzzy: true,
            model: usedModel
          });
        }
      }
      return ok({ ...resolved, model: usedModel });
    }

    // Excel import & tables
    if (pathname === '/api/nwd-revisions' && method === 'GET') return ok({report:catalog.nwdRevisions.latest()});
    if (pathname === '/api/nwd-revisions/compare' && method === 'POST') return ok(await nwdRevisions.compare(body || {}));
    if (pathname === '/api/nwd-revisions/apply' && method === 'POST') return ok(await nwdRevisions.apply(body || {}));
    if (pathname === '/api/nwd-revisions/decision' && method === 'PUT') return ok(await nwdRevisions.decide(body || {}));
    if (pathname === '/api/nwd-tag-matches') {
      if (method === 'GET') return ok({ matches: catalog.nwdTagMatches.list() });
      if (method === 'POST') {
        if (Array.isArray(body?.matches)) await nwdRevisions?.verify(body.matches.filter(row=>row && row.selected!=null)
          .map(row=>[row.code,row.candidates?.[row.selected]]));
        return ok({ matches: catalog.nwdTagMatches.propose(body?.matches) });
      }
      if (method === 'PUT') {
        if (body?.action === 'confirmMany') {
          const items = body.items;
          if (!Array.isArray(items) || !items.length || items.length > 500 || items.some(x=>!x?.candidate?.revision))
            throw new TagSetError(400, 'Select between 1 and 500 links with a verified model revision.');
          if (!nwdRevisions) throw new TagSetError(409, 'Revision check is unavailable.');
          await nwdRevisions.verify(items.map(({code,candidate})=>[code,candidate]));
          return ok({ matches:catalog.nwdTagMatches.confirmMany(items) });
        }
        if ((body?.action || 'confirm')==='confirm') await nwdRevisions?.verify([[body?.code,body?.candidate]]);
        return ok({ matches: catalog.nwdTagMatches.confirm(body) });
      }
    }
    if (pathname === '/api/ifc/import' && method === 'POST') {
      return ok(catalog.importIfc(body?.items), 201);
    }
    if (pathname === '/api/excel-import' && method === 'POST') {
      return ok(catalog.importExcel(body), 201);
    }
    if (pathname === '/api/excel-tables' && ['GET', 'HEAD'].includes(method)) {
      return ok({ tables: catalog.excelTables.list(), workbooks: catalog.excelTables.workbooks() });
    }
    if (pathname === '/api/excel-workbooks' && method === 'DELETE') {
      const source = searchParams.get('source');
      if (!source || source.length > 255) throw new TagSetError(400, 'Provide the uploaded filename.');
      return ok(catalog.excelTables.removeWorkbook({ source }));
    }
    const workbook = pathname.match(/^\/api\/excel-workbooks\/([1-9]\d*)$/);
    if (workbook && ['GET', 'DELETE'].includes(method)) {
      const id = Number(workbook[1]);
      if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Excel workbook not found.');
      if (method === 'DELETE') return ok(catalog.excelTables.removeWorkbook({ id }));
      const file = catalog.excelTables.workbook(id);
      if (!file) return ok({ error: 'Книга Excel не найдена.' }, 404);
      return binary(file.contents, /\.xls$/i.test(file.name) ? 'application/vnd.ms-excel' : XLSX_TYPE, file.name);
    }
    const nwdRow = pathname.match(/^\/api\/excel-tables\/([1-9]\d*)\/nwd-object$/);
    if (nwdRow && method === 'GET') {
      const file = searchParams.get('file') || '';
      const nodeId = Number(searchParams.get('node'));
      if (!file || file.length > 2048 || !Number.isSafeInteger(nodeId) || nodeId < 1) {
        return ok({ error: 'Некорректная ссылка на объект NWD.' }, 400);
      }
      return ok({ rows: catalog.excelTables.nwdObjectRows(Number(nwdRow[1]), file, nodeId) });
    }
    const excelTable = pathname.match(/^\/api\/excel-tables\/([1-9]\d*)$/);
    if (excelTable && ['GET', 'HEAD', 'POST'].includes(method)) {
      const id = Number(excelTable[1]);
      const offset = Number(searchParams.get('offset') ?? 0);
      const query = searchParams.get('q') ?? '';
      const code = searchParams.get('locate') ?? '';
      const row = Number(searchParams.get('row') ?? 0);
      const filters = body?.filters ?? [];
      const geometry = body?.geometry ?? '';
      const sort = body?.sort ?? null;
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(offset) || offset < 0 ||
          !Number.isSafeInteger(row) || row < 0 || (row && query) || query.length > 120 || code.length > 300 ||
          !['', 'linked', 'missing'].includes(geometry) || (sort != null &&
            (!Number.isInteger(sort.column) || sort.column < 0 || sort.column >= 200 || !['asc','desc'].includes(sort.direction))) ||
          !Array.isArray(filters) || filters.length > 200 || filters.some((filter) =>
            !Number.isInteger(filter?.column) || filter.column < 0 || filter.column >= 200 ||
            !Array.isArray(filter.values) || !filter.values.length || filter.values.some((value) =>
              value !== null && typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)))) {
        return ok({ error: 'Некорректные параметры таблицы.' }, 400);
      }
      const coverage = geometry ? await sheetCoverage() : undefined;
      if (searchParams.has('selection')) {
        const options = { query, filters, geometry, coverage };
        const save = method === 'POST' && body?.save;
        return ok(catalog.excelTables.selection(id, options, save ? ({ codes, unlinked }) => {
          if (!Array.isArray(save.codes) || codes.length !== save.codes.length ||
              codes.some((code,i) => code !== save.codes[i]) || unlinked !== save.unlinked)
            throw new TagSetError(409, 'Selection changed. Reopen the save dialog.');
          const set = catalog.tagSets.save({ name:save.name, appendTo:save.appendTo, codes });
          if (unlinked) catalog.documents.reindex();
          return set;
        } : null), save ? 201 : 200);
      }
      const column = searchParams.get('column');
      if (column !== null) {
        const index = Number(column);
        const search = searchParams.get('search') ?? '';
        if (!Number.isInteger(index) || index < 0 || index >= 200 || search.length > 120) {
          return ok({ error: 'Некорректные параметры фильтра.' }, 400);
        }
        const choices = catalog.excelTables.values(id, { column: index, query, filters, search, geometry, coverage });
        return choices ? ok(choices) : ok({ error: 'Таблица не найдена.' }, 404);
      }
      const sheet = catalog.excelTables.page(id, { offset, query, code, row, filters, geometry, coverage, sort });
      return sheet ? ok(sheet) : ok({ error: 'Таблица не найдена.' }, 404);
    }

    // Tag query & search
    if (pathname === '/api/saved-searches') {
      if (['GET', 'HEAD'].includes(method)) return ok({ searches: catalog.savedSearches.list() });
      if (method === 'POST') return ok(catalog.savedSearches.save(body), 201);
    }
    const savedSearchMatch = pathname.match(/^\/api\/saved-searches\/([1-9]\d*)$/);
    if (savedSearchMatch && method === 'DELETE') {
      const id = Number(savedSearchMatch[1]);
      if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Saved search not found.');
      catalog.savedSearches.remove(id);
      return ok({ deleted: true });
    }
    if (pathname === '/api/tag-query' && method === 'POST') {
      return ok(catalog.search.rules(body?.rules, body?.match));
    }
    if (pathname === '/api/search' && ['GET', 'HEAD'].includes(method)) {
      const query = searchParams.get('q') || '';
      if (query.length > 300) return ok({ error: 'Запрос должен содержать до 300 символов.' }, 400);
      const excelOffset = Number(searchParams.get('excelOffset') ?? 0);
      if (!Number.isSafeInteger(excelOffset) || excelOffset < 0) return ok({ error: 'Некорректная страница поиска.' }, 400);
      if (searchParams.get('scope') === 'project') {
        const excel = catalog.excelTables.search(query, excelOffset);
        const direct = catalog.search.project(query);
        for (const code of excel.codes) {
          if (Object.hasOwn(direct.reasons, code)) continue;
          direct.codes.push(code);
          direct.reasons[code] = { kind: 'source', field: 'Строка с тегом', value: query };
        }
        const similar = query.trim().length >= 3 && !direct.codes.length && !excel.total && !query.startsWith('#')
          ? fuzzySearchTags(catalog.tags(), query, { limit: 12 }) : [];
        return ok({ ...direct, similar, excel });
      }
      const exactCodes = catalog.search.exact(query);
      if (exactCodes.length || !query.trim()) {
        return ok({ codes: exactCodes });
      }
      const fuzzy = fuzzySearchTags(catalog.tags(), query, { limit: 100 });
      return ok({
        codes: fuzzy.map((f) => f.code),
        fuzzy: fuzzy.length > 0,
        reasons: Object.fromEntries(fuzzy.map((f) => [f.code, { field: f.field, value: f.value, score: f.score }]))
      });
    }

    // Exports
    if (pathname === '/api/export/tags.xlsx' && method === 'POST') {
      const { tags, coverage } = await geometrySnapshot();
      const lang = body?.lang === 'en' ? 'en' : 'ru';
      const bytes = await catalog.exportTagsWorkbook(body?.codes, coverage, tags, lang);
      return binary(bytes, XLSX_TYPE, 'tags-export.xlsx');
    }
    if (pathname === '/api/export/audit.xlsx' && method === 'POST') {
      const lang = body?.lang === 'en' ? 'en' : 'ru';
      const bytes = await catalog.exportAuditWorkbook(body?.differences, lang);
      return binary(bytes, XLSX_TYPE, 'ifc-audit.xlsx');
    }

    // Geometry relink / bulk link / unlink
    if (pathname === '/api/audit/relink' && method === 'POST') {
      return ok(catalog.relinkGeometry(body?.items));
    }
    if (pathname === '/api/geometry/apply-links' && method === 'POST') {
      return ok(catalog.applyGeometryLinks(body?.links, { replaceExisting: Boolean(body?.replaceExisting) }));
    }

    // Link rules (Phase 6)
    if (pathname === '/api/link-rules') {
      if (method === 'GET') return ok({ rules: catalog.linkRules.list() });
      if (method === 'POST') return ok(catalog.linkRules.save(body), 201);
    }
    const linkRuleMatch = pathname.match(/^\/api\/link-rules\/([1-9]\d*)$/);
    if (linkRuleMatch) {
      const id = Number(linkRuleMatch[1]);
      if (method === 'PUT') return ok(catalog.linkRules.save(body, id));
      if (method === 'DELETE') {
        catalog.linkRules.remove(id);
        return ok({ deleted: true });
      }
    }

    // Import profiles (Phase 7)
    if (pathname === '/api/import-profiles') {
      if (method === 'GET') return ok({ profiles: catalog.importProfiles.list() });
      if (method === 'POST') return ok(catalog.importProfiles.save(body), 201);
    }
    const profMatch = pathname.match(/^\/api\/import-profiles\/([1-9]\d*)$/);
    if (profMatch && method === 'DELETE') {
      catalog.importProfiles.remove(Number(profMatch[1]));
      return ok({ deleted: true });
    }

    // Project settings (Phase 8 & 9: card template, search synonyms, etc.)
    if (pathname === '/api/settings') {
      if (method === 'GET') return ok({ settings: catalog.settings.getAll() });
      if (method === 'PUT') {
        if (!body || typeof body !== 'object') throw new TagSetError(400, 'Invalid settings payload.');
        for (const [k, v] of Object.entries(body)) catalog.settings.set(k, v);
        return ok({ settings: catalog.settings.getAll() });
      }
    }

    // Data quality dashboard (Phase 9)
    if (pathname === '/api/quality' && ['GET', 'HEAD'].includes(method)) {
      const { tags, coverage } = await geometrySnapshot();
      return ok(catalog.qualityReport(coverage, tags));
    }

    // Tags
    if (pathname === '/api/tags' && ['GET', 'HEAD'].includes(method)) {
      return ok({ project: getProject(), tags: catalog.tags() });
    }
    if (pathname === '/api/tags/batch' && method === 'PATCH') {
      return ok(catalog.batchUpdateTags(body?.codes, body?.patch));
    }
    const originMatch = pathname.match(/^\/api\/tags\/([^/]+)\/value-origins$/);
    if (originMatch && method === 'POST') return ok(catalog.chooseValue(decodeURIComponent(originMatch[1]),body));
    if (originMatch && method === 'GET') {
      const evidence = catalog.valueOrigins(decodeURIComponent(originMatch[1]));
      return evidence ? ok(evidence) : ok({ error: 'Тег не найден.' }, 404);
    }
    const tagGeomMatch = pathname.match(/^\/api\/tags\/([^/]+)\/geometry$/);
    if (tagGeomMatch && method === 'POST') {
      return ok(catalog.linkGeometry(decodeURIComponent(tagGeomMatch[1]), body?.globalId));
    }
    const tagMatch = pathname.match(/^\/api\/tags\/([^/]+)$/);
    if (tagMatch) {
      const code = decodeURIComponent(tagMatch[1]);
      if (['GET', 'HEAD'].includes(method)) {
        const info = catalog.tag(code);
        return info ? ok({ ...info, version: editVersion(info) }) : ok({ error: 'Запись не найдена' }, 404);
      }
      if (method === 'PATCH') {
        if (strictEditPreconditions || String(ifMatch || '').trim()) {
          const before = catalog.tag(code);
          if (!before) return ok({ error: 'Запись не найдена' }, 404);
          const conflict = checkEditPrecondition({ ifMatch, version: editVersion(before), required: strictEditPreconditions });
          if (conflict) return conflict;
        }
        const updated = catalog.updateTag(code, body);
        return ok({ ...updated, version: editVersion(updated) });
      }
    }

    // Geometry reverse lookup & unlink
    const geometryMatch = pathname.match(/^\/api\/geometry\/([^/]+)$/);
    if (geometryMatch) {
      const gid = decodeURIComponent(geometryMatch[1]);
      if (['GET', 'HEAD'].includes(method)) {
        const info = catalog.geometry(gid);
        return info ? ok(info) : ok({ error: 'Запись не найдена' }, 404);
      }
      if (method === 'DELETE') {
        return ok(catalog.unlinkGeometry(gid));
      }
    }

    // Saved views
    if (pathname === '/api/views') {
      if (method === 'GET') return ok({ views: catalog.savedViews.list() });
      if (method === 'POST') return ok(catalog.savedViews.save(body), 201);
    }
    const viewMatch = pathname.match(/^\/api\/views\/([1-9]\d*)$/);
    if (viewMatch && ['PUT', 'DELETE'].includes(method)) {
      const id = Number(viewMatch[1]);
      if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Saved view not found.');
      if (method === 'PUT') return ok(catalog.savedViews.update(id, body));
      catalog.savedViews.remove(id);
      return ok({ deleted: true });
    }

    // Model colors
    if (pathname === '/api/model-colors') {
      if (method === 'GET') return ok({ colors: catalog.modelColors.list(), nwdColors: catalog.modelColors.listNwd() });
      if (method === 'POST') return ok(catalog.modelColors.paint(body));
    }

    // Presentations
    if (pathname === '/api/presentations') {
      if (method === 'GET') return ok({ presentations: catalog.presentations.list() });
      if (method === 'POST') return ok(catalog.presentations.save(body), 201);
    }
    const presMatch = pathname.match(/^\/api\/presentations\/([1-9]\d*)$/);
    if (presMatch && ['PUT', 'DELETE'].includes(method)) {
      const id = Number(presMatch[1]);
      if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Presentation not found.');
      if (method === 'PUT') return ok(catalog.presentations.save(body, id));
      catalog.presentations.remove(id);
      return ok({ deleted: true });
    }

    // Tag sets
    if (pathname === '/api/tag-sets') {
      if (method === 'GET') return ok({ sets: catalog.tagSets.list() });
      if (method === 'POST') {
        if (body?.rules) throw new TagSetError(400, 'Apply the rules and save the matched tags.');
        return ok(catalog.tagSets.save(body), body?.appendTo != null ? 200 : 201);
      }
      return ok({ error: 'Метод недоступен для этого адреса' }, 405);
    }
    const setMatch = pathname.match(/^\/api\/tag-sets\/([1-9]\d*)$/);
    if (setMatch) {
      const id = Number(setMatch[1]);
      if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Tag set not found.');
      if (method === 'GET') return ok(catalog.tagSets.get(id));
      if (method === 'PUT') return ok(catalog.tagSets.save(body, id));
      if (method === 'DELETE') {
        catalog.tagSets.remove(id);
        return ok({ deleted: true });
      }
      return ok({ error: 'Метод недоступен для этого адреса' }, 405);
    }

    return null;
  };
}
