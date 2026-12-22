import type { AppConfig } from "../config.js";
import { DataokeJdAdapter, DataokePddAdapter, DataokeTaobaoAdapter } from "./dataoke.js";
import { HaodankuJdAdapter, HaodankuPddAdapter, HaodankuTaobaoAdapter } from "./haodanku.js";
import { MockAdapter } from "./mock.js";
import type { PlatformAdapter, PlatformInit, PlatformKey } from "./types.js";

export type AdapterFactory = (key: PlatformKey) => PlatformAdapter;

/**
 * 平台适配器注册表：新增平台（美团/亚马逊/虾皮）只需
 * registerAdapterFactory("meituan", (key) => new MeituanAdapter())，
 * 并在 .env 的 PLATFORMS 中启用，比价引擎无需改动。
 */
const factories: Record<string, AdapterFactory> = {};

export function registerAdapterFactory(key: string, factory: AdapterFactory): void {
  factories[key] = factory;
}

registerAdapterFactory("taobao", () => new DataokeTaobaoAdapter());
registerAdapterFactory("pdd", () => new DataokePddAdapter());
registerAdapterFactory("jd", () => new DataokeJdAdapter());

/** 好单库网关适配器（CPS_PROVIDER=haodanku 时启用）。 */
const haodankuFactories: Record<string, AdapterFactory> = {
  taobao: () => new HaodankuTaobaoAdapter(),
  pdd: () => new HaodankuPddAdapter(),
  jd: () => new HaodankuJdAdapter(),
};

export function registerHaodankuAdapterFactory(key: string, factory: AdapterFactory): void {
  haodankuFactories[key] = factory;
}
// 未来平台示例：
// registerAdapterFactory("meituan", () => new MeituanAdapter());
// registerAdapterFactory("amazon", () => new AmazonAdapter());
// registerAdapterFactory("shopee", () => new ShopeeAdapter());

export interface PlatformRegistry {
  adapters: Map<PlatformKey, PlatformAdapter>;
  get(key: PlatformKey): PlatformAdapter;
  list(): PlatformAdapter[];
}

export async function buildRegistry(config: AppConfig): Promise<PlatformRegistry> {
  const adapters = new Map<PlatformKey, PlatformAdapter>();
  const useHaodanku = config.cpsProvider === "haodanku";
  const useReal = useHaodanku
    ? config.haodanku.apiKey !== ""
    : config.dataoke.appKey !== "" && config.dataoke.appSecret !== "";

  for (const key of config.platforms) {
    // 未配置联盟密钥或该平台暂无真实适配器时，回落到本地 mock
    const factory = useHaodanku ? haodankuFactories[key] : factories[key];
    const adapter = useReal && factory ? factory(key) : new MockAdapter(key);
    const init: PlatformInit = {
      dataoke: config.dataoke,
      haodanku: config.haodanku,
      provider: useHaodanku ? "haodanku" : "dataoke",
      platformKey: key,
      mock: !useReal,
    };
    await adapter.init(init);
    adapters.set(key, adapter);
  }

  return {
    adapters,
    get(key) {
      const adapter = adapters.get(key);
      if (!adapter) throw new Error(`未启用的平台: ${key}`);
      return adapter;
    },
    list() {
      return Array.from(adapters.values());
    },
  };
}

