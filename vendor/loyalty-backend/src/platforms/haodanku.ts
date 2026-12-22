import { extractSpecHints } from "../agent/normalize.js";
import type { HaodankuConfig } from "../config.js";
import type {
  ConvertRequest,
  ConvertResult,
  ExternalOrder,
  ParseResult,
  PlatformAdapter,
  PlatformInit,
  Product,
  SearchRequest,
  SyncOrdersRequest,
} from "./types.js";

/** 好单库统一响应外壳：code 为 1 或 200 表示成功。 */
interface HdkEnvelope {
  code: number;
  msg: string;
  data?: unknown;
}

function first<T>(obj: Record<string, unknown>, keys: string[], fallback: T): T {
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== "") {
      return value as T;
    }
  }
  return fallback;
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * 好单库适配器基类：
 * - 普通接口统一使用 apikey 鉴权（GET / POST form-data）
 * - 京东/拼多多需在好单库后台开通官方授权，未开通时接口会返回
 *   code=500「暂无权限」或 code=0「当前账号未开启官方授权」，这里原样
 *   抛出带错误码的异常，方便用户按提示去后台开通。
 */
export abstract class HaodankuBase implements PlatformAdapter {
  abstract key: string;
  abstract label: string;

  protected cfg: HaodankuConfig | null = null;
  private mock = false;

  async init(init: PlatformInit): Promise<void> {
    this.cfg = init.haodanku;
    this.mock = init.mock;
  }

  protected requireCfg(): HaodankuConfig {
    if (!this.cfg) throw new Error(`好单库适配器 ${this.key} 未初始化`);
    return this.cfg;
  }

  protected async get(
    path: string,
    params: Record<string, string | number | undefined>,
  ): Promise<unknown> {
    const cfg = this.requireCfg();
    const url = new URL(`${cfg.baseUrl.replace(/\/+$/, "")}/${path}`);
    url.searchParams.set("apikey", cfg.apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const json = (await res.json()) as HdkEnvelope;
    return this.unwrap(json, path);
  }

  protected async postForm(
    path: string,
    params: Record<string, string | number | undefined>,
  ): Promise<unknown> {
    const cfg = this.requireCfg();
    const body = new URLSearchParams();
    body.set("apikey", cfg.apiKey);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") body.set(k, String(v));
    }
    const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, "")}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as HdkEnvelope;
    return this.unwrap(json, path);
  }

  protected unwrap(json: HdkEnvelope, path: string): unknown {
    // 好单库部分接口用 code=0 表示「无数据」，按空结果处理而不是报错
    if (json.code === 0) return null;
    if (json.code !== 1 && json.code !== 200) {
      throw new Error(`好单库 ${path}: [${json.code}] ${json.msg || "未知错误"}`);
    }
    return json.data;
  }

  /** 兼容 data 为数组、{list:[...]}、{data:[...]} 或单条商品对象等多种结构。 */
  protected pickList(data: unknown): Record<string, unknown>[] {
    if (Array.isArray(data)) return data.filter(isRecord);
    if (isRecord(data)) {
      const entries = Object.entries(data);
      const listLike = entries.find(([, v]) => Array.isArray(v) && v.length > 0 && isRecord(v[0]));
      if (listLike) return (listLike[1] as unknown[]).filter(isRecord);
      const anyArray = entries.find(([, v]) => Array.isArray(v));
      if (anyArray) return (anyArray[1] as unknown[]).filter(isRecord);
      return [data];
    }
    return [];
  }

  protected pickRecord(data: unknown): Record<string, unknown> {
    if (isRecord(data)) return data;
    const list = this.pickList(data);
    return list[0] ?? {};
  }

  abstract search(req: SearchRequest): Promise<Product[]>;
  abstract convert(req: ConvertRequest): Promise<ConvertResult>;
  abstract parseAndMatch(content: string): Promise<ParseResult | null>;

  async syncOrders(): Promise<ExternalOrder[]> {
    return [];
  }
}

export class HaodankuTaobaoAdapter extends HaodankuBase implements PlatformAdapter {
  key = "taobao";
  label = "淘宝";

  /** 处理「拍N件到手价」：把总价换算成单件到手价，避免与单件商品比价失真。 */
  private effectivePrice(raw: Record<string, unknown>): { endPrice: number; originPrice: number } {
    const endPrice = asNumber(first(raw, ["itemendprice", "item_end_price"], 0));
    const originPrice = asNumber(first(raw, ["itemprice", "item_price"], 0));
    const desc = [
      first(raw, ["itemdesc", "item_desc"], ""),
      first(raw, ["itemtitle", "item_title"], ""),
      first(raw, ["itemshorttitle", "item_short_title"], ""),
    ].join(" ");
    const deal = desc.match(/拍\s*(\d+)\s*件[^，。,;；]*?到手\s*(\d+(?:\.\d+)?)/);
    if (deal) {
      const pieces = Number(deal[1]);
      const total = Number(deal[2]);
      if (pieces > 1 && endPrice > 0 && Math.abs(total - endPrice) < 0.5) {
        return { endPrice: endPrice / pieces, originPrice: originPrice > 0 ? originPrice / pieces : originPrice };
      }
    }
    return { endPrice, originPrice };
  }

