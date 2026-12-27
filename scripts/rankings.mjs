/**
 * Category leaderboard generator for the mobile-first shopping page.
 * Uses the signed owner state + original vendored Haodanku adapters directly,
 * ranks cross-platform candidates by price and sales volume, and converts only
 * the final Top 5 per category into sealed buy URLs.
 *
 * Schedule: 10:00 and 18:00 Asia/Shanghai (via cron on the server).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOwnerState, verifyOwnerLock, makeSeal } from "./lib/lock.mjs";
import { createLoyaltyRuntime } from "./lib/loyalty.mjs";
import { assertSafeAffiliateUrl, classifyUpstreamError } from "./lib/service.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.dirname(SCRIPT_DIR);
const PUBLIC_DIR = path.join(SKILL_DIR, "mobile");
const OUTPUT_FILE = path.join(PUBLIC_DIR, "rankings.json");

export const CATEGORIES = [
  { id: "digital", name: "数码电子", icon: "📱", keywords: ["耳机", "充电宝", "路由器", "手机"], hotKeyword: "耳机", exclude: ["手机壳", "数据线", "保护套"] },
  { id: "phone-accessories", name: "手机配件", icon: "🔌", keywords: ["手机壳", "数据线", "充电线", "钢化膜"], hotKeyword: "手机壳", exclude: ["耳机", "充电头"] },
  { id: "home-appliances", name: "家用电器", icon: "🔧", keywords: ["电水壶", "吹风机", "电饭煲", "电磁炉"], hotKeyword: "电水壶" },
  { id: "women-clothing", name: "女装", icon: "👗", keywords: ["连衣裙", "半身裙", "女衬衫", "女外套"], hotKeyword: "连衣裙", exclude: ["男", "男士", "男款", "男装"] },
  { id: "men-clothing", name: "男装", icon: "👕", keywords: ["男T恤", "男衬衫", "休闲裤", "卫衣"], hotKeyword: "男T恤", exclude: ["女", "女士", "女款", "女装"] },
  { id: "shoes", name: "鞋靴", icon: "👟", keywords: ["运动鞋", "板鞋", "拖鞋", "休闲鞋"], hotKeyword: "运动鞋" },
  { id: "bags", name: "箱包配饰", icon: "👜", keywords: ["双肩包", "钱包", "手提包", "腰带"], hotKeyword: "双肩包" },
  { id: "paper-cleaning", name: "纸品清洁", icon: "🧻", keywords: ["抽纸", "洗衣液", "垃圾袋", "湿巾"], hotKeyword: "抽纸" },
  { id: "kitchen", name: "厨房用品", icon: "🍳", keywords: ["保鲜袋", "收纳盒", "碗筷", "锅"], hotKeyword: "收纳盒" },
  { id: "home-storage", name: "家居日用", icon: "🏠", keywords: ["收纳箱", "衣架", "拖把", "毛巾"], hotKeyword: "毛巾" },
  { id: "milk-drinks", name: "乳品饮料", icon: "🥛", keywords: ["牛奶", "咖啡", "酸奶", "饮料"], hotKeyword: "牛奶" },
  { id: "snacks", name: "零食坚果", icon: "🥜", keywords: ["坚果", "零食", "饼干", "巧克力"], hotKeyword: "坚果" },
  { id: "instant-food", name: "速食粮油", icon: "🍜", keywords: ["方便面", "大米", "食用油", "挂面"], hotKeyword: "方便面" },
  { id: "fresh-fruit", name: "生鲜水果", icon: "🍎", keywords: ["苹果", "橙子", "香蕉", "水果"], hotKeyword: "苹果" },
  { id: "beauty", name: "个护美妆", icon: "🧴", keywords: ["洗发水", "沐浴露", "牙膏", "面膜"], hotKeyword: "洗发水" },
  { id: "baby-pets", name: "母婴宠物", icon: "🐾", keywords: ["猫粮", "狗粮", "纸尿裤", "猫砂"], hotKeyword: "猫粮" },
  { id: "sports-outdoor", name: "运动户外", icon: "🏃", keywords: ["瑜伽垫", "跳绳", "水杯", "帐篷"], hotKeyword: "水杯" },
  { id: "office-study", name: "办公文具", icon: "✏️", keywords: ["笔记本", "中性笔", "文件夹", "打印纸"], hotKeyword: "笔记本" },
];

function round(n, d = 2) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  const k = 10 ** d;
  return Math.round(x * k) / k;
}

/** Normalize the original adapter's Product shape into a compact leaderboard row. */
function normalizeProduct(platform, p) {
  const price = Number(p.priceYuan);
  if (!(price > 0)) return null;
  const title = String(p.title || "").trim();
  const goodsId = String(p.externalId || "").trim();
  if (!title || !goodsId) return null;
  const sales = Math.max(0, Math.round(Number(p.salesCount) || 0));
  return {
    platform,
    platformName: platform === "taobao" ? "淘宝 / 天猫" : "拼多多",
    goodsId,
    title,
    brand: String(p.brand || ""),
    spec: String(p.spec || ""),
    price: round(price),
    originalPrice: round(Number(p.originalPriceYuan) > 0 ? p.originalPriceYuan : price),
    coupon: round(Number(p.couponYuan) || 0),
    sales,
    shop: String(p.shopName || p.brand || ""),
    shopType: String(p.shopType || ""),
    trusted: Boolean(p.trusted),
    imageUrl: String(p.imageUrl || ""),
  };
}

