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
