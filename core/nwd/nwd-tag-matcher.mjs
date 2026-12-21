import { extractTokenCandidates, normalizeKey } from '../catalog/tag-linker.mjs';
import { exactTagKey } from '../catalog/tag-identity.mjs';
const codeOptions = { homoglyphs: false };
const reviewLimit = 12;
const tagFields = new Set(['tag', 'tag number', 'equipment tag', 'тег', 'обозначение', 'код', 'позиция', 'позиционное обозначение']);

export function nwdIdentityProperty({ group = '', name = '' }) {
  const label = name.trim().toLowerCase();
  return tagFields.has(label) || (group.trim().toLowerCase() === 'pdms' && label === 'id');
}

export function nwdPropertyCodeKey(value) {
  if (typeof value !== 'string' && !Number.isFinite(value)) return '';
  return exactTagKey(String(value));
}

function nameTokens(name, key) {
  return /\d/.test(key) && /\s/.test(name.trim()) ? extractTokenCandidates(name, codeOptions) : [];
}

export function nwdCodeMatchQuality(code, name) {
  const key = normalizeKey(code, codeOptions);
  if (!key) return;
  const nameKey = normalizeKey(name, codeOptions);
  if (key === nameKey) {
    const exactCode = exactTagKey(code), exactName = exactTagKey(name);
    if (exactName === exactCode) return 0;
    if (exactName === '/' + exactCode || exactName === '/-' + exactCode) return 1;
    return 2;
  }
  if (nameTokens(name, nameKey).includes(key)) return 2;
}

export function nwdTagMatcher(codes) {
  const exact = new Map();
  const targets = [];
  for (const code of new Set(codes)) {
    const key = normalizeKey(code, codeOptions);
    if (!key) continue;
    const target = { code, score: Infinity, count: 0, candidates: [] };
    targets.push(target);
    if (!exact.has(key)) exact.set(key, []);
    exact.get(key).push(target);
  }
  function visit(name, getCandidate) {
    const key = normalizeKey(name, codeOptions);
    if (!key) return;
    let candidate;
    function record(target, score, safe) {
      if (score > target.score) return;
      if (score < target.score) {
        target.score = score;
        target.count = 0;
        target.candidates = [];
      }
      target.count++;
      if (target.candidates.length < reviewLimit) {
        candidate ??= getCandidate();
        target.candidates.push({ ...candidate, safe });
      }
    }
    const sameKey = exact.get(key);
    if (sameKey) {
      for (const target of sameKey) {
        const score = nwdCodeMatchQuality(target.code, name);
        record(target, score, score < 2);
      }
    }
    for (const token of nameTokens(name, key)) {
      if (token !== key) for (const target of exact.get(token) ?? []) record(target, 2, false);
    }
  }
  return {
    visit,
    matches: () => targets.filter(({ count }) => count).map(({ code, score, count, candidates }) => ({ code, score, count, candidates }))
  };
}

export function mergeNwdTagMatches(before, after) {
  if (!before) return after;
  // An exact name is decisive. Prefix and exact tag properties must agree.
  const priority = match => match.score === 0 ? 0 : match.candidates.some(ref => ref.safe) ? 1 : 2;
  const first = priority(before), second = priority(after);
  if (first !== second) return first < second ? before : after;

  const choices = new Map();
  let count = before.count + after.count;
  for (const ref of [...before.candidates, ...after.candidates]) {
    const key = JSON.stringify([ref.model, ref.revision, ref.id]);
    const previous = choices.get(key);
    if (previous) count--;
    if (!previous || (!previous.safe && ref.safe) || (ref.safe && ref.property)) choices.set(key, ref);
  }
  const candidates = [...choices.values()];
  return { code: before.code, score: Math.min(before.score, after.score), count,
    candidates: candidates.some(ref => !ref.property) ? candidates.slice(0, reviewLimit) : candidates };
}
