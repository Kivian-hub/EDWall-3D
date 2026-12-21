const WB_L = '(?<![\\p{L}\\p{N}_])';
const WB_R = '(?![\\p{L}\\p{N}_])';
const wordRe = (body) => new RegExp(`${WB_L}(?:${body})${WB_R}`, 'iu');

export const defaultKindPatterns = [
  ['valve', wordRe('клапан[\\p{L}]*|задвижк[\\p{L}]*|вентил[\\p{L}]*|затвор[\\p{L}]*|запорн[\\p{L}]*\\s+арматур[\\p{L}]*|арматур[\\p{L}]*|valve[\\p{L}]*')],
  ['pump', wordRe('насос[\\p{L}]*|pump[\\p{L}]*')],
  ['panel', wordRe('электрощит[\\p{L}]*|щит[\\p{L}]*(?:\\s+питан[\\p{L}]*)?|шкаф[\\p{L}]*\\s+(?:управлен[\\p{L}]*|автомат[\\p{L}]*|электр[\\p{L}]*)|(?:(?:power|electric(?:al)?|distribution)\\s+)?panel[\\p{L}]*|switchboard[\\p{L}]*|distribution\\s+board[\\p{L}]*')],
  ['pipe', wordRe('труб[\\p{L}]*|трубопровод[\\p{L}]*|коллектор[\\p{L}]*|pipe[\\p{L}]*')],
  ['fitting', wordRe('фитинг[\\p{L}]*|отвод[\\p{L}]*|тройник[\\p{L}]*|переход[\\p{L}]*|fitting[\\p{L}]*')],
  ['lamp', wordRe('светильник[\\p{L}]*|освещен[\\p{L}]*|ламп[\\p{L}]*|lamp[\\p{L}]*|light[\\p{L}]*')],
  ['support', wordRe('опор[\\p{L}]*|каркас[\\p{L}]*|кронштейн[\\p{L}]*|подвес[\\p{L}]*|support[\\p{L}]*')],
  ['sensor', wordRe('датчик[\\p{L}]*|кип|расходомер[\\p{L}]*|манометр[\\p{L}]*|sensor[\\p{L}]*')],
  ['fan', wordRe('вентилятор[\\p{L}]*|fan[\\p{L}]*')],
  ['tank', wordRe('емкост[\\p{L}]*|бак[\\p{L}]*|резервуар[\\p{L}]*|tank[\\p{L}]*')],
  ['motor', wordRe('двигател[\\p{L}]*|электродвигател[\\p{L}]*|motor[\\p{L}]*')]
];

const fillerWords = new Set([
  'покажи', 'найди', 'выбери', 'выдели', 'все', 'оборудование', 'элементы', 'объекты', 'теги',
  'со', 'с', 'в', 'на', 'по', 'для', 'где', 'которые', 'который', 'которая', 'которое', 'еще', 'ещё',
  'статус', 'статусом', 'состояние', 'состоянием', 'готовность', 'модуль', 'модуле', 'модуля',
  'дисциплина', 'дисциплине', 'pbs', 'и', 'или', 'из', 'без', 'только',
  'show', 'find', 'select', 'highlight', 'list', 'get', 'give', 'me', 'all', 'every', 'the',
  'equipment', 'element', 'elements', 'object', 'objects', 'item', 'items', 'tag', 'tags',
  'with', 'in', 'on', 'at', 'for', 'by', 'where', 'that', 'which', 'are', 'is',
  'status', 'state', 'readiness', 'module', 'discipline', 'and', 'or', 'from', 'without', 'only'
]);

// Cyrillic -> Latin lookalike normalization for tag codes & search
const HOMOGLYPHS = {
  'А': 'A', 'а': 'a', 'В': 'B', 'в': 'b', 'Е': 'E', 'е': 'e', 'К': 'K', 'к': 'k',
  'М': 'M', 'м': 'm', 'Н': 'H', 'н': 'h', 'О': 'O', 'о': 'o', 'Р': 'P', 'р': 'p',
  'С': 'C', 'с': 'c', 'Т': 'T', 'т': 't', 'У': 'Y', 'у': 'y', 'Х': 'X', 'х': 'x',
  'Ё': 'E', 'ё': 'e'
};

const TRANSLIT = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e', 'ж': 'zh',
  'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o',
  'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'h', 'ц': 'ts',
  'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
};

