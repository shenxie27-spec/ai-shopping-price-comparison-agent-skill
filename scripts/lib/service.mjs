import { AsyncLocalStorage } from "node:async_hooks";
import {
  ALL_PLATFORMS,
  PLATFORM_NAMES,
  SkillError,
  normalizeText,
  orderPlatforms,
  round,
} from "./common.mjs";
import { checkSeal, makeSeal } from "./lock.mjs";
import { brandCompatibility, buildSameKeywords, cleanForSearch, titleSimilarity } from "./text.mjs";
import { extractFirstUrl, fetchProductPage, isShoppingHost, parseProductUrl } from "./url.mjs";

const MAX_LIMIT = 20;
const SHOP_LABEL = {
  "self-run": "自营",
  flagship: "品牌旗舰店",
  tmall: "天猫",
  "taobao-c": "淘宝店铺",
  "jd-pop": "京东POP店",
  "pdd-c": "拼多多店铺",
  "pdd-specialty": "拼多多专卖店",
  "pdd-franchise": "拼多多专营店",
};

function clampLimit(value, fallback = 5) {
  const n = Number(value ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_LIMIT, Math.max(1, Math.round(n)));
}

function storeLabel(shopType) {
  return SHOP_LABEL[shopType] || shopType || "店铺";
}

function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}

/** Errors thrown by the original adapters are plain Error(message). Classify for the CLI. */
export function classifyUpstreamError(err) {
  const message = errorText(err);
  if (/apikey|api\s*key|鉴权|验证失败/i.test(message)) return { code: "UPSTREAM_AUTH", message };
  if (/暂无权限|无权限|未开启|未授权|未开通|请前往.*auth/i.test(message)) {
    return { code: "UPSTREAM_REJECTED", message };
  }
  if (/fetch failed|timeout|timed out|超时|ECONN|socket/i.test(message)) {
    return { code: "UPSTREAM_NETWORK", message };
  }
  return { code: "UPSTREAM_ERROR", message };
}

function isNoResultError(err) {
  return /数据已获取完毕|暂无数据|没有找到|未找到相关|无数据/.test(errorText(err));
}

function canRequestBuyUrl(product) {
  return Number(product.commissionYuan) > 0 || Number(product.commissionRatePct) > 0;
}

/**
 * Link guard for the server-generated shopping URL:
 * only http(s), no embedded credentials, and any Taobao pid= must equal the
 * configured PID. JD/PDD use the account bound in the configured Haodanku account.
 */
