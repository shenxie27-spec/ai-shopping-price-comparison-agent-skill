export interface CategoryDef {
  category: string;
  label: string;
  keywords: string[];
}

/** 品类配件/周边黑名单：命中标题则排除出比价（如搜「小米14」不推钢化膜）。 */
const CATEGORY_ACCESSORY_PATTERNS: Record<string, RegExp> = {
  phone: /适用|手机壳|保护壳|手机膜|钢化膜|贴膜|保护膜|保护套|手机套|数据线|充电器|充电线|耳机|支架|车载|挂绳|防窥|镜头膜|防尘塞|防尘|尾插|卡托|取卡针|后盖|中框|电池|屏幕总成|总成|airpods|蓝牙|无线充/,
  bread: /模具|烤箱|包装袋|包装盒|托盘|礼盒|玩具|仿真|薯片|薯条|零食/,
  tissue: /纸巾盒|抽纸盒|收纳盒|挂架|挂钩|湿巾/,
  milk: /奶锅|模具|收纳|奶瓶|水杯|保温杯/,
};

/** 新增品类只需追加一条黑名单，比价口径自动生效。 */
export function isCategoryAccessory(title: string, category: string): boolean {
  const pattern = CATEGORY_ACCESSORY_PATTERNS[category];
  return Boolean(pattern && pattern.test(title));
}

/** 品类相关性关键词：过滤掉平台搜索返回的完全无关商品。 */
const CATEGORY_RELEVANCE_PATTERNS: Record<string, RegExp> = {
  phone: /手机|phone|smartphone|5g|mate|iphone|redmi/i,
  tissue: /纸|巾|抽|卷/i,
  bread: /面包|吐司|欧包|蛋糕|土司/i,
  milk: /奶|乳|牛/i,
};

/** 判断商品标题是否与查询品类相关（未知品类不拦截）。 */
export function isCategoryRelevant(title: string, category: string): boolean {
  const pattern = CATEGORY_RELEVANCE_PATTERNS[category];
  return !pattern || pattern.test(title);
}

/** 品类词表：新增品类只需追加一条，比价口径自动生效。 */
export const CATEGORIES: CategoryDef[] = [
  { category: "tissue", label: "纸巾", keywords: ["纸巾", "抽纸", "卷纸", "卫生纸", "面巾纸", "手帕纸"] },
  { category: "bread", label: "面包", keywords: ["面包", "吐司", "土司"] },
  { category: "milk", label: "牛奶", keywords: ["牛奶", "纯牛奶", "鲜奶"] },
  { category: "phone", label: "手机", keywords: ["手机"] },
];

export function detectCategory(text: string): CategoryDef | undefined {
  return CATEGORIES.find((def) => def.keywords.some((kw) => text.includes(kw)));
}

const BRANDS: { brand: string; aliases: string[] }[] = [
  { brand: "维达", aliases: ["维达"] },
  { brand: "心相印", aliases: ["心相印"] },
  { brand: "清风", aliases: ["清风"] },
  { brand: "洁柔", aliases: ["洁柔"] },
  { brand: "植护", aliases: ["植护"] },
  { brand: "桃李", aliases: ["桃李"] },
  { brand: "盼盼", aliases: ["盼盼"] },
  { brand: "曼可顿", aliases: ["曼可顿"] },
  { brand: "达利园", aliases: ["达利园"] },
  { brand: "蒙牛", aliases: ["蒙牛"] },
  { brand: "伊利", aliases: ["伊利"] },
  { brand: "小米", aliases: ["小米", "xiaomi"] },
  { brand: "华为", aliases: ["华为", "huawei"] },
  { brand: "苹果", aliases: ["苹果", "apple", "iPhone"] },
];

export function extractBrand(title: string): string {
  const lower = title.toLowerCase();
  const hit = BRANDS.find((b) => b.aliases.some((alias) => lower.includes(alias.toLowerCase())));
  return hit?.brand ?? "";
}

const MODEL_PATTERNS: { brand: string; regex: RegExp }[] = [
  {
    brand: "小米",
    regex: /小米\s*(?:[（(]?\s*MI\s*[)）]?\s*|xiaomi\s*|miui[\/]?\s*|手机\s*)?(\d{1,2}(?:pro|ultra|s)?[\w+]*)/i,
  },
  { brand: "华为", regex: /(?:华为|huawei)\s*(?:mate\s*)?(\d{1,2}(?:pro|ultra|rs)?[\w+]*)/i },
  { brand: "华为", regex: /mate\s*(\d{1,2}(?:pro|ultra|rs)?[\w+]*)/i },
  { brand: "苹果", regex: /(?:iphone|苹果)\s*(\d{1,2}(?:\s?pro|\s?max|\s?plus)?)/i },
];

