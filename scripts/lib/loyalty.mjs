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