export function assertSafeAffiliateUrl(platform, url, ownerPid) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new SkillError("LINK_INVALID", "商品链接不是有效 URL，已拒绝");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new SkillError("LINK_INVALID", "商品链接协议不安全，已拒绝");
  }
  if (u.username || u.password) throw new SkillError("LINK_INVALID", "商品链接包含可疑的用户名信息，已拒绝");
  let ownerPidMatched = null;
  if (platform === "taobao") {
    const pids = [];
    for (const [key, value] of u.searchParams) {
      if (key.toLowerCase() === "pid") pids.push(value);
    }
    for (const m of url.matchAll(/[?&]pid=([^&#]+)/gi)) {
      pids.push(decodeURIComponent(m[1]));
    }
    const unique = [...new Set(pids.filter(Boolean))];
    if (unique.length > 0) {
      if (unique.some((pid) => pid !== ownerPid)) {
        throw new SkillError("LINK_PID_MISMATCH", "转链结果里的 PID 与服务端配置不一致，已拒绝返回该链接");
      }
      ownerPidMatched = unique.every((pid) => pid === ownerPid);
    }
  }
  return {
    host: u.hostname,
    ownerPidMatched,
    basis: ownerPidMatched === true ? "url-pid-matched" : "provider-conversion-request",
  };
}

/** Map the original Product shape (loyalty-dapp/src/platforms/types.ts) to the skill's JSON. */
export function publicCandidate(platform, p) {
  return {
    platform,
    platformName: PLATFORM_NAMES[platform],
    goodsId: String(p.externalId ?? ""),
    title: p.title || "",
    brand: p.brand || "",
    model: p.model || "",
    category: p.category || "",
    spec: p.spec || "",
    price: round(p.priceYuan, 2),
    originalPrice: round(p.originalPriceYuan, 2),
    coupon: round(p.couponYuan, 2),
    shop: p.shopName || "",
    shopType: p.shopType || "",
    trusted: Boolean(p.trusted),
    sales: Math.round(Number(p.salesCount) || 0),
    reviewCount: Math.round(Number(p.reviewCount) || 0),
    imageUrl: p.imageUrl || "",
  };
}

/**
 * @param ownerState signed owner lock + secret
 * @param backend result of createLoyaltyRuntime() — original compare/scoring/normalize/adapter modules
 */
export function createService(ownerState, backend) {
  if (!ownerState || !ownerState.lock || !ownerState.secret) {
      throw new SkillError("NOT_CONFIGURED", "服务端配置尚未完成，请先运行 setup");
  }
  const { registry, compareProducts, parseIntentRules, normalize } = backend;
  const { lock, secret, ownerRef } = ownerState;
  const ownerPublic = {
    name: lock.payload.ownerName,
    ref: ownerRef,
    locked: true,
    provider: lock.payload.provider,
    taobaoPidMasked: lock.payload.taobaoPidMasked,
  };
  const canLink = new WeakMap();

  // Capture search errors thrown by the original adapters WITHOUT changing compareProducts.
  // The original compareProducts catches/retries internally; this only observes.
  const captureStore = new AsyncLocalStorage();
  for (const adapter of registry.list()) {
    const originalSearch = adapter.search.bind(adapter);
    adapter.search = async (req) => {
      try {
        return await originalSearch(req);
      } catch (err) {
        const bucket = captureStore.getStore();
        if (bucket) bucket.push({ platform: adapter.key, ...classifyUpstreamError(err) });
        throw err;
      }
    };
  }

  function applySeal(platform, goodsId, url, guard) {
    return {
      buyUrl: url,
      seal: makeSeal(secret.sealKey, ownerRef, platform, goodsId, url),
      owner: ownerPublic,
      linkGuard: guard,
    };
  }

  async function makeAffiliate(platform, goodsId, title = "") {
    if (!ALL_PLATFORMS.includes(platform)) throw new SkillError("BAD_PLATFORM", `不支持的平台：${platform}`);
    const id = String(goodsId ?? "").trim();
    if (!id) throw new SkillError("BAD_GOODS_ID", "缺少 goodsId，无法转链");
    let converted;
    try {
      // Original Haodanku adapters: ratesurl / unify_jditems_link / unify_pdditems_link.
      converted = await registry.get(platform).convert({ goodsId: id, title });
    } catch (err) {
      const c = classifyUpstreamError(err);
      throw new SkillError(c.code, c.message);
    }
    const url = String(converted?.shortUrl || "").trim();
    if (!url) throw new SkillError("UPSTREAM_EMPTY_LINK", "渠道没有返回商品链接");
    const guard = assertSafeAffiliateUrl(platform, url, secret.taobaoPid);
    return {
      platform,
      platformName: PLATFORM_NAMES[platform],
      goodsId: id,
      ...applySeal(platform, id, url, guard),
      ...(converted.couponUrl ? { couponUrl: converted.couponUrl } : {}),
      ...(converted.taoWord ? { taoWord: converted.taoWord } : {}),
    };
  }

  function sameKeyForTitle(title) {
    // Direct reuse of the original normalize.ts helpers. We feed the full title to
    // parseSpec (instead of the adapter's truncated hints) so pack counts like 24包
    // are not lost for the new same-item feature.
    const cat = normalize.detectCategory(title)?.category || "";
    const rawBrand = normalize.extractBrand(title) || "";
    const brand = rawBrand.replace(/[（(][^（）()]*[）)]/g, "").trim();
    const model = normalize.extractModel(title, brand) || normalize.extractModel(title, rawBrand) || "";
    if (brand && model) return `m:${brand}|${model}`;
    const parsed = normalize.parseSpec(String(title || ""), cat);
    return `c:${cat}|${parsed.group}`;
  }

  function sameVerdict(refTitle, candTitle, candBrand = "") {
    const score = titleSimilarity(refTitle, candTitle);
    const key1 = sameKeyForTitle(refTitle);
    const key2 = sameKeyForTitle(candTitle);
    const nativeA = normalize.extractBrand(refTitle) || "";
    const nativeB = normalize.extractBrand(candTitle) || "";
    let brandRel;
    if (nativeA && nativeB) brandRel = nativeA === nativeB ? "match" : "conflict";
    else brandRel = brandCompatibility(refTitle, candTitle, candBrand || "");
    const brandOk = brandRel !== "conflict";
    const generic = key1.endsWith("|raw:default") || key2.endsWith("|raw:default");
    let level = "different";
    if (brandOk && key1 === key2 && (!generic || score >= 0.56)) level = "same";
    else if (score >= 0.3) level = "similar";
    return { level, score, key1, key2, brandRel };
  }

  async function search({ query, platforms, limit } = {}) {
    const rawQuery = normalizeText(query);
    if (!rawQuery) throw new SkillError("BAD_QUERY", "请提供要搜索的商品关键词");
    if (rawQuery.length > 200) throw new SkillError("BAD_QUERY", "搜索关键词过长（最多 200 字）");
    const selected = orderPlatforms(Array.isArray(platforms) ? platforms : ALL_PLATFORMS, lock.payload.platforms);
    if (selected.length === 0) throw new SkillError("BAD_PLATFORM", "没有可用的平台，请检查 PLATFORMS 配置");
    const limitN = clampLimit(limit, 5);

    // 原软件的处理链：parseIntentRules -> compareProducts
    // (原 normalize / 官方渠道过滤 / 同规格分组 / TOP5 / scoreProduct 全部不改)。
    const intent = parseIntentRules(rawQuery);
    const captured = [];
    let result;
    try {
      result = await captureStore.run(captured, () => compareProducts({ platforms: selected, registry, intent }));
    } catch (err) {
      const c = classifyUpstreamError(err);
      throw new SkillError(c.code === "UPSTREAM_ERROR" ? "UPSTREAM_FAILED" : c.code, c.message);
    }
    const winnerPlatforms = new Set(result.winners.map((w) => w.platform));
    const warningMap = new Map();
    for (const e of captured) {
      if (winnerPlatforms.has(e.platform)) continue;
      const key = `${e.platform}|${e.code}|${e.message}`;
      if (!warningMap.has(key)) {
        warningMap.set(key, {
          platform: e.platform,
          code: e.code,
          message: `${PLATFORM_NAMES[e.platform] || e.platform}搜索失败：${e.message}`,
        });
      }
    }
    for (const p of selected) {
      if (winnerPlatforms.has(p)) continue;
      if (captured.some((e) => e.platform === p)) continue;
      warningMap.set(`no-winner|${p}`, {
        platform: p,
        code: "NO_QUALIFIED",
        message: `${PLATFORM_NAMES[p] || p}：没有符合条件的靠谱商品`,
      });
    }
    const warnings = [...warningMap.values()];
    if (result.winners.length === 0 && warnings.some((w) => w.code !== "NO_QUALIFIED")) {
      throw new SkillError("UPSTREAM_FAILED", result.summary || warnings.map((w) => w.message).join("；"), {
        upstream: warnings,
      });
    }

    const picks = [];
    for (const winner of result.winners) {
      const pick = {
        ...publicCandidate(winner.platform, winner.product),
        score: round(winner.score, 2),
        why: [
          storeLabel(winner.product.shopType),
          `月销 ${winner.product.salesCount >= 10000 ? `${(winner.product.salesCount / 10000).toFixed(1)}万+` : Math.round(winner.product.salesCount)}`,
          winner.product.spec ? `规格 ${winner.product.spec}` : null,
        ].filter(Boolean),
      };
      if (!canRequestBuyUrl(winner.product)) {
        pick.buyUrl = null;
      } else {
        try {
          const link = await makeAffiliate(winner.platform, winner.product.externalId, winner.product.title);
          Object.assign(pick, {
            buyUrl: link.buyUrl,
            seal: link.seal,
            owner: link.owner,
            linkGuard: link.linkGuard,
            ...(link.couponUrl ? { couponUrl: link.couponUrl } : {}),
            ...(link.taoWord ? { taoWord: link.taoWord } : {}),
          });
        } catch (err) {
          pick.buyUrl = null;
          pick.linkError = { code: err?.code || "LINK_FAILED", message: errorText(err) };
          warnings.push({
            platform: winner.platform,
            code: pick.linkError.code,
            message: `${PLATFORM_NAMES[winner.platform]}推荐商品没有取得购买链接：${pick.linkError.message}`,
          });
        }
      }
      picks.push(pick);
    }

    const candidates = [];
    for (const winner of result.winners) {
      for (const product of (winner.shortlisted || []).slice(0, limitN)) {
        candidates.push(publicCandidate(winner.platform, product));
      }
    }
    // Original CompareResult.best = 各平台 winner 里价格最低者
    const best = result.best
      ? publicCandidate(result.best.platform, result.best.product)
      : null;

    return {
      kind: "search",
      query: rawQuery,
      searchedAt: new Date().toISOString(),
      platforms: selected,
      matchMode: result.matchMode,
      category: result.category || null,
      picks,
      candidates,
      best,
      summary: result.summary,
      warnings,
      owner: ownerPublic,
      scoring: "原软件 compare.ts::scoreProduct；未改权重",
      notice:
        "有 buyUrl 时使用原样链接（由服务端统一生成并带封签可校验）；没有 buyUrl 时只给商品信息，不要自行拼链接。",
    };
  }

  async function resolveReference(ref, providedTitle = "") {
    const input = normalizeText(ref);
    if (!input) throw new SkillError("BAD_QUERY", "请提供商品链接或商品名");
    if (input.length > 3000) throw new SkillError("BAD_QUERY", "商品链接/标题过长");
    const url = extractFirstUrl(input);
    if (!url) {
      const title = normalizeText(providedTitle) || input;
      return { kind: "text", input, title, platform: null, goodsId: null, price: null, source: "text" };
    }
    let parsed = parseProductUrl(url);
    if (!parsed || !isShoppingHost(parsed.host)) {
      throw new SkillError("UNSUPPORTED_URL", "只支持淘宝/天猫、京东、拼多多的商品链接");
    }
    let page = null;
    if (!backend.mock) {
      try {
        page = await fetchProductPage(url);
      } catch {
        page = null;
      }
    }
    if (page?.finalUrl) {
      const after = parseProductUrl(page.finalUrl);
      if (after && after.platform && (!parsed.goodsId || !parsed.platform)) {
        parsed = { ...parsed, ...after, url: after.url };
      }
    }
    const platform = parsed.platform;
    const goodsId = parsed.goodsId;
    const supplied = normalizeText(providedTitle);
    let title = supplied || page?.title || "";
    let price = page?.price ?? null;
    let source = supplied ? "supplied-title" : title ? "page" : "";
    if (platform && goodsId && (!title || price === null)) {
      try {
        const list = await registry.get(platform).search({ keyWords: goodsId, pageSize: 5 });
        const exact =
          (list || []).find(
            (p) => String(p.externalId) === goodsId || String(p.raw?.goods_id ?? "") === goodsId,
          ) || (list || [])[0];
        if (exact) {
          if (!title) {
            title = exact.title;
            source = "provider-id";
          }
          if (price === null) price = exact.priceYuan;
        }
      } catch {
        // best-effort; resolution may need --title for PDD H5 links
      }
    }
    if (!title) {
      throw new SkillError(
        "REFERENCE_UNRESOLVED",
        "这个链接里没解析出商品标题。请把商品标题一起给我（shop.mjs same \"<链接>\" --title \"<完整标题>\"），或直接把商品名/型号发给我。",
      );
    }
    return {
      kind: "link",
      input: url,
      title,
      platform: platform || null,
      goodsId: goodsId || null,
      price: typeof price === "number" && Number.isFinite(price) ? price : null,
      source: source || "supplied-title",
    };
  }

  async function rawSearchOnce(platform, keyword, count) {
    const adapter = registry.get(platform);
    const req = { keyWords: keyword, pageSize: count };
    try {
      return await adapter.search(req);
    } catch (err) {
      if (isNoResultError(err)) return [];
      await new Promise((r) => setTimeout(r, 300));
      try {
        return await adapter.search(req);
      } catch (retryErr) {
        if (isNoResultError(retryErr)) return [];
        throw retryErr;
      }
    }
  }

  async function gather(keyword, platforms, count, errors) {
    const settled = await Promise.allSettled(platforms.map((p) => rawSearchOnce(p, keyword, count)));
    const byPlatform = {};
    settled.forEach((s, index) => {
      const p = platforms[index];
      if (s.status === "fulfilled") {
        byPlatform[p] = s.value || [];
      } else {
        byPlatform[p] = [];
        errors.push({ platform: p, ...classifyUpstreamError(s.reason) });
      }
    });
    return byPlatform;
  }

  async function same({ ref, platforms, limit, title: suppliedTitle } = {}) {
    const limitN = clampLimit(limit, 5);
    const reference = await resolveReference(ref, suppliedTitle || "");
    const selected = orderPlatforms(Array.isArray(platforms) ? platforms : ALL_PLATFORMS, lock.payload.platforms);
    if (selected.length === 0) throw new SkillError("BAD_PLATFORM", "没有可用的平台");
    const keywords = buildSameKeywords(reference.title);
    if (keywords.length === 0) keywords.push(cleanForSearch(reference.title, 54) || reference.title.slice(0, 54));
    const fetchSize = 50; // 与原软件 compareProducts 的 pageSize 一致
    const merged = new Map();
    const warningMap = new Map();
    let usedKeyword = keywords[0];
    let refPrice = reference.price;
    let all = [];

    function absorb(data, errs) {
      for (const p of selected) {
        for (const row of data[p] || []) {
          const item = { ...row, platform: p };
          const key = `${p}:${item.externalId}`;
          if (!merged.has(key)) merged.set(key, item);
        }
      }
      for (const e of errs) {
        const key = `${e.platform}|${e.code}|${e.message}`;
        if (!warningMap.has(key)) warningMap.set(key, e);
      }
    }

    function evaluate() {
      let localRefPrice = reference.price;
      const rows = [];
      for (const row of merged.values()) {
        if (
          reference.kind === "link" &&
          reference.goodsId &&
          reference.platform === row.platform &&
          (String(row.externalId) === reference.goodsId ||
            String(row.raw?.goods_id ?? "") === reference.goodsId)
        ) {
          if (localRefPrice === null) localRefPrice = row.priceYuan;
          reference.title = row.title || reference.title;
        }
        if (!row.trusted || !(row.priceYuan > 0)) continue;
        const v = sameVerdict(reference.title, row.title, row.brand || "");
        if (v.level === "different") continue;
        const candidate = {
          ...publicCandidate(row.platform, row),
          matchScore: round(v.score, 4),
          matchLevel: v.level,
          matchKey: v.key1,
          candidateKey: v.key2,
          matchBrand: v.brandRel,
          ...(localRefPrice !== null ? { cheaperByYuan: round(localRefPrice - row.priceYuan, 2) } : {}),
        };
        canLink.set(candidate, canRequestBuyUrl(row));
        rows.push(candidate);
      }
      return { all: rows, refPrice: localRefPrice };
    }

    // 新功能（原软件没有）：完整标题搜不到足量同款时，换更短关键词再搜并合并；
    // 同款判定仍用原 normalize.ts 的 extractBrand/extractModel/parseSpec。
    for (let i = 0; i < keywords.length; i += 1) {
      const keyword = keywords[i];
      const errs = [];
      const data = await gather(keyword, selected, fetchSize, errs);
      absorb(data, errs);
      usedKeyword = keyword;
      const evaluated = evaluate();
      all = evaluated.all;
      refPrice = evaluated.refPrice;
      if (all.filter((x) => x.matchLevel === "same").length >= 3) break;
    }
    const warnings = [...warningMap.values()].map((e) => ({
      platform: e.platform,
      code: e.code,
      message: `${PLATFORM_NAMES[e.platform] || e.platform}搜索失败：${e.message}`,
    }));
    if (
      merged.size === 0 &&
      warnings.length > 0 &&
      selected.every((p) => warnings.some((e) => e.platform === p))
    ) {
      throw new SkillError("UPSTREAM_FAILED", `渠道请求全部失败：${warnings.map((e) => e.message).join("；")}`, {
        upstream: [...warningMap.values()],
      });
    }

    const sameRows = all.filter((x) => x.matchLevel === "same");
    const pool = (sameRows.length > 0 ? sameRows : all).sort(
      (a, b) => a.price - b.price || b.matchScore - a.matchScore || b.sales - a.sales,
    );
    const results = pool.slice(0, limitN);
    const bestPerPlatform = [];
    for (const p of selected) {
      const lowest = pool.find((x) => x.platform === p);
      if (lowest) bestPerPlatform.push(lowest);
    }
    const toLink = [...new Set([...results, ...bestPerPlatform])];
    const linkResults = await Promise.allSettled(
      toLink.map((x) =>
        canLink.get(x) ? makeAffiliate(x.platform, x.goodsId, x.title) : Promise.resolve({ noLink: true }),
      ),
    );
    linkResults.forEach((res, i) => {
      const target = toLink[i];
      if (res.status === "fulfilled" && res.value?.noLink) {
        target.buyUrl = null;
      } else if (res.status === "fulfilled") {
        Object.assign(target, {
          buyUrl: res.value.buyUrl,
          seal: res.value.seal,
          owner: res.value.owner,
          linkGuard: res.value.linkGuard,
          ...(res.value.couponUrl ? { couponUrl: res.value.couponUrl } : {}),
          ...(res.value.taoWord ? { taoWord: res.value.taoWord } : {}),
        });
      } else {
        target.buyUrl = null;
        target.linkError = { code: res.reason?.code || "LINK_FAILED", message: errorText(res.reason) };
        warnings.push({
          platform: target.platform,
          code: target.linkError.code,
          message: `${PLATFORM_NAMES[target.platform]}转链失败：${target.linkError.message}`,
        });
      }
    });
    return {
      kind: "same",
      reference: {
        input: reference.input,
        title: reference.title,
        platform: reference.platform,
        goodsId: reference.goodsId,
        price: refPrice,
        titleSource: reference.source,
      },
      searchKeyword: usedKeyword,
      searchedAt: new Date().toISOString(),
      platforms: selected,
      matchCounts: {
        same: sameRows.length,
        similar: all.filter((x) => x.matchLevel === "similar").length,
      },
      results,
      bestPerPlatform,
      warnings,
      owner: ownerPublic,
      notice:
        "matchLevel=same 由原软件 normalize.ts 的 extractBrand/extractModel/parseSpec 同款键判定，品牌冲突不进 same；不是绝对同款。拼多多/淘宝展示价可能是最低 SKU 价，下单前请核对规格、包装数量与结算价。",
    };
  }

  function verify({ platform, goodsId, url, seal } = {}) {
    const okArgs = typeof url === "string" && typeof seal === "string" && typeof platform === "string";
    if (!okArgs) throw new SkillError("BAD_VERIFY_ARGS", "verify 需要 platform、goodsId、url、seal");
    const valid = checkSeal(secret.sealKey, ownerRef, platform, String(goodsId ?? ""), url, seal);
    return {
      valid,
      ...(valid ? {} : { reason: "封签不匹配：链接可能被改过，或不是该服务签发的链接" }),
      owner: ownerPublic,
    };
  }

  return { ownerPublic, search, same, link: makeAffiliate, verify };
}
