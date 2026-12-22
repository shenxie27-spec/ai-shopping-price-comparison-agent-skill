import { normalizeText, round } from "./common.mjs";

const MARKETING_RE =
  /官方旗舰店|品牌旗舰店|官方直营|官方正品|正品保证|假一赔十|假一赔四|全国联保|官方授权|旗舰店|官方店|官方|自营|包邮|极速发货|次日达|秒杀|限时|抢购|热卖|爆款|新款|特价|特惠|优惠券|直播价|百亿补贴|补贴价|到手价|券后价|拍\d+件|买一送一|整箱装|整箱|家用装|家庭装/gi;
const META_BRACKET_RE = /[【\[（(][^【】\[\]（）()]{0,40}(?:图片|价格|品牌|评论|参数|评测|报价|怎么样|多少钱)(?:[^【】\[\]（）()]{0,30})[】\]）)]/g;

/** Clean a product title into a short provider keyword. */
export function cleanForSearch(title, maxLength = 48) {
  let s = normalizeText(title)
    .replace(META_BRACKET_RE, " ")
    .replace(/[【】\[\]（）(){}<>《》「」『』]/g, " ")
    .replace(/[，,。.;；:：!！?？\/\\|+—\-_~·•]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  s = s.replace(MARKETING_RE, " ").replace(/\s+/g, " ").trim();
  if (s.length > maxLength) s = s.slice(0, maxLength).trim();
  return s;
}

function normalizeForMatch(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[【】\[\]（）(){}<>《》「」『』，,。.;；:：!！?？\/\\|+—\-_~·•\s]/g, "")
    .replace(/官方旗舰店|品牌旗舰店|官方直营|官方正品|正品保证|旗舰店|官方店|官方|自营|包邮|秒杀|限时|抢购|热卖|爆款|新款|特价|特惠|百亿补贴|补贴价|到手价|券后价/g, "");
}

function bigrams(text) {
  if (text.length <= 2) return text ? [text] : [];
  const grams = [];
  for (let i = 0; i < text.length - 1; i += 1) grams.push(text.slice(i, i + 2));
  return grams;
}

