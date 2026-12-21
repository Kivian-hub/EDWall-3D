import { exactTagKey } from './tag-identity.mjs';
import { normalizeHomoglyphs } from '../dataset/query-rules.mjs';

export function extractIfcFieldValue(el, ifcKey) {
  if (!el || !ifcKey) return '';
  if (ifcKey === 'Name' || ifcKey === 'name') return el.name || '';
  if (ifcKey === 'Tag' || ifcKey === 'tag') return el.tag || '';
  if (ifcKey === 'ObjectType' || ifcKey === 'objectType') return el.objectType || '';
  if (ifcKey === 'Description' || ifcKey === 'description') return el.description || '';
  if (ifcKey === 'GlobalId' || ifcKey === 'guid') return el.guid || '';
  if (ifcKey === 'IFC Class') return el.ifcClass || '';
  if (ifcKey === 'Storey') return el.storey || '';
  if (ifcKey === 'System') return el.system || '';
  if (el.psets && Object.hasOwn(el.psets, ifcKey)) return String(el.psets[ifcKey] ?? '');
  return '';
}

export function normalizeKey(raw, options = {}) {
  let s = String(raw ?? '').trim().normalize('NFC');
  if (!s) return '';

  const {
    regex = '',
    stripPrefix = '',
    stripSuffix = '',
    homoglyphs = true,
    ignoreCase = true,
    ignoreSeparators = true
  } = options;

  if (regex) {
    try {
      const re = new RegExp(regex, ignoreCase ? 'iu' : 'u');
      const m = s.match(re);
      if (!m) return '';
      s = (m[1] !== undefined ? m[1] : m[0]).trim();
    } catch {
      // Invalid regex ignored gracefully (UI validates before calling)
    }
  }

  if (stripPrefix) {
    const lowS = ignoreCase ? s.toLowerCase() : s;
    const lowP = ignoreCase ? stripPrefix.toLowerCase() : stripPrefix;
    if (lowS.startsWith(lowP)) s = s.slice(stripPrefix.length).trim();
  }

  if (stripSuffix) {
    const lowS = ignoreCase ? s.toLowerCase() : s;
    const lowP = ignoreCase ? stripSuffix.toLowerCase() : stripSuffix;
    if (lowS.endsWith(lowP)) s = s.slice(0, s.length - stripSuffix.length).trim();
  }

  if (homoglyphs) s = normalizeHomoglyphs(s);
  if (ignoreCase) s = s.toLocaleUpperCase('ru');
  if (ignoreSeparators) s = s.replace(/[\s\-_./\\:]+/g, '');
  return s;
}

/**
 * Extracts normalized token candidates (1..3 adjacent tokens + underscore/dash sub-spans)
 * from a long IFC string like "Задвижка V-101 DN150", "Valve:V3_NE_HI:987654", "/P-101A_Body".
 * Preserves token boundaries so "V-1" will NOT match "V-10" or "V-101".
 */
export function extractTokenCandidates(raw, options = {}) {
  let s = String(raw ?? '').trim().normalize('NFC');
  if (!s) return [];
  const { homoglyphs = true, ignoreCase = true, ignoreSeparators = true } = options;
  if (homoglyphs) s = normalizeHomoglyphs(s);
  if (ignoreCase) s = s.toLocaleUpperCase('ru');

  const pack = (str) => (ignoreSeparators ? str.replace(/[\s\-_./\\:]+/g, '') : str.trim());
  const out = new Set();

  // Primary split on whitespace and structural delimiters (keeping - and _ inside tokens)
  const primary = s.split(/[\s/:;,()[\]{}|<>]+/).filter(Boolean);
  for (let i = 0; i < primary.length; i++) {
    const t1 = pack(primary[i]);
    if (t1.length >= 3) out.add(t1);
    // Adjacent 2- and 3-token combinations (e.g. "P 101 A" -> "P101A", "100 HW 001" -> "100HW001")
    if (i + 1 < primary.length) {
      const t2 = pack(primary[i] + ' ' + primary[i + 1]);
      if (t2.length >= 3) out.add(t2);
    }
    if (i + 2 < primary.length) {
      const t3 = pack(primary[i] + ' ' + primary[i + 1] + ' ' + primary[i + 2]);
      if (t3.length >= 3) out.add(t3);
    }
    // Also handle underscore-attached suffixes/prefixes like "P-101A_Body" -> "P-101A", "Body"
    if (primary[i].includes('_')) {
      const subs = primary[i].split('_').filter(Boolean);
      for (let j = 0; j < subs.length; j++) {
        const sub1 = pack(subs[j]);
        if (sub1.length >= 3) out.add(sub1);
        if (j + 1 < subs.length) {
          const sub2 = pack(subs[j] + '_' + subs[j + 1]);
          if (sub2.length >= 3) out.add(sub2);
        }
      }
    }
  }
  return [...out];
}

