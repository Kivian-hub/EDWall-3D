// OCR only. The original PDF and catalog identifiers never change.
const glyphs = Object.freeze({
  А:"A",Б:"B",В:"B",Г:"G",Д:"D",Е:"E",Ё:"E",Ж:"ZH",З:"Z",И:"I",Й:"Y",К:"K",
  Л:"L",М:"M",Н:"H",О:"O",П:"P",Р:"P",С:"C",Т:"T",У:"Y",Ф:"F",Х:"X",Ц:"TS",
  Ч:"CH",Ш:"SH",Щ:"SHCH",Ъ:"",Ы:"Y",Ь:"",Э:"E",Ю:"YU",Я:"YA",І:"I",Ї:"I",Є:"E",
  Ґ:"G",Ў:"Y",Ј:"J",Ѕ:"S",Ә:"A",Ғ:"G",Қ:"K",Ң:"N",Ө:"O",Ұ:"U",Ү:"Y",Һ:"H"
});
export function latinTag(value) {
  return value.replace(/\p{Script=Cyrillic}/gu,c => {
    const upper = c.toUpperCase(), mapped = glyphs[upper];
    if (mapped === undefined) return c;
    return c === upper ? mapped : mapped.toLowerCase();
  });
}

// Keep prose readable. Index Latin candidates, or resolve an existing
// non-Latin model key only when its Latin spelling is unambiguous.
export function ocrIndex(tags) {
  const aliases = new Map();
  for (const {code} of tags) {
    const key = latinTag(code);
    if (!aliases.has(key) || code === key) aliases.set(key,code);
    else if (aliases.get(key) !== key && aliases.get(key) !== code) aliases.set(key,null);
  }
  return text => text.replace(/[\p{L}\p{N}]+(?:[_.:\/-]+[\p{L}\p{N}]+)*/gu,raw => {
    const key = latinTag(raw);
    if (aliases.has(key)) return aliases.get(key) || raw;
    return /[0-9]/.test(raw) ? key : raw;
  });
}
