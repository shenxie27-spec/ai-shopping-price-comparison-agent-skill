import { createHash, randomInt } from "node:crypto";
import type { DataokeConfig } from "../config.js";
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

export class DataokeBase {
  protected key = "";
  protected label = "";
  protected initState: PlatformInit | null = null;
  protected cfg: DataokeConfig | null = null;

  async init(init: PlatformInit): Promise<void> {
    this.initState = init;
    this.cfg = init.dataoke;
  }

  protected signParams(params: Record<string, string>): URLSearchParams {
    const timer = String(Date.now());
    const nonce = String(randomInt(100000, 999999));
    const signStr = `appKey=${this.cfg!.appKey}&timer=${timer}&nonce=${nonce}&key=${this.cfg!.appSecret}`;
    const signRan = createHash("md5").update(signStr, "utf8").digest("hex").toUpperCase();
    const query = new URLSearchParams({
      appKey: this.cfg!.appKey,
      version: "v1.0.0",
      timer,
      nonce,
      signRan,
      ...params,
    });
    return query;
  }

  protected async request<T = unknown>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    const url = `${this.cfg!.baseUrl}${path}?${this.signParams(params).toString()}`;
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) {
      throw new Error(`Dataoke ${path} HTTP ${res.status}`);
    }
    const body = (await res.json()) as { code?: number; msg?: string; data?: unknown };
    if (typeof body.code === "number" && body.code !== 0) {
      throw new Error(`Dataoke ${path} code=${body.code} msg=${body.msg ?? ""}`);
    }
    return (body.data ?? body) as T;
  }

  protected pickList(data: unknown): Record<string, unknown>[] {
    const obj = (data ?? {}) as Record<string, unknown>;
    for (const key of ["list", "results", "goodsList", "goods_list", "data", "records"]) {
      const value = obj[key];
      if (Array.isArray(value)) return value as Record<string, unknown>[];
    }
    if (Array.isArray(data)) return data as Record<string, unknown>[];
    return [];
  }
}

export class DataokeTaobaoAdapter extends DataokeBase implements PlatformAdapter {
  key = "taobao";
  label = "淘宝";

  private toProduct(raw: Record<string, unknown>): Product {
    const title = first<string>(raw, ["title", "dtitle", "itemTitle"], "");
    const shopName = first<string>(raw, ["shopName", "nick"], "");
    const shopTypeRaw = first<unknown>(raw, ["shopType", "userType"], 0);
    const tmall = asNumber(shopTypeRaw) === 1 || /天猫|旗舰/.test(shopName);
    const price = asNumber(first(raw, ["actualPrice", "price", "zkFinalPrice"], 0));
    const original = asNumber(first(raw, ["originalPrice", "price"], price));
    const coupon = asNumber(first(raw, ["couponPrice", "couponAmount"], 0));
    const rate = asNumber(first(raw, ["commissionRate", "commissionShare"], 0));
    const reviews = Math.floor(asNumber(first(raw, ["volume", "monthSales", "sales"], 0)));
    const cid = String(first(raw, ["cid", "categoryId", "category"], ""));
    return {
      externalId: String(first(raw, ["goodsId", "id", "itemId", "numIid"], "")),
      title,
      brand: "",
      model: "",
      category: cid,
      spec: "",
      priceYuan: price,
      originalPriceYuan: original,
      couponYuan: coupon,
      commissionRatePct: rate,
      commissionYuan: Math.round(price * rate) / 100,
      reviewCount: reviews,
      salesCount: Math.floor(asNumber(first(raw, ["monthlySales", "monthSales", "twoHoursSales"], reviews))),
      shopName,
      shopType: tmall ? "tmall" : "taobao-c",
      trusted: tmall,
      imageUrl: String(first(raw, ["mainPic", "pictUrl"], "")),
      itemUrl: String(first(raw, ["itemUrl", "couponLink"], "")),
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.taobaoSearch,
      {
        keyWords: req.keyWords,
        pageId: String(req.pageNo ?? 1),
        pageSize: String(req.pageSize ?? 50),
        sort: "0",
        tmall: "1",
        startPrice: "0.01",
      },
    );
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.taobaoConvert,
      {
        goodsId: req.goodsId,
        pid: this.cfg!.taobaoPid,
      },
    );
    return {
      shortUrl: first<string>(data, ["longPwdUrl", "shortUrl", "couponShortUrl", "tkl"], ""),
      couponUrl: first<string>(data, ["couponShortUrl", "couponUrl"], ""),
    };
  }

  async parseAndMatch(content: string): Promise<ParseResult | null> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.taobaoParse,
      { content },
    );
    const goodsId = String(first(data, ["goodsId", "itemId"], ""));
    if (!goodsId) return null;
    return {
      goodsId,
      title: first<string>(data, ["title", "itemTitle"], ""),
      platform: this.key,
    };
  }

  async syncOrders(req: SyncOrdersRequest): Promise<ExternalOrder[]> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.taobaoOrders,
      {
        startTime: req.startTime,
        endTime: req.endTime,
        pageNo: String(req.pageNo ?? 1),
        pageSize: String(req.pageSize ?? 100),
        queryType: "1",
        orderScene: "2",
      },
    );
    return this.pickList(data).map((raw) => {
      const statusRaw = asNumber(first(raw, ["tkStatus", "orderStatus", "status"], 0));
      const commission = asNumber(first(raw, ["pubShareFee", "pubSharePreFee", "commission"], 0));
      return {
        externalId: String(first(raw, ["tradeId", "tradeParentId", "orderId"], "")),
        productTitle: String(first(raw, ["itemTitle", "title"], "")),
        category: "",
        spec: "",
        priceRmb: asNumber(first(raw, ["payPrice", "alipayTotalPrice", "price"], 0)),
        commissionRmb: commission,
        status: String(statusRaw),
        settled: statusRaw === 3,
        paidAt: String(first(raw, ["tkCreateTime", "createTime", "payTime"], "")),
        raw,
      };
    });
  }
}