  private toProduct(raw: Record<string, unknown>): Product {
    const title = String(first(raw, ["itemtitle", "item_title", "goodsname"], ""));
    const sales = asNumber(first(raw, ["itemsale", "item_sale", "sales"], 0));
    const { endPrice, originPrice } = this.effectivePrice(raw);
    const shopName = String(first(raw, ["shopname", "shop_name", "sellernick"], ""));
    const shopTypeFlag = String(first(raw, ["shoptype", "shop_type"], ""));
    const tmall = shopTypeFlag.toUpperCase() === "B" || /天猫/.test(shopName);
    const flagship = /旗舰|官方|品牌/.test(shopName);
    return {
      externalId: String(first(raw, ["itemid", "item_id", "goods_sign", "id"], "")),
      title,
      brand: String(first(raw, ["brand_name", "brandName", "brand"], "")),
      model: "",
      category: String(first(raw, ["itemcatid", "cat_id", "category"], "")),
      spec: extractSpecHints(title).join(" ") || title,
      priceYuan: endPrice > 0 ? endPrice : originPrice,
      originalPriceYuan: originPrice > 0 ? originPrice : endPrice,
      couponYuan: asNumber(first(raw, ["couponmoney", "coupon_money"], 0)),
      commissionRatePct: asNumber(first(raw, ["tkrates", "tk_rates", "commission_rate"], 0)),
      commissionYuan: asNumber(first(raw, ["tkmoney", "tk_money", "commission"], 0)),
      // 好单库淘宝搜索不返回评价数，用月销量作为「最靠谱」代理指标
      reviewCount: sales,
      salesCount: sales,
      shopName,
      shopType: flagship ? "flagship" : tmall ? "tmall" : "taobao-c",
      trusted: tmall || flagship,
      imageUrl: String(first(raw, ["itempic", "item_pic"], "")),
      itemUrl: "",
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.get("supersearch", {
      keyword: req.keyWords,
      back: req.pageSize ?? 50,
    });
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    const cfg = this.requireCfg();
    if (!cfg.taobaoPid) {
      throw new Error("淘宝转链未配置：请在 .env 中填写 TAOBAO_PID（阿里妈妈推广位）");
    }
    const params: Record<string, string | number | undefined> = {
      itemid: req.goodsId,
      pid: cfg.taobaoPid,
      get_taoword: 1,
      title: req.title ?? "",
    };
    if (cfg.taobaoNick) params.tb_name = cfg.taobaoNick;
    const data = await this.postForm("ratesurl", params);
    const raw = this.pickRecord(data);
    const itemUrl = String(first(raw, ["item_url", "itemUrl", "url"], ""));
    const couponUrl = String(first(raw, ["coupon_click_url", "couponClickUrl"], ""));
    const taoWord = String(first(raw, ["taoword", "tao_word"], ""));
    return {
      shortUrl: itemUrl || couponUrl,
      couponUrl: couponUrl || undefined,
      taoWord: taoWord || undefined,
    };
  }

  /** 支持淘宝/天猫商品链接（detail.tmall.com、item.taobao.com 的 id 参数）。 */
  async parseAndMatch(content: string): Promise<ParseResult | null> {
    const idMatch = content.match(/[?&](?:id|itemid|item_id)=(\d+)/i);
    if (/tmall\.com|taobao\.com/.test(content) && idMatch) {
      return { goodsId: idMatch[1], title: "", platform: "taobao" };
    }
    return null;
  }
}

export class HaodankuJdAdapter extends HaodankuBase implements PlatformAdapter {
  key = "jd";
  label = "京东";