export function normalizeHomoglyphs(text) {
  return String(text ?? '').replace(/[АаВвЕеКкМмНнОоРрСсТтУуХхЁё]/g, (ch) => HOMOGLYPHS[ch] || ch);
}

export function transliterateRu(text) {
  return String(text ?? '').toLowerCase().replace(/[а-яё]/g, (ch) => TRANSLIT[ch] ?? ch);
}

export function compactKey(text) {
  return normalizeHomoglyphs(String(text ?? ''))
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\-_./\\]+/g, '');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tryFastInterpret(query, { customSynonyms = null, allowLeftoverText = false, registryValues = null } = {}) {
  const cleaned = String(query ?? '').trim().toLowerCase().replace(/ё/g, 'е');
  if (!cleaned || cleaned.length > 180) return null;
  let rest = cleaned;
  const out = {};

  // 1. Custom project synonyms first (array of { term, field, value } or { kind, words })
  if (Array.isArray(customSynonyms)) {
    for (const syn of customSynonyms) {
      const words = Array.isArray(syn?.words) ? syn.words : (typeof syn?.term === 'string' ? [syn.term] : []);
      const valid = words.map((w) => String(w || '').trim()).filter((w) => w.length >= 2);
      if (!valid.length) continue;
      const re = wordRe(valid.map(escapeRegExp).join('|'));
      if (re.test(rest)) {
        if (syn.kind) out.kind = syn.kind;
        else if (syn.field && syn.value) out[syn.field] = syn.value;
        rest = rest.replace(re, ' ');
      }
    }
  }

  // 2. Built-in equipment kind patterns
  if (!out.kind) {
    for (const [kind, re] of defaultKindPatterns) {
      if (re.test(rest)) {
        out.kind = kind;
        rest = rest.replace(re, ' ');
        break;
      }
    }
  }

  // 3. Dynamic registry values matching (categories, disciplines, modules, statuses present in the project)
  if (registryValues) {
    if (!out.status && Array.isArray(registryValues.statuses)) {
      for (const st of registryValues.statuses) {
        const low = st.toLowerCase().replace(/ё/g, 'е');
        if (low.length >= 3 && wordRe(escapeRegExp(low)).test(rest)) {
          out.status = st;
          rest = rest.replace(wordRe(escapeRegExp(low)), ' ');
          break;
        }
      }
    }
    if (!out.discipline && Array.isArray(registryValues.disciplines)) {
      for (const disc of registryValues.disciplines) {
        const low = disc.toLowerCase().replace(/ё/g, 'е');
        if (low.length >= 3 && wordRe(escapeRegExp(low)).test(rest)) {
          out.discipline = disc;
          rest = rest.replace(wordRe(escapeRegExp(low)), ' ');
          break;
        }
      }
    }
    if (!out.module && Array.isArray(registryValues.modules)) {
      for (const mod of registryValues.modules) {
        const low = mod.toLowerCase().replace(/ё/g, 'е');
        if (low.length >= 3 && wordRe(escapeRegExp(low)).test(rest)) {
          out.module = mod;
          rest = rest.replace(wordRe(escapeRegExp(low)), ' ');
          break;
        }
      }
    }
  }

  // 4. Explicit structured clauses: module X, status Y, pbs Z
  if (!out.module) {
    const modMatch = rest.match(new RegExp(`${WB_L}(?:модул[\\p{L}]*|module)\\s+([0-9\\p{L}_-]{1,20})${WB_R}`, 'iu'));
    if (modMatch) {
      out.module = modMatch[1];
      rest = rest.replace(modMatch[0], ' ');
    }
  }

  if (!out.status) {
    const statusMatch = rest.match(new RegExp(`${WB_L}(не\\s+готов[\\p{L}]*|в\\s+работ[\\p{L}]*|смонтирован[\\p{L}]*|готов[\\p{L}]*|блокир[\\p{L}]*|ожида[\\p{L}]*|завершен[\\p{L}]*|not\\s+ready|in\\s+progress|ready|installed|blocked|pending|completed|done)${WB_R}`, 'iu'));
    if (statusMatch) {
      const raw = statusMatch[1];
      out.status = /^(?:не\s+готов|not\s+ready)/i.test(raw) ? 'не готов'
        : /^(?:готов|ready|завершен|completed|done)/i.test(raw) ? 'готов'
          : /^(?:в\s+работ|in\s+progress)/i.test(raw) ? 'в работе'
            : raw;
      rest = rest.replace(statusMatch[0], ' ');
    }
  }

  const pbsMatch = rest.match(new RegExp(`${WB_L}pbs\\s+([0-9\\p{L}._-]{2,30})${WB_R}`, 'iu'));
  if (pbsMatch) {
    out.pbs = pbsMatch[1];
    rest = rest.replace(pbsMatch[0], ' ');
  }

  const leftover = rest
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1 && !fillerWords.has(w));

  if (!Object.keys(out).length) {
    if (allowLeftoverText && leftover.length) {
      return JSON.stringify({ text: leftover.join(' ') });
    }
    return null;
  }

  if (leftover.length > 0) {
    if (allowLeftoverText) {
      out.text = leftover.join(' ');
    } else {
      return null;
    }
  }
  return JSON.stringify(out);
}