export function scanIfcCandidateKeys(elements) {
  const total = elements.length;
  if (!total) return [];
  const counts = new Map();
  const samples = new Map();

  const record = (key, val) => {
    const v = String(val ?? '').trim();
    if (!v) return;
    counts.set(key, (counts.get(key) || 0) + 1);
    let list = samples.get(key);
    if (!list) {
      list = [];
      samples.set(key, list);
    }
    if (list.length < 3 && !list.includes(v)) list.push(v);
  };

  for (const el of elements) {
    record('Name', el.name);
    record('Tag', el.tag);
    record('ObjectType', el.objectType);
    record('Description', el.description);
    record('GlobalId', el.guid);
    record('IFC Class', el.ifcClass);
    record('Storey', el.storey);
    record('System', el.system);
    if (el.psets && typeof el.psets === 'object') {
      for (const [k, v] of Object.entries(el.psets)) {
        record(k, v);
      }
    }
  }

  const priority = new Map([['Name', 0], ['Tag', 1], ['ObjectType', 2], ['Description', 3]]);
  return [...counts.entries()]
    .map(([key, filled]) => ({
      key,
      filled,
      pct: Math.round((filled / total) * 100),
      samples: samples.get(key) || []
    }))
    .sort((a, b) => {
      const pa = priority.has(a.key) ? priority.get(a.key) : 10;
      const pb = priority.has(b.key) ? priority.get(b.key) : 10;
      if (pa !== pb) return pa - pb;
      return b.filled - a.filled || a.key.localeCompare(b.key, 'ru');
    });
}