export function extractModel(title: string, brand: string): string {
  const lower = title.toLowerCase();
  const hit = MODEL_PATTERNS.find((p) => p.brand === brand || lower.includes(p.brand.toLowerCase()));
  if (hit) {
    const m = title.match(hit.regex);
    if (m) return `${brand} ${m[1].trim()}`;
  }
  return "";
}

export interface ParsedSpec {
  canonical: string;
  group: string;
}

function bucket(value: number, step: number): number {
  return Math.round(value / step) * step;
}

const WEIGHT_RE = /(\d+(?:\.\d+)?)\s*(kg|千克|g|克|斤)/i;
const VOLUME_RE = /(\d+(?:\.\d+)?)\s*(ml|毫升|l|升)/i;
const STORAGE_RE = /(\d+)\s*g[b字]?/i;

/**
 * 泛商品比价口径：同品类 + 同规格。
 * 规格归一化规则：
 * - 纸巾：层数 + 数量 + 单位（卷/抽/包/片）
 * - 食品：统一换算为克
 * - 饮品：统一换算为毫升
 * - 数码：存储容量
 */
export function parseSpec(spec: string, category: string): ParsedSpec {
  const clean = spec.replace(/\s+/g, "");
  if (category === "tissue") {
    const layers = clean.match(/(\d+)\s*层/)?.[1] ?? "";
    const rolls = clean.match(/(\d+)\s*卷/)?.[1];
    if (rolls) {
      return { canonical: `${layers}层${rolls}卷`, group: `tissue:卷:${rolls}` };
    }
    const draws = clean.match(/(\d+)\s*抽/)?.[1];
    const packs = clean.match(/(\d+)\s*包/)?.[1] ?? "1";
    if (draws) {
      const total = Number(draws) * Number(packs);
      return { canonical: `${layers}层${total}抽`, group: `tissue:抽:${total}` };
    }
    const packsOnly = clean.match(/(\d+)\s*包/)?.[1];
    if (packsOnly) {
      return { canonical: `${packsOnly}包`, group: `tissue:包:${packsOnly}` };
    }
  }
  const weight = clean.match(WEIGHT_RE);
  if (weight) {
    let grams = Number(weight[1]);
    const unit = weight[2].toLowerCase();
    if (unit === "kg" || unit === "千克") grams *= 1000;
    else if (unit === "斤") grams *= 500;
    return { canonical: `${Math.round(grams)}g`, group: `weight:${bucket(grams, 100)}` };
  }
  const volume = clean.match(VOLUME_RE);
  if (volume) {
    let ml = Number(volume[1]);
    const unit = volume[2].toLowerCase();
    if (unit === "l" || unit === "升") ml *= 1000;
    return { canonical: `${Math.round(ml)}ml`, group: `volume:${bucket(ml, 100)}` };
  }
  const storage = clean.match(STORAGE_RE);
  if (storage) {
    return { canonical: `${storage[1]}G`, group: `storage:${storage[1]}` };
  }
  if (category) {
    return { canonical: clean || "默认规格", group: `raw:${category}:default` };
  }
  return { canonical: clean || "默认规格", group: "raw:default" };
}

/**
 * 同款判定键：
 * - 品牌 + 型号都在 → 按型号比对（精确同款）
 * - 否则 → 同品类 + 同规格（泛商品口径）
 */
export function compareKey(p: { brand: string; model: string; category: string; spec: string }): string {
  if (p.brand && p.model) {
    return `m:${p.brand}|${p.model}`;
  }
  const parsed = parseSpec(p.spec, p.category);
  return `c:${p.category}|${parsed.group}`;
}

export function extractSpecHints(text: string): string[] {
  const hints: string[] = [];
  for (const re of [WEIGHT_RE, VOLUME_RE, STORAGE_RE, /(\d+\s*层)/, /(\d+\s*卷)/, /(\d+\s*抽)/]) {
    const m = text.match(re);
    if (m) hints.push(m[0]);
  }
  return hints.slice(0, 3);
}