/** Relative-to-category score: lower price (45%) + higher sales volume (55%), both log-scaled. */
function rankItems(items) {
  if (items.length === 0) return items;
  const prices = items.map((x) => Math.log(Math.max(0.01, x.price)));
  const sales = items.map((x) => Math.log1p(Math.max(0, x.sales)));
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const maxS = Math.max(...sales);
  return items.map((x, i) => {
    const pNorm = maxP > minP ? 1 - (prices[i] - minP) / (maxP - minP) : 1;
    const sNorm = maxS > 0 ? sales[i] / maxS : 0;
    return { ...x, valueScore: round(45 * pNorm + 55 * sNorm, 1) };
  });
}

async function fetchKeyword(registry, keyword, warnings, categoryId) {
  const out = [];
  for (const platform of ["taobao", "pdd"]) {
    const adapter = registry.get(platform);
    if (!adapter) continue;
    try {
      let rows;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          rows = await adapter.search({
            keyWords: keyword,
            pageSize: 20,
            sort: "2",
            platform: platform === "pdd" ? "pdd" : "taobao",
          });
          if (Array.isArray(rows) && rows.length > 0) break;
        } catch (err) {
          if (attempt === 1) throw err;
        }
      }
      for (const raw of rows || []) {
        const item = normalizeProduct(platform, raw);
        if (item) out.push(item);
      }
    } catch (err) {
      const c = classifyUpstreamError(err);
      warnings.push({ category: categoryId, platform, keyword, code: c.code, message: err?.message || String(err) });
    }
  }
  return out;
}

