// Reuse the owner's original loyalty-dapp backend logic directly (vendored, unmodified).
// We only wire its config / adapters; compare/scoring/normalisation are the original code.
import "./ts-source-hook.mjs";

let cachedModules = null;

function vendorUrl(relative) {
  return new URL(`../../vendor/loyalty-backend/src/${relative}`, import.meta.url).href;
}

export async function loadLoyaltyModules() {
  if (cachedModules) return cachedModules;
  const [configMod, registryMod, compareMod, llmMod, normalizeMod, typesMod] = await Promise.all([
    import(vendorUrl("config.ts")),
    import(vendorUrl("platforms/registry.ts")),
    import(vendorUrl("agent/compare.ts")),
    import(vendorUrl("agent/llm.ts")),
    import(vendorUrl("agent/normalize.ts")),
    import(vendorUrl("platforms/types.ts")),
  ]);
  cachedModules = {
    loadConfig: configMod.loadConfig,
    buildRegistry: registryMod.buildRegistry,
    compareProducts: compareMod.compareProducts,
    scoreProduct: compareMod.scoreProduct,
    TOP_N_PER_PLATFORM: compareMod.TOP_N_PER_PLATFORM,
    parseIntentRules: llmMod.parseIntentRules,
    parseIntent: llmMod.parseIntent,
    normalize: normalizeMod,
  };
  return cachedModules;
}

/**
 * Fallback PDD search endpoint.
 *
 * The newer /unify_pdd_goods_search endpoint can return code=0 with
 * "当前账号未开启官方授权"; the original vendored adapter treats code=0 as an
 * empty result, so PDD silently disappears. The older /pdd_goods_search path
 * still returns rows for most keywords, so try it only when the primary
 * search is empty. Conversion still uses /unify_pdditems_link as before.
 */
async function searchPddFallback(adapter, secret, req = {}) {
  const base = String(secret.baseUrl || "https://v3.api.haodanku.com").replace(/\/+$/, "");
  const url = new URL(`${base}/pdd_goods_search`);
  url.searchParams.set("apikey", secret.apiKey || "");
  url.searchParams.set("keyword", String(req.keyWords || req.keyword || ""));
  url.searchParams.set("limit", String(Math.min(50, Math.max(1, Number(req.pageSize) || 20))));
  url.searchParams.set("sort", "2");
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const json = await res.json();
  if (json.code !== 200 && json.code !== 1) {
    throw new Error(`好单库 /pdd_goods_search: [${json.code}] ${json.msg || "未知错误"}`);
  }
  const data = json.data;
  const list = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.list) ? data.list : []));
  return list
    .map((raw) => adapter.toProduct(raw))
    .filter((p) => p && p.externalId && p.priceYuan > 0);
}

/**
 * Build the original backend's configured Haodanku registry from the signed owner state.
 * mock=true uses the original MockAdapter (only for selftest, never for real answers).
 */
export async function createLoyaltyRuntime(ownerState, { mock = false } = {}) {
  const mods = await loadLoyaltyModules();
  const lock = ownerState.lock.payload;
  const secret = ownerState.secret;
  const config = mods.loadConfig({
    PLATFORMS: lock.platforms.join(","),
    CPS_PROVIDER: lock.provider,
    HAODANKU_API_KEY: mock ? "" : secret.apiKey,
    HAODANKU_BASE_URL: secret.baseUrl,
    TAOBAO_PID: secret.taobaoPid,
    TAOBAO_NICK: secret.taobaoNick || "",
    SOLANA_ENABLED: "false",
  });
  const registry = await mods.buildRegistry(config);
  const pdd = registry.get("pdd");
  if (!mock && pdd && typeof pdd.toProduct === "function") {
    const primarySearch = pdd.search.bind(pdd);
    pdd.search = async (req = {}) => {
      let primary = [];
      let primaryError = null;
      try {
        primary = await primarySearch(req);
      } catch (err) {
        primaryError = err;
      }
      if (Array.isArray(primary) && primary.length > 0) return primary;
      try {
        const fallback = await searchPddFallback(pdd, secret, req);
        if (fallback.length > 0) return fallback;
      } catch (fallbackError) {
        if (primaryError) throw primaryError;
        throw fallbackError;
      }
      if (primaryError) throw primaryError;
      return [];
    };
  }
  return { ...mods, config, registry, mock };
}

/** Small setup-time connectivity check using the original HaodankuTaobaoAdapter.search. */
export async function probeLoyaltyBackend(ownerState) {
  try {
    const runtime = await createLoyaltyRuntime(ownerState);
    const list = await runtime.registry.get("taobao").search({ keyWords: "纸巾", pageSize: 1 });
    return { ok: true, message: `好单库连通，返回 ${list.length} 条样例行` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const auth = /apikey|api\s*key|鉴权|验证失败/i.test(message);
    return { ok: false, code: auth ? "UPSTREAM_AUTH" : "UPSTREAM_ERROR", message };
  }
}
