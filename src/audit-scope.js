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

// A permitted link may quote a restricted tag in an excerpt or review note.
// Withhold the entire history of that link so its identifiers stay immutable.
export function allowedDocumentLinks(registry, tags, rows, policy) {
  const allowed = new Set(rows.map(row => row.code));
  const links = globalThis.EDWallLinks.select(registry,allowed);
  if (!policy || !links.events.length) return {links,withheld:0};
  const denied = new Set([...tags.map(tag => tag.code), ...registry.events.map(event => event.tag)]
    .filter(code => !allowed.has(code) && code));
  if (!denied.size) return {links,withheld:0};
  const roots = new Map(), blocked = new Set();
  for (const event of links.events) roots.set(event.id, roots.get(event.parent) || event.id);
  const codes = [...denied];
  for (let start=0; start<codes.length; start+=400) {
    const terms = codes.slice(start,start+400).map(code => code.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])(?:' + terms.join('|') + ')(?![\\p{L}\\p{N}])','u');
    if (pattern.test(links.project)) return {links:{...links,events:[]},withheld:links.events.length};
    for (const event of links.events) {
      const root = roots.get(event.id);
      if (!blocked.has(root) && pattern.test([event.id,event.document,event.revision,event.fragment,
        event.locator,event.author,event.note].join('\n'))) blocked.add(root);
    }
  }
  const events = links.events.filter(event => !blocked.has(roots.get(event.id)));
  return {links:{...links,events},withheld:links.events.length-events.length};
}