/** Dice coefficient over character bigrams. Range: 0..1. */
export function titleSimilarity(a, b) {
  const x = normalizeForMatch(a);
  const y = normalizeForMatch(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const ga = bigrams(x);
  const gb = bigrams(y);
  const counts = new Map();
  for (const g of ga) counts.set(g, (counts.get(g) || 0) + 1);
  let overlap = 0;
  for (const g of gb) {
    const n = counts.get(g) || 0;
    if (n > 0) {
      overlap += 1;
      counts.set(g, n - 1);
    }
  }
  return round((2 * overlap) / (ga.length + gb.length), 4);
}

const SPEC_RE = /(\d+(?:\.\d+)?)\s*(层|抽|卷|包|片|瓶|袋|盒|支|条|件|个|只|罐|桶|套|组|双|枚|粒|张|提|kg|千克|公斤|gb|tb|g|克|斤|ml|毫升|l|升)/gi;

/**
 * Normalize common commerce units to machine-comparable tokens:
 * mass -> g:*, volume -> ml:*, storage -> gb:*, pack counts -> "抽:130" etc.
 */
export function extractSpecTokens(title) {
  const found = new Set();
  const text = normalizeText(title);
  let match;
  SPEC_RE.lastIndex = 0;
  while ((match = SPEC_RE.exec(text)) !== null) {
    const n = Number(match[1]);
    const unitRaw = match[2];
    const unit = unitRaw.toLowerCase();
    if (!Number.isFinite(n)) continue;
    let token = "";
    if (unit === "kg" || unit === "千克" || unit === "公斤") token = `g:${Math.round(n * 1000)}`;
    else if (unit === "g" || unit === "克") token = `g:${Math.round(n)}`;
    else if (unit === "斤") token = `g:${Math.round(n * 500)}`;
    else if (unit === "ml" || unit === "毫升") token = `ml:${Math.round(n)}`;
    else if (unit === "l" || unit === "升") token = `ml:${Math.round(n * 1000)}`;
    else if (unit === "gb" || unit === "tb") token = `${unit}:${n}`;
    else token = `${unitRaw}:${n}`;
    found.add(token);
  }
  return [...found].sort();
}

const CATEGORY_HEADS = [
  "抽纸",
  "纸巾",
  "卫生纸",
  "面巾纸",
  "餐巾纸",
  "卷纸",
  "手帕纸",
  "湿巾",
  "柔纸巾",
  "乳霜纸",
  "云柔巾",
  "厨房纸巾",
  "纯牛奶",
  "牛奶",
  "酸奶",
  "乳饮料",
  "手机",
  "智能手机",
  "垃圾袋",
  "保鲜袋",
  "保鲜膜",
  "洗衣液",
  "洗衣凝珠",
  "洗发水",
  "沐浴露",
  "牙膏",
  "牙刷",
  "纸尿裤",
  "卫生巾",
  "零食",
  "饼干",
  "面包",
  "吐司",
  "大米",
  "食用油",
  "猫粮",
  "狗粮",
].sort((a, b) => b.length - a.length);

/** Best-effort brand/series prefix of a title, e.g. "维达细韧抽纸…" -> "维达细韧". */
function brandHint(title) {
  const s = cleanForSearch(title, 300).replace(/\s+/g, "").toLowerCase();
  if (!s) return "";
  let cut = -1;
  for (const head of CATEGORY_HEADS) {
    const idx = s.indexOf(head);
    if (idx >= 2 && (cut < 0 || idx < cut)) cut = idx;
  }
  if (cut >= 2) return s.slice(0, cut);
  const first = s.split(/\s+/).find((part) => part.length >= 2);
  return first ? first.slice(0, 12) : "";
}

/** "match" | "conflict" | "unknown" — prevents 清风抽纸 from matching 维达抽纸. */
export function brandCompatibility(referenceTitle, candidateTitle, candidateBrand = "") {
  const ref = normalizeForMatch(referenceTitle);
  const refHint = brandHint(referenceTitle);
  const candHint = brandHint(candidateTitle);
  if (candHint) {
    // PDD 的 brand_name 常是 "Vinda/维达" 这种中英文别名，逐个看是否出现在参考标题。
    if (candidateBrand) {
      const aliases = String(candidateBrand)
        .split(/[\/|｜,，]/)
        .map((x) => normalizeForMatch(x))
        .filter((x) => x.length >= 2);
      if (aliases.some((x) => ref.includes(x))) return "match";
    }
    if (refHint) {
      if (candHint.includes(refHint) || refHint.includes(candHint)) return "match";
      // 「维达（Vinda）」清洗后会变成「维达vinda」，不能要求整个串相等：
      // 中英文别名任一个出现在对方前缀里就算品牌一致。
      const aliases = (hint) => (hint.match(/[a-z0-9]+|[\u4e00-\u9fff]+/gi) || []).filter((x) => x.length >= 2);
      const refAliases = aliases(refHint);
      const candAliases = aliases(candHint);
      if (
        refAliases.some((x) => candHint.includes(x)) ||
        candAliases.some((x) => refHint.includes(x))
      ) {
        return "match";
      }
      return "conflict";
    }
  }
  if (candidateBrand) {
    const aliases = String(candidateBrand)
      .split(/[\/|｜,，]/)
      .map((x) => normalizeForMatch(x))
      .filter((x) => x.length >= 2);
    if (aliases.some((x) => ref.includes(x))) return "match";
  }
  return "unknown";
}

function specTokenToText(token) {
  const [unit, n] = String(token).split(":");
  if (unit === "g") return `${n}g`;
  if (unit === "ml") return `${n}ml`;
  if (unit === "gb" || unit === "tb") return `${n}${unit.toUpperCase()}`;
  return `${n}${unit}`;
}

/**
 * Keywords for same-item search, from most specific to broader fallback:
 * full cleaned title -> brand + category + spec -> brand + category.
 */
export function buildSameKeywords(title) {
  const full = cleanForSearch(title, 54) || String(title || "").trim().slice(0, 54);
  if (!full) return [];
  const variants = [full];
  const hint = brandHint(title);
  const brand = (hint.replace(/[a-z0-9]+/g, "") || hint).slice(0, 12);
  const compact = cleanForSearch(title, 300).replace(/\s+/g, "");
  let category = "";
  let earliest = Infinity;
  for (const head of CATEGORY_HEADS) {
    const idx = compact.indexOf(head);
    if (idx >= 0 && idx < earliest) {
      earliest = idx;
      category = head;
    }
  }
  const specText = extractSpecTokens(title).slice(0, 4).map(specTokenToText).join(" ");
  for (const candidate of [
    [brand, category, specText].filter(Boolean).join(" "),
    [brand, category].filter(Boolean).join(" "),
  ]) {
    const q = candidate.replace(/\s+/g, " ").trim();
    if (q && q !== full && q.length >= 2 && !variants.includes(q)) variants.push(q);
  }
  return variants.slice(0, 3);
}
