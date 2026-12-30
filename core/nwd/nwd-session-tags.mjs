import { exactTagKey } from '../catalog/tag-identity.mjs';
import { guidToIfcGlobalId } from '@edwall-3d/nwd-parser';
import { altCode, assemblyFor } from './nwd-assembly.mjs';
import { mergeNwdTagMatches, nwdIdentityProperty, nwdPropertyCodeKey, nwdTagMatcher } from './nwd-tag-matcher.mjs';

// Query the compact hierarchy without materializing scene nodes or loading geometry.
export function createTagSearch({
  occ, occName, occClass, guids, totalCount, scanNodeProperties, childCount, subtreeEnd, pathNames,
  occToElem, drawable, guidOfElem
}) {
  function tagSearchRanges(branch) {
    const scope = branch.trim().toLowerCase();
    if (!scope) return [{ start: 1, end: occ.parent.length - 1 }];
    const ranges = [];
    // Direct partitions take precedence over nested branches with the same name.
    for (let index = occ.childStart[0]; index < occ.childStart[1]; index++) {
      const id = occ.children[index];
      if (occName(id).trim().toLowerCase() === scope) ranges.push({ start: id, end: subtreeEnd(id) });
    }
    if (ranges.length) return ranges;
    for (let id = 1; id < occ.parent.length; id++) {
      if (!childCount(id)) continue;
      const name = occName(id);
      if (name.trim().toLowerCase() === scope) {
        const end = subtreeEnd(id);
        ranges.push({ start: id, end });
        id = end;
      }
    }
    return ranges;
  }

  function tagCandidate(id, name = occName(id)) {
    const guid = guids[occ.x[id] - 1];
    return { id, name, path: pathNames(id).join(' › '), geometry: totalCount[id],
      cls: occClass(id), ...(guid && { nativeGuid: guidToIfcGlobalId(guid) }) };
  }

  function tagsInProperties(codes, ranges) {
    const wanted = new Map(codes.map((code) => [nwdPropertyCodeKey(code), new Map()]));
    wanted.delete('');
    if (!wanted.size) return [];
    scanNodeProperties(ranges, (id, group) => {
      if (group.appearance) return;
      for (const { name, value } of group.properties) {
        const match = wanted.get(nwdPropertyCodeKey(value));
        if (!match) continue;
        const property = { group: group.name ?? '', name: name ?? '', value };
        const safe = totalCount[id] > 0 && nwdIdentityProperty(property);
        if (!match.has(id) || (safe && !match.get(id).safe)) match.set(id,{...tagCandidate(id),end:subtreeEnd(id),property,safe});
      }
    });
    return codes.flatMap((code) => {
      const match = wanted.get(nwdPropertyCodeKey(code));
      return match?.size ? [{ code, score: 3, count: match.size, candidates:[...match.values()] }] : [];
    });
  }

  function matchImportedTags(session, codes, branch = '', stage = 'all') {
    if (!codes.length) return [];
    const ranges = tagSearchRanges(branch);
    if (stage === 'properties') return tagsInProperties(codes, ranges);
    const matcher = nwdTagMatcher(codes);
    const wanted = new Set(codes);
    const alternatives = new Map();
    for (const { start, end } of ranges) {
      for (let id = start; id <= end; id++) {
        if (!totalCount[id]) continue;
        const name = occName(id);
        const alt = altCode(name);
        if (alt && wanted.has(alt)) {
          const subset = assemblyFor(session,alt,id);
          if (subset) {
            if (!alternatives.has(alt)) alternatives.set(alt,[]);
            alternatives.get(alt).push({...tagCandidate(id,name),...subset,geometry:subset.parts.length,safe:false});
          }
        }
        matcher.visit(name, () => tagCandidate(id, name));
      }
    }
    const names = matcher.matches();
    for (const row of names) {
      for (const ref of row.candidates) {
        ref.end = subtreeEnd(ref.id);
        if (row.score !== 1 || ref.cls !== 'lcldrvm_container') continue;
        const group = assemblyFor(session,row.code,ref.id);
        // A prefixed equipment parent may include other tagged equipment.
        ref.safe = false;
        if (group) Object.assign(ref,group,{geometry:group.parts.length});
      }
    }
    const named = new Set(names.map(row=>row.code));
    for (const [code, refs] of alternatives) if (!named.has(code))
      names.push({code,score:2,count:refs.length,candidates:refs.slice(0,12)});
    if (stage === 'name') return names;
    const matches = new Map(names.map(match => [match.code, match]));
    for (const match of tagsInProperties(codes.filter(code => matches.get(code)?.score !== 0), ranges)) {
      matches.set(match.code, mergeNwdTagMatches(matches.get(match.code), match));
    }
    return [...matches.values()];
  }

  function registryNodes(rows) {
    const groups = new Map(), selections = new Map();
    for (const row of rows) {
      const branch = row.branch.trim().toLowerCase();
      if (!groups.has(branch)) groups.set(branch, { exact: new Map(), partial: new Map() });
      const group = groups.get(branch);
      const lookup = row.kind === 'Частичное' ? group.partial : group.exact;
      const key = exactTagKey(row.kind === 'Частичное' ? row.code : row.name || '');
      if (!lookup.has(key)) lookup.set(key, []);
      selections.set(row.code, lookup.get(key));
    }
    // A duplicate partition name is ambiguous, even if only one branch has geometry.
    const partitions = new Map();
    for (let i = occ.childStart[0]; i < occ.childStart[1]; i++) {
      const id = occ.children[i];
      const name = occName(id).trim().toLowerCase();
      partitions.set(name, partitions.has(name) ? null : id);
    }
    for (const [branch, group] of groups) {
      const root = partitions.get(branch);
      if (root == null) continue;
      const pending = [root];
      while (pending.length) {
        const id = pending.pop();
        const e = occToElem[id];
        if (e >= 0 && drawable[e]) {
          const key = exactTagKey(occName(id));
          group.exact.get(key)?.push(e);
          group.partial.get(key)?.push(e);
        }
        for (let i = occ.childStart[id]; i < occ.childStart[id + 1]; i++) pending.push(occ.children[i]);
      }
    }
    return rows.map(({code}) => {
      const ids = selections.get(code);
      return { code, ids, guids: ids.map(guidOfElem) };
    });
  }

  return { tagSearchRanges, tagCandidate, matchImportedTags, registryNodes };
}