  private toProduct(raw: Record<string, unknown>): Product {
    const title = String(first(raw, ["goodsname", "goods_name", "skuName"], ""));
    const sales = asNumber(first(raw, ["itemsale", "item_sale", "sales"], 0));
    const endPrice = asNumber(first(raw, ["itemendprice", "item_end_price"], 0));
    const originPrice = asNumber(first(raw, ["itemprice", "item_price"], 0));
    const shopName = String(first(raw, ["shopname", "shop_name"], ""));
    const selfRun = /自营/.test(shopName);
    const flagship = /旗舰|官方|品牌/.test(shopName);
    return {
      externalId: String(first(raw, ["itemid", "item_id", "sku_id", "id"], "")),
      title,
      brand: String(first(raw, ["brand_name", "brandName", "brand"], "")),
      model: "",
      category: String(first(raw, ["cid1", "cat_id", "category"], "")),
      spec: extractSpecHints(title).join(" ") || title,
      priceYuan: endPrice > 0 ? endPrice : originPrice,
      originalPriceYuan: originPrice > 0 ? originPrice : endPrice,
      couponYuan: asNumber(first(raw, ["couponmoney", "coupon_money"], 0)),
      commissionRatePct: asNumber(first(raw, ["jdrates", "jd_rates", "commission_rate"], 0)),
      commissionYuan: asNumber(first(raw, ["jdmoney", "jd_money", "commission"], 0)),
      // 好单库京东搜索不返回评价数，用销量作为「最靠谱」代理指标
      reviewCount: sales,
      salesCount: sales,
      shopName,
      shopType: selfRun ? "self-run" : "jd-pop",
      trusted: selfRun || flagship,
      imageUrl: String(first(raw, ["itempic", "item_pic"], "")),
      itemUrl: "",
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.get("unify_jdgoods_search", {
      keyword: req.keyWords,
      back: req.pageSize ?? 50,
      sort: 2, // 月销量从高到低
    });
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    // material_id 支持商品 ID 或京东商品链接
    const data = await this.postForm("unify_jditems_link", {
      material_id: req.goodsId,
    });
    const raw = this.pickRecord(data);
    const shortUrl = String(first(raw, ["shortURL", "short_url", "clickURL", "click_url", "url"], ""));
    const clickUrl = String(first(raw, ["clickURL", "click_url"], ""));
    return { shortUrl, couponUrl: clickUrl || undefined };
  }

  async parseAndMatch(content: string): Promise<ParseResult | null> {
    const sku = content.match(/item\.jd\.com\/(\d+)\.html/i)?.[1] ?? "";
    if (/\.jd\.com\//.test(content) && sku) {
      return { goodsId: sku, title: "", platform: "jd" };
    }
    return null;
  }
}

export class HaodankuPddAdapter extends HaodankuBase implements PlatformAdapter {
  key = "pdd";
  label = "拼多多";

  private toProduct(raw: Record<string, unknown>): Product {
    const title = String(first(raw, ["goodsname", "goods_name", "itemtitle"], ""));
    const sales = asNumber(first(raw, ["itemsale", "item_sale", "sales"], 0));
    const endPrice = asNumber(first(raw, ["itemendprice", "item_end_price"], 0));
    const originPrice = asNumber(first(raw, ["itemprice", "item_price"], 0));
    const shopName = String(first(raw, ["shopname", "shop_name"], ""));
    const flagship = /旗舰|官方|品牌/.test(shopName);
    return {
      externalId: String(first(raw, ["goods_sign", "goods_sign_id", "itemid", "item_id", "id"], "")),
      title,
      brand: String(first(raw, ["brand_name", "brandName", "brand"], "")),
      model: "",
      category: String(first(raw, ["cat_id", "category"], "")),
      spec: extractSpecHints(title).join(" ") || title,
      priceYuan: endPrice > 0 ? endPrice : originPrice,
      originalPriceYuan: originPrice > 0 ? originPrice : endPrice,
      couponYuan: asNumber(first(raw, ["couponmoney", "coupon_money"], 0)),
      commissionRatePct: asNumber(first(raw, ["promotion_rate", "commission_rate"], 0)),
      commissionYuan: asNumber(first(raw, ["commission", "commission_money"], 0)),
      // 好单库拼多多搜索不返回评价数，用销量作为「最靠谱」代理指标
      reviewCount: sales,
      salesCount: sales,
      shopName,
      shopType: flagship ? "flagship" : "pdd-c",
      trusted: true,
      imageUrl: String(first(raw, ["itempic", "item_pic"], "")),
      itemUrl: "",
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.get("unify_pdd_goods_search", {
      keyword: req.keyWords,
      limit: req.pageSize ?? 50,
      sort: 2, // 销量从高到低
    });
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    // itemid 即搜索返回的 goods_sign
    const data = await this.postForm("unify_pdditems_link", {
      itemid: req.goodsId,
    });
    const raw = this.pickRecord(data);
    const shortUrl = String(
      first(raw, ["mobile_short_url", "short_url", "url"], ""),
    );
    const mobileUrl = String(first(raw, ["mobile_url", "url"], ""));
    return { shortUrl, couponUrl: mobileUrl || undefined };
  }

  async parseAndMatch(): Promise<ParseResult | null> {
    // 拼多多转链依赖 goods_sign，普通商品链接无法直接解析，由关键词搜索兜底
    return null;
  }
}
