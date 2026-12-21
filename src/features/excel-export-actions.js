import { exportNwdWorkbookBytes } from '../../core/excel/excel-export.mjs';
import { nwdModelKey } from '../../core/ifc/model-colors.mjs';
import { currentLanguage, t } from '../i18n.js';
import { apiFetch } from '../transport.js';
import { downloadBlob } from './dom-helpers.js';

export function createExcelExportActions(ctx) {
  async function exportNwdXlsx(tags) {
    if (ctx.nwdExportPending) return;
    const views = new Map([...ctx.nwdTreeViews.values()].map((view) =>
      [nwdModelKey({ model: view.filename, size: view.session.size }), view]));
    const selection = ctx.checkedNwdRanges;
    ctx.nwdExportPending = true;
    ctx.renderSelection();
    try {
      const objects = [];
      const properties = [];
      const pageSize = 256;
      const append = async (view, model, ids) => {
        for (const node of await ctx.viewer.exportNwdNodes(view.session, ids)) {
          const colors = node.sourceColors.map((rgba) => '#' + (rgba >>> 8).toString(16).padStart(6, '0').toUpperCase());
          objects.push([model, node.id, node.name, node.cls, node.path, node.nativeGuid, colors.join(', ')]);
          for (const group of node.groups) {
            for (const { name, value } of group.properties) {
              properties.push([model, node.id, node.name, group.name, name, value, node.parent]);
            }
          }
        }
      };
      for (const [key, ranges] of selection) {
        if (!ranges.length) continue;
        const view = views.get(key);
        if (!view) throw new Error(t('excelExport.openNwdForProperties', { model: JSON.parse(key)[0] }));
        const model = view.filename;
        let ids = [];
        for (const { start, end } of ranges) {
          for (let id = start; id <= end; id++) {
            ids.push(id);
            if (ids.length === pageSize) {
              await append(view, model, ids);
              ids = [];
            }
          }
        }
        if (ids.length) await append(view, model, ids);
      }
      let registry = tags;
      if (tags.length) {
        const quality = await ctx.read('/api/quality');
        const missing = new Set(quality.without3d.map((tag) => tag.code));
        const unverified = new Set(quality.unverified.map((tag) => tag.code));
        registry = tags.map((tag) => ctx.tagsByCode.has(tag.code) ? {
          ...tag,
          nwdLinked: !missing.has(tag.code) && !unverified.has(tag.code),
          unverified: unverified.has(tag.code)
        } : tag);
      }
      const bytes = await exportNwdWorkbookBytes(objects, properties, registry, currentLanguage());
      downloadBlob(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        'nwd-selection.xlsx'
      );
      ctx.toaster.show(t('excelExport.nwdExported', { count: objects.length }));
    } catch (error) {
      ctx.toaster.show(t('excelExport.nwdFailed', { message: error.message }));
    } finally {
      ctx.nwdExportPending = false;
      ctx.renderSelection();
    }
  }

  async function exportTagsXlsx(codes) {
    try {
      const response = await apiFetch('/api/export/tags.xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes, lang: currentLanguage() })
      });
      if (!response.ok) throw new Error(t('excelExport.failed'));
      downloadBlob(await response.blob(), 'tags-export.xlsx');
      ctx.toaster.show(t('excelExport.tagsExported', { count: codes.length }));
    } catch (error) {
      ctx.toaster.show(error.message);
    }
  }

  return { exportNwdXlsx, exportTagsXlsx };
}