export class DataokePddAdapter extends DataokeBase implements PlatformAdapter {
  key = "pdd";
  label = "拼多多";

  private toProduct(raw: Record<string, unknown>): Product {
    const title = first<string>(raw, ["goodsName", "goods_name", "title"], "");
    const shopName = first<string>(raw, ["mallName", "mall_name", "shopName"], "");
    const price = asNumber(first(raw, ["minGroupPrice", "min_group_price", "price"], 0));
    const coupon = asNumber(first(raw, ["couponDiscount", "coupon_discount", "couponAmount"], 0));
    const rate = asNumber(first(raw, ["promotionRate", "promotion_rate", "commissionRate"], 0));
    const salesTip = String(first(raw, ["salesTip", "sales_tip", "sales"], ""));
    const sales = asNumber(salesTip.replace(/[^0-9.]/g, ""));
    const flagship = /旗舰|官方|品牌/.test(shopName) || asNumber(first(raw, ["isBrand", "is_brand"], 0)) === 1;
    return {
      externalId: String(first(raw, ["goodsId", "goods_id", "id"], "")),
      title,
      brand: "",
      model: "",
      category: String(first(raw, ["categoryId", "cat_id", "category"], "")),
      spec: "",
      priceYuan: price,
      originalPriceYuan: asNumber(first(raw, ["marketPrice", "market_price"], price)),
      couponYuan: coupon,
      commissionRatePct: rate,
      commissionYuan: Math.round(price * rate) / 100,
      reviewCount: Math.floor(asNumber(first(raw, ["salesTipNum", "sales_tip_num", "volume"], sales))),
      salesCount: sales,
      shopName,
      shopType: flagship ? "flagship" : "pdd-c",
      trusted: flagship,
      imageUrl: String(first(raw, ["goodsImageUrl", "goods_image_url", "imgUrl"], "")),
      itemUrl: String(first(raw, ["goodsUrl", "goods_url"], "")),
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.pddSearch,
      {
        keyword: req.keyWords,
        page: String(req.pageNo ?? 1),
        pageSize: String(req.pageSize ?? 50),
      },
    );
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    return { shortUrl: `https://p.pinduoduo.com/${req.goodsId}` };
  }

  async parseAndMatch(): Promise<ParseResult | null> {
    return null;
  }

  async syncOrders(): Promise<ExternalOrder[]> {
    return [];
  }
}

export class DataokeJdAdapter extends DataokeBase implements PlatformAdapter {
  key = "jd";
  label = "京东";

  private toProduct(raw: Record<string, unknown>): Product {
    const priceInfo = (first(raw, ["priceInfo", "price_info"], {}) ?? {}) as Record<string, unknown>;
    const couponInfo = (first(raw, ["couponInfo", "coupon_info"], {}) ?? {}) as Record<string, unknown>;
    const coupons = first<unknown[]>(couponInfo, ["couponList", "coupon_list"], []);
    const coupon = coupons.length > 0 ? asNumber(first(coupons[0] as Record<string, unknown>, ["discount"], 0)) : 0;
    const shopInfo = (first(raw, ["shopInfo", "shop_info"], {}) ?? {}) as Record<string, unknown>;
    const shopName = first<string>(shopInfo, ["shopName", "shop_name"], "");
    const price = asNumber(first(priceInfo, ["lowestPrice", "lowest_price", "price"], 0));
    const rate = asNumber(first(raw, ["commissionShare", "commission_share", "commissionRate"], 0));
    const selfRun = asNumber(first(raw, ["isSelf", "is_self"], 0)) === 1 || /自营/.test(shopName);
    const reviews = Math.floor(asNumber(first(raw, ["comments", "commentCount", "comment_count", "volume"], 0)));
    return {
      externalId: String(first(raw, ["skuId", "sku_id", "id"], "")),
      title: String(first(raw, ["skuName", "sku_name", "title"], "")),
      brand: "",
      model: "",
      category: String(first(raw, ["categoryId", "cid1", "category"], "")),
      spec: "",
      priceYuan: price,
      originalPriceYuan: asNumber(first(priceInfo, ["price", "lowestPrice"], price)),
      couponYuan: coupon,
      commissionRatePct: rate,
      commissionYuan: Math.round(price * rate) / 100,
      reviewCount: reviews,
      salesCount: Math.floor(asNumber(first(raw, ["inOrderCount30Days", "sales"], 0))),
      shopName,
      shopType: selfRun ? "self-run" : "jd-pop",
      trusted: selfRun,
      imageUrl: String(first(raw, ["imageInfo", "image"], "")),
      itemUrl: String(first(raw, ["url", "itemUrl"], "")),
      shortUrl: "",
      raw,
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const data = await this.request<Record<string, unknown>>(
      this.cfg!.paths.jdSearch,
      {
        keyword: req.keyWords,
        page: String(req.pageNo ?? 1),
        pageSize: String(req.pageSize ?? 50),
      },
    );
    return this.pickList(data)
      .map((raw) => this.toProduct(raw))
      .filter((p) => p.externalId !== "" && p.priceYuan > 0);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    return { shortUrl: `https://u.jd.com/${req.goodsId}` };
  }

  async parseAndMatch(): Promise<ParseResult | null> {
    return null;
  }

  async syncOrders(): Promise<ExternalOrder[]> {
    return [];
  }
}