// --- Fuzzy search (trigrams + Levenshtein + homoglyphs + translit) ---
function trigrams(str) {
  const s = '  ' + str + ' ';
  const set = new Set();
  for (let i = 0; i <= s.length - 3; i++) set.add(s.slice(i, i + 3));
  return set;
}

function trigramSimilarity(a, b) {
  if (!a || !b) return 0;
  const ta = trigrams(a);
  const tb = trigrams(b);
  let common = 0;
  for (const g of ta) if (tb.has(g)) common++;
  return (2 * common) / (ta.size + tb.size);
}

function levenshtein(a, b, maxDist = 2) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const m = a.length;
  const n = b.length;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

export function fuzzySearchTags(tags, query, { limit = 200 } = {}) {
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  const qNorm = normalizeHomoglyphs(raw).toLowerCase().replace(/ё/g, 'е');
  const qCompact = compactKey(raw);
  const qTranslit = transliterateRu(raw).replace(/[\s\-_./\\]+/g, '');
  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  const scored = [];

  for (const tag of tags) {
    let bestScore = 0;
    let matchedField = '';
    let matchedValue = '';

    const candidates = [
      ['code', tag.code, 1.0],
      ['displayName', tag.displayName, 0.9],
      ['ifcName', tag.ifcName, 0.85],
      ['category', tag.category, 0.8],
      ['module', tag.module, 0.75],
      ['discipline', tag.discipline, 0.75],
      ['pbs', tag.pbs, 0.75],
      ['status', tag.status, 0.75]
    ];

    for (const [field, val, weight] of candidates) {
      if (!val) continue;
      const vStr = String(val);
      const vNorm = normalizeHomoglyphs(vStr).toLowerCase().replace(/ё/g, 'е');
      const vCompact = compactKey(vStr);

      let s = 0;
      if (vCompact === qCompact) s = 1.0;
      else if (vNorm.includes(qNorm) || (qCompact.length >= 2 && vCompact.includes(qCompact))) s = 0.88;
      else if (qTranslit.length >= 3 && transliterateRu(vStr).replace(/[\s\-_./\\]+/g, '').includes(qTranslit)) s = 0.78;
      else {
        const tri = trigramSimilarity(qCompact, vCompact);
        if (tri >= 0.42) s = Math.max(s, tri * 0.82);
        if (tokens.length) {
          const words = vNorm.split(/[\s\-_./\\]+/).filter((w) => w.length >= 2);
          let tokenHits = 0;
          for (const tk of tokens) {
            const maxD = tk.length >= 5 ? 2 : 1;
            if (words.some((w) => w.includes(tk) || levenshtein(tk, w, maxD) <= maxD)) tokenHits++;
          }
          if (tokenHits === tokens.length) s = Math.max(s, 0.72);
          else if (tokenHits > 0) s = Math.max(s, (tokenHits / tokens.length) * 0.55);
        }
      }

      const finalScore = s * weight;
      if (finalScore > bestScore) {
        bestScore = finalScore;
        matchedField = field;
        matchedValue = vStr;
      }
    }

    if (bestScore >= 0.36) {
      scored.push({ code: tag.code, score: Number(bestScore.toFixed(3)), field: matchedField, value: matchedValue });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code, 'ru'));
  return scored.slice(0, limit);
}
