import type { PlatformRegistry } from "../platforms/registry.js";
import type { PlatformKey, Product } from "../platforms/types.js";
import type { Intent } from "./llm.js";
import {
  compareKey,
  detectCategory,
  extractBrand,
  extractModel,
  isCategoryAccessory,
  isCategoryRelevant,
} from "./normalize.js";

export interface PickedOption {
  product: Product;
  score: number;
}

export interface PlatformWinner {
  platform: PlatformKey;
  label: string;
  product: Product;
  score: number;
  shortlisted: Product[];
}

export interface CompareResult {
  query: string;
  category?: string;
  matchMode: "exact-model" | "category-spec" | "keyword" | "link";
  winners: PlatformWinner[];
  best: { platform: PlatformKey; label: string; product: Product } | null;
  summary: string;
}

/** 每平台最多进入评分环节的候选数（按评价数量取前五）。 */
export const TOP_N_PER_PLATFORM = 5;

/**
 * 综合评分：评价数为主、销量/佣金为辅，价格轻微加权。
 * 权重集中在评价数，保证“最靠谱”优先于“最便宜”。
 */
export function scoreProduct(product: Product): number {
  const reviewScore = Math.log10(product.reviewCount + 1) * 30;
  const salesScore = Math.log10(product.salesCount + 1) * 5;
  const commissionScore = product.commissionYuan * 2;
  const pricePenalty = product.priceYuan * 0.1;
  return reviewScore + salesScore + commissionScore - pricePenalty;
}

function enrichProduct(product: Product): Product {
  const rawBrand = product.brand || extractBrand(product.title);
  const brand = rawBrand.replace(/[（(][^（）()]*[）)]/g, "").trim();
  const model =
    product.model ||
    extractModel(product.title, brand) ||
    extractModel(product.title, rawBrand);
  return { ...product, brand, model };
}

function shortlistAndPick(
  products: Product[],
  platform: PlatformKey,
  label: string,
  requireTrusted = true,
): PlatformWinner | null {
  const trusted = products.filter(
    (p) => p.priceYuan > 0 && (!requireTrusted || p.trusted),
  );
  if (trusted.length === 0) return null;
  const byReviews = [...trusted].sort((a, b) => b.reviewCount - a.reviewCount);
  const shortlisted = byReviews.slice(0, TOP_N_PER_PLATFORM);
  const scored = shortlisted.map((p) => ({ p, s: scoreProduct(p) }));
  scored.sort((a, b) => b.s - a.s);
  const picked = scored[0];
  return { platform, label, product: picked.p, score: picked.s, shortlisted };
}

function groupKey(p: Product): string {
  return compareKey(enrichProduct(p));
}

export interface CompareOptions {
  platforms: PlatformKey[];
  registry: PlatformRegistry;
  intent: Intent;
}