export function computeTagLinks({ tags, elements, ifcKey = 'Name', registryKey = 'code', options = {} }) {
  if (options?.regex) {
    new RegExp(options.regex, options.ignoreCase === false ? 'u' : 'iu');
  }
  const matchInsideName = Boolean(options?.matchInsideName);

  const tagByNorm = new Map(); // normKey -> Tag[]
  for (const t of tags) {
    const rawVal = registryKey === 'displayName' ? (t.displayName || t.code)
      : registryKey === 'ifcName' ? (t.ifcName || t.code)
        : t.code;
    const norm = normalizeKey(rawVal, { ...options, regex: '' });
    if (!norm) continue;
    let bucket = tagByNorm.get(norm);
    if (!bucket) {
      bucket = [];
      tagByNorm.set(norm, bucket);
    }
    bucket.push(t);
  }

  const matchedByCode = new Map(); // code -> { code, globalIds: Set, sampleValue }
  const ambiguous = []; // { guid, ifcValue, candidateCodes }
  const ifcWithoutTag = []; // { guid, ifcClass, ifcValue }

  for (const el of elements) {
    const rawIfc = extractIfcFieldValue(el, ifcKey);
    const norm = normalizeKey(rawIfc, options);
    let candidates = norm ? tagByNorm.get(norm) : null;

    // Pass 2: token match inside long IFC name (when no exact match & enabled)
    if ((!candidates || !candidates.length) && matchInsideName && rawIfc && !options?.regex) {
      const tokens = extractTokenCandidates(rawIfc, options);
      let bestLen = 0;
      let bestHits = [];
      const seenCodes = new Set();
      for (const tok of tokens) {
        const hit = tagByNorm.get(tok);
        if (!hit || !hit.length) continue;
        if (tok.length > bestLen) {
          bestLen = tok.length;
          bestHits = [...hit];
          seenCodes.clear();
          for (const h of hit) seenCodes.add(h.code);
        } else if (tok.length === bestLen) {
          for (const h of hit) {
            if (!seenCodes.has(h.code)) {
              seenCodes.add(h.code);
              bestHits.push(h);
            }
          }
        }
      }
      if (bestHits.length) candidates = bestHits;
    }

    if (!candidates || !candidates.length) {
      ifcWithoutTag.push({ guid: el.guid, ifcClass: el.ifcClass || '', ifcValue: rawIfc || el.name || '' });
      continue;
    }
    if (candidates.length > 1) {
      ambiguous.push({
        guid: el.guid,
        ifcValue: rawIfc,
        candidateCodes: candidates.map((c) => c.code)
      });
      continue;
    }
    const target = candidates[0];
    let entry = matchedByCode.get(target.code);
    if (!entry) {
      entry = { code: target.code, globalIds: new Set(), sampleValue: rawIfc };
      matchedByCode.set(target.code, entry);
    }
    entry.globalIds.add(el.guid);
  }

  const matches = [...matchedByCode.values()].map((m) => ({
    code: m.code,
    globalIds: [...m.globalIds],
    sampleValue: m.sampleValue
  }));
  const matchedCodes = new Set(matches.map((m) => m.code));
  const tagsWithout3d = tags
    .filter((t) => !matchedCodes.has(t.code))
    .map((t) => ({ code: t.code, name: t.displayName || t.ifcName || '', category: t.category || '' }));

  return {
    matches,
    ambiguous,
    tagsWithout3d,
    ifcWithoutTag,
    stats: {
      totalTags: tags.length,
      totalElements: elements.length,
      matchedTags: matches.length,
      matchedElements: matches.reduce((s, m) => s + m.globalIds.length, 0),
      tagsWithout3d: tagsWithout3d.length,
      ifcWithoutTag: ifcWithoutTag.length,
      ambiguous: ambiguous.length
    }
  };
}

/**
 * Automatically links unlinked tags to loaded IFC elements.
 * Only exact whole values from a single object can be linked automatically.
 */
export function autoLinkTagsToElements({ tags, elements, savedRules = [] }) {
  const unlinked = tags.filter((t) => !t.geometryIds || !t.geometryIds.length);
  if (!unlinked.length || !elements.length) {
    return { links: [], matchedTags: 0, matchedElements: 0 };
  }

  // Only a unique whole-field match can bypass human review. Search/wizard
  // options (including saved fuzzy rules) never widen automatic admission.
  const fields = savedRules.length ? savedRules.filter(r=>!r.registryKey || r.registryKey === 'code').map(r=>r.ifcKey)
    : ['Name','Tag','ObjectType','Description'];
  const literal = value => exactTagKey(String(value ?? ''));
  const targets = new Map(unlinked.map(t=>[literal(t.code),{code:t.code,ids:new Set()}]));
  const claimed = new Map();
  for (const el of elements) {
    if (!el.guid || el.nwdOccurrence != null) continue;
    for (const key of fields) {
      const entry = targets.get(literal(extractIfcFieldValue(el,key)));
      if (!entry) continue;
      entry.ids.add(el.guid);
      if (!claimed.has(el.guid)) claimed.set(el.guid,new Set());
      claimed.get(el.guid).add(entry.code);
    }
  }
  const links = [];
  for (const {code,ids} of targets.values()) {
    const [guid] = ids;
    if (ids.size === 1 && claimed.get(guid).size === 1) links.push({code,globalIds:[guid]});
  }
  const linked=new Set(links.map(l=>l.code));
  const review=[...targets.values()].filter(t=>t.ids.size && !linked.has(t.code)).map(t=>t.code);
  return {links,review,matchedTags:links.length,matchedElements:links.length};
}
