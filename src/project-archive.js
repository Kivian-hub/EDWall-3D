export const PROJECT_ARCHIVE_EXTENSION = '.edwall.zip';

export function projectArchiveFilename(projectName = 'project') {
  const base = String(projectName ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
    .replace(/\.(?:edwall|tectum)\.zip$/i, '').replace(/\.zip$/i, '');
  return (base || 'project') + PROJECT_ARCHIVE_EXTENSION;
}