/** 跨平台比价主流程。 */
export async function compareProducts(opts: CompareOptions): Promise<CompareResult> {
  const { platforms, registry, intent } = opts;
  const query = intent.text;
  const selected = intent.platformFilter.length > 0
    ? platforms.filter((p) => intent.platformFilter.includes(p))
    : platforms;
  const active = selected.length > 0 ? selected : platforms;

  // 1) 链接模式：解析 + 转链
  if (intent.isLink && intent.linkUrl) {
    const winners: PlatformWinner[] = [];
    for (const key of active) {
      const adapter = registry.get(key);
      const parsed = await adapter.parseAndMatch(intent.linkUrl);
      if (!parsed) continue;
      const product: Product = {
        externalId: parsed.goodsId,
        title: parsed.title || query,
        brand: extractBrand(parsed.title ?? ""),
        model: "",
        category: intent.category ?? "",
        spec: "",
        priceYuan: parsed.priceYuan ?? 0,
        originalPriceYuan: parsed.priceYuan ?? 0,
        couponYuan: 0,
        commissionRatePct: 0,
        commissionYuan: 0,
        reviewCount: 0,
        salesCount: 0,
        shopName: "",
        shopType: "",
        trusted: true,
        imageUrl: "",
        itemUrl: "",
        shortUrl: "",
        raw: {},
      };
      try {
        const converted = await adapter.convert({ goodsId: parsed.goodsId, title: parsed.title || query });
        if (converted.shortUrl) product.shortUrl = converted.shortUrl;
      } catch {
        // 单个平台转链失败不阻断链接比价
      }
      winners.push({ platform: key, label: adapter.label, product, score: 0, shortlisted: [product] });
    }
    return finalize(query, intent.category, "link", winners);
  }

  // 2) 关键词模式：并行搜索各平台，降低整体耗时
  const perPlatform: { key: PlatformKey; label: string; products: Product[] }[] = [];
  const searchIssues: string[] = [];
  const queryCategory = intent.category ?? detectCategory(query)?.category ?? "";
  const settled = await Promise.allSettled(
    active.map(async (key) => {
      const adapter = registry.get(key);
      const search = () =>
        adapter.search({
          keyWords: query,
          category: intent.category,
          specHints: intent.specHints,
          pageSize: 50,
        });
      try {
        return { key, label: adapter.label, result: await search() };
      } catch {
        // 网络/超时类错误重试一次，降低偶发失败率
        try {
          return { key, label: adapter.label, result: await search() };
        } catch (retryErr) {
          const message = retryErr instanceof Error ? retryErr.message : "搜索失败";
          throw new Error(`${adapter.label}：${message}`);
        }
      }
    }),
  );
  for (const item of settled) {
    if (item.status === "rejected") {
      searchIssues.push(item.reason instanceof Error ? item.reason.message : "搜索失败");
      continue;
    }
    const { key, label, result } = item.value;
    perPlatform.push({
      key,
      label,
      products: result
        .filter((p) => !isCategoryAccessory(p.title, queryCategory))
        .filter((p) => isCategoryRelevant(p.title, queryCategory))
        .map((p) => enrichProduct({ ...p, category: queryCategory || p.category })),
    });
  }

  // 3) 分组：同型号优先；泛商品按同品类同规格分组
  const groups = new Map<string, { key: string; products: Product[]; modelMatch: boolean }>();
  for (const { products } of perPlatform) {
    for (const product of products) {
      const key = groupKey(product);
      const entry = groups.get(key) ?? { key, products: [], modelMatch: key.startsWith("m:") };
      entry.products.push(product);
      groups.set(key, entry);
    }
  }
  const groupEntries = Array.from(groups.values()).sort(
    (a, b) => totalReviews(b.products) - totalReviews(a.products),
  );
  const primary =
    groupEntries.find((g) => g.modelMatch) ??
    groupEntries.find((g) => g.products.some((p) => p.trusted)) ??
    groupEntries[0];
  const queryBrand = extractBrand(query);
  const queryModel = extractModel(query, queryBrand);
  const queryModelKey = queryBrand && queryModel ? `m:${queryBrand}|${queryModel}` : "";
  const exactMatches = queryModelKey
    ? perPlatform.flatMap(({ products }) => products).filter((p) => groupKey(p) === queryModelKey)
    : [];
  const useExact = exactMatches.length > 0;

  const matchMode: CompareResult["matchMode"] = useExact || primary?.modelMatch
    ? "exact-model"
    : intent.category
      ? "category-spec"
      : "keyword";
  const primaryCategory = intent.category ?? detectCategory(query)?.category;

  // 4) 每平台在主流分组内取评价数 TOP5，再按综合评分选 1 个
  const winners: PlatformWinner[] = [];
  for (const { key, label, products } of perPlatform) {
    let candidate: PlatformWinner | null = null;
    if (useExact) {
      const inExact = products.filter((p) => groupKey(p) === queryModelKey);
      candidate = shortlistAndPick(inExact, key, label, inExact.some((p) => p.trusted));
    } else if (primary?.modelMatch) {
      candidate = shortlistAndPick(
        products.filter((p) => groupKey(p) === primary.key),
        key,
        label,
      );
    } else {
      candidate = shortlistAndPick(products, key, label);
    }
    if (candidate) winners.push(candidate);
  }

  return finalize(query, primaryCategory, matchMode, winners, searchIssues);
}

function totalReviews(products: Product[]): number {
  return products.reduce((sum, p) => sum + p.reviewCount, 0);
}

function storeTypeLabel(shopType: string): string {
  if (shopType === "self-run") return "自营";
  if (shopType === "flagship") return "品牌旗舰店";
  if (shopType === "tmall") return "天猫旗舰店";
  return "店铺";
}

function finalize(
  query: string,
  category: string | undefined,
  matchMode: CompareResult["matchMode"],
  winners: PlatformWinner[],
  issues: string[] = [],
): CompareResult {
  const sorted = [...winners].sort((a, b) => a.product.priceYuan - b.product.priceYuan || b.score - a.score);
  const best = sorted.length > 0
    ? { platform: sorted[0].platform, label: sorted[0].label, product: sorted[0].product }
    : null;
  const parts = sorted.map(
    (w) => `${w.label}·${storeTypeLabel(w.product.shopType)}：${w.product.title} 券后 ¥${w.product.priceYuan.toFixed(2)}`,
  );
  const issueNote = issues.length > 0 ? `（部分平台暂不可用：${issues.join("；")}）` : "";
  const summary = best
    ? `已为你比价 ${sorted.length} 个平台，${parts.join("；")}。当前最低价来自${best.label}，券后 ¥${best.product.priceYuan.toFixed(2)}。${issueNote}`
    : issues.length > 0
      ? `暂时无法完成比价：${issues.join("；")}。请先完成对应平台的官方授权，或稍后重试。`
      : "没有找到符合条件的靠谱商品，请换个关键词试试。";
  return { query, category, matchMode, winners: sorted, best, summary };
}

