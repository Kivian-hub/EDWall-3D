import { t } from './i18n.js';

export function appendTransferSummary(append, row, r) {
  const titles = { E10:'facts', E11:'observations', E12:'validated', E13:'quality',
    E14:'links', E15:'finding', E19:'returned' };
  append(row, 'h3', t('transfer.' + titles[r.purpose]) + ' · ' + r.packageId + ' · ' + r.revision);
  const summary = r.summary;
  if (r.purpose === 'E19') {
    append(row, 'p', t('transfer.returnDetails', { element: summary.elementId, view: summary.savedViewId,
      revision: summary.modelRevision, release: summary.releaseId }));
    append(row, 'p', summary.reason);
    append(row, 'p', summary.requirement);
    append(row, 'p', t('transfer.owner', { owner: summary.responsibleId, due: summary.dueAt }));
  } else if (r.purpose === 'E12') {
    append(row, 'p', t('transfer.validatedCount', { checked: (summary.valueStatuses.checked || 0) + (summary.linkStatuses.checked || 0),
      agreed: (summary.valueStatuses.agreed || 0) + (summary.linkStatuses.agreed || 0) }));
  } else if (r.purpose === 'E13') {
    append(row, 'p', t('transfer.qualityCount', { total: summary.findings, blocking: summary.coverage.blocking }));
  } else if (r.purpose === 'E15') {
    append(row, 'p', t('transfer.subject', { subject: summary.subjectId }));
  } else {
    append(row, 'p', t('transfer.count', { count: summary.observations ?? summary.links ?? summary.elements }));
  }
}