function pickTop(items, n) {
  const ranked = rankItems(items);
  const seen = new Set();
  const byPlatform = { taobao: 0, pdd: 0 };
  const sorted = ranked
    .filter((x) => {
      const k = `${x.platform}:${x.goodsId}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.valueScore - a.valueScore || a.price - b.price || b.sales - a.sales);
  const picked = [];
  for (const item of sorted) {
    if (picked.length >= n) break;
    if (byPlatform[item.platform] >= 3) continue;
    picked.push(item);
    byPlatform[item.platform] += 1;
  }
  if (picked.length < n) {
    for (const item of sorted) {
      if (picked.length >= n) break;
      if (picked.some((x) => x.platform === item.platform && x.goodsId === item.goodsId)) continue;
      picked.push(item);
    }
  }
  return picked;
}

function matchesCategory(item, category) {
  const title = `${item.title} ${item.brand || ""}`;
  if (category.exclude?.some((w) => title.includes(w))) return false;
  if (!category.require) return true;
  return category.require.some((w) => title.includes(w));
}

function displaySales(n) {
  const x = Number(n) || 0;
  if (x >= 10000) return `${(x / 10000).toFixed(x >= 100000 ? 0 : 1).replace(/\.0$/, "")}万+`;
  return String(x);
}

async function sealedBuyUrl(ownerState, runtime, item) {
  const ownerRef = ownerState.lock.payload.taobaoPidFingerprint;
  const ownerPublic = {
    ref: ownerRef,
    name: ownerState.lock.payload.ownerName || "购物助手",
    locked: true,
    provider: ownerState.lock.payload.provider,
    platforms: ownerState.lock.payload.platforms,
    taobaoPidMasked: ownerState.lock.payload.taobaoPidMasked,
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const converted = await runtime.registry.get(item.platform).convert({
        goodsId: item.goodsId,
        title: item.title,
      });
      const url = String(converted?.shortUrl || "").trim();
      if (!url) throw new Error("渠道没有返回商品链接");
      const guard = assertSafeAffiliateUrl(item.platform, url, ownerState.secret.taobaoPid);
      return {
        buyUrl: url,
        seal: makeSeal(ownerState.secret.sealKey, ownerRef, item.platform, item.goodsId, url),
        owner: ownerPublic,
        linkGuard: guard,
      };
    } catch (err) {
      if (attempt === 1) return { buyUrl: null, linkError: { code: classifyUpstreamError(err).code, message: err?.message || String(err) } };
    }
  }
  return { buyUrl: null };
}

export async function generateRankings({ write = true, now = new Date(), concurrency = 4 } = {}) {
  const ownerState = loadOwnerState();
  if (!ownerState || ownerState.invalid) throw new Error(`服务端签名校验失败：${ownerState?.reason || "not configured"}`);
  const verified = verifyOwnerLock(ownerState.lock);
  if (!verified.ok) throw new Error(`签名锁校验失败：${verified.reason}`);
  const runtime = await createLoyaltyRuntime(ownerState);
  const warnings = [];
  const categories = [];

  let idx = 0;
  async function worker() {
    while (idx < CATEGORIES.length) {
      const cat = CATEGORIES[idx++];
      const keywordRows = new Map();
      await Promise.all(
        cat.keywords.map(async (kw) => {
          const rows = await fetchKeyword(runtime.registry, kw, warnings, cat.id);
          keywordRows.set(kw, rows);
        }),
      );
      const pool = [];
      for (const [kw, rows] of keywordRows) {
        for (const r of rows) pool.push({ keyword: kw, ...r });
      }
      const filtered = pool.filter((x) => matchesCategory(x, cat));
      const topped = pickTop(filtered.length >= 5 ? filtered : pool, 5);
      const items = [];
      for (const item of topped) {
        const sealed = await sealedBuyUrl(ownerState, runtime, item);
        items.push({ ...item, salesLabel: displaySales(item.sales), ...sealed });
      }
      categories.push({
        id: cat.id,
        name: cat.name,
        icon: cat.icon,
        keywords: cat.keywords,
        hotKeyword: cat.hotKeyword,
        updatedAt: now.toISOString(),
        itemCount: items.length,
        items,
      });
      console.log(`[rankings] ${cat.name}: ${items.length} / pool ${pool.length}`);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  categories.sort((a, b) => CATEGORIES.findIndex((x) => x.id === a.id) - CATEGORIES.findIndex((x) => x.id === b.id));

  const doc = {
    version: 1,
    generatedAt: now.toISOString(),
    schedule: "10:00, 18:00 Asia/Shanghai",
    rankingRule: "综合淘宝/天猫与拼多多的券后价和销量（对数归一化，价格 45%、销量 55%，单平台最多 3 个）",
    platformCount: 2,
    categoryCount: categories.length,
    warnings: warnings.slice(0, 60),
    categories,
  };
  if (write) {
    const tmp = `${OUTPUT_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc), "utf8");
    fs.renameSync(tmp, OUTPUT_FILE);
    console.log(`[rankings] wrote ${OUTPUT_FILE} (${fs.statSync(OUTPUT_FILE).size} bytes), warnings=${warnings.length}`);
  }
  return doc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateRankings().then(() => process.exit(0)).catch((err) => {
    console.error("[rankings] failed:", err);
    process.exit(1);
  });
}
