// Local folder policy for this outbound route only. Never normalize identifiers.
const filename = 'audit-access.json';
const limit = 8 * 1024 * 1024;

export async function auditScope(tags, folder) {
  if (!folder) return { rows: tags, policy: false };
  if (folder.queryPermission && await folder.queryPermission({ mode: 'read' }) !== 'granted') {
    throw new Error('Folder access denied');
  }
  let handle;
  try {
    handle = await folder.getFileHandle(filename);
  } catch (error) {
    // Only an absent policy is compatible with pre-policy project folders.
    if (error.name === 'NotFoundError') return { rows: tags, policy: false };
    throw error;
  }
  const file = await handle.getFile();
  if (!file.size || file.size > limit) throw new Error('Invalid policy size');
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
  if (data?.schema !== 'edwall.3d.audit-access.v1' ||
      Object.keys(data).length !== 2 || !Array.isArray(data.allow) || data.allow.length > 100000 ||
      data.allow.some(code => typeof code !== 'string' || !code.trim())) throw new Error('Invalid policy');
  const allowed = new Set(data.allow);
  if (allowed.size !== data.allow.length) throw new Error('Duplicate code');
  return { rows: tags.filter(tag => allowed.has(tag.code)), policy: true };
}
