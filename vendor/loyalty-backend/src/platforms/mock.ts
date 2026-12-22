import { sha256Hex } from "../utils/helpers.js";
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

interface CatalogEntry {
  title: string;
  brand: string;
  model: string;
  category: string;
  spec: string;
  price: number;
  original: number;
  coupon: number;
  commissionRatePct: number;
  reviews: number;
  sales: number;
  shopName: string;
  shopType: string;
  idSuffix: string;
}

const CATALOG: CatalogEntry[] = [
  // ===== 纸巾（同品类同规格：3层10卷）=====
  {
    title: "维达超韧抽纸卷纸 3层10卷家用实惠装",
    brand: "维达", model: "", category: "tissue", spec: "3层10卷",
    price: 24.9, original: 39.9, coupon: 5, commissionRatePct: 6,
    reviews: 120000, sales: 80000, shopName: "维达天猫旗舰店", shopType: "tmall", idSuffix: "t-vinda",
  },
  {
    title: "心相印茶语丝享卷纸 3层10卷整箱装",
    brand: "心相印", model: "", category: "tissue", spec: "3层10卷",
    price: 25.9, original: 40.9, coupon: 5, commissionRatePct: 6,
    reviews: 100000, sales: 66000, shopName: "心相印天猫旗舰店", shopType: "tmall", idSuffix: "t-hxy",
  },
  {
    title: "清风原木纯品卷纸 3层10卷家庭装",
    brand: "清风", model: "", category: "tissue", spec: "3层10卷",
    price: 23.9, original: 38.9, coupon: 4, commissionRatePct: 5,
    reviews: 90000, sales: 58000, shopName: "清风天猫旗舰店", shopType: "tmall", idSuffix: "t-qf",
  },
  {
    title: "洁柔可湿水面纸 3层10卷整箱",
    brand: "洁柔", model: "", category: "tissue", spec: "3层10卷",
    price: 26.9, original: 42.9, coupon: 6, commissionRatePct: 6,
    reviews: 70000, sales: 45000, shopName: "洁柔天猫旗舰店", shopType: "tmall", idSuffix: "t-jr",
  },
  {
    title: "植护原木卷纸 3层10卷宿舍家用",
    brand: "植护", model: "", category: "tissue", spec: "3层10卷",
    price: 15.9, original: 29.9, coupon: 3, commissionRatePct: 10,
    reviews: 30000, sales: 90000, shopName: "植护天猫专卖店", shopType: "tmall", idSuffix: "t-zh",
  },
  {
    title: "维达抽纸 3层100抽x3包餐巾纸",
    brand: "维达", model: "", category: "tissue", spec: "3层100抽3包",
    price: 19.9, original: 29.9, coupon: 3, commissionRatePct: 6,
    reviews: 50000, sales: 32000, shopName: "维达天猫旗舰店", shopType: "tmall", idSuffix: "t-vinda-m",
  },
  {
    title: "拼单卷纸 3层10卷低价批发",
    brand: "", model: "", category: "tissue", spec: "3层10卷",
    price: 9.9, original: 19.9, coupon: 2, commissionRatePct: 30,
    reviews: 200000, sales: 300000, shopName: "某某日用专营店", shopType: "taobao-c", idSuffix: "t-cheap",
  },
  // ===== 面包（同品类同规格：1kg）=====
  {
    title: "桃李醇熟切片面包 1kg 早餐吐司整箱",
    brand: "桃李", model: "", category: "bread", spec: "1kg",
    price: 22.8, original: 32.8, coupon: 5, commissionRatePct: 5,
    reviews: 60000, sales: 40000, shopName: "桃李天猫旗舰店", shopType: "tmall", idSuffix: "t-taoli",
  },
  {
    title: "盼盼法式软面包 1kg 整箱早餐代餐",
    brand: "盼盼", model: "", category: "bread", spec: "1kg",
    price: 21.9, original: 31.9, coupon: 4, commissionRatePct: 6,
    reviews: 55000, sales: 36000, shopName: "盼盼天猫旗舰店", shopType: "tmall", idSuffix: "t-panpan",
  },
  {
    title: "曼可顿全麦面包 1kg 健身代餐",
    brand: "曼可顿", model: "", category: "bread", spec: "1kg",
    price: 25.9, original: 35.9, coupon: 3, commissionRatePct: 5,
    reviews: 42000, sales: 26000, shopName: "曼可顿天猫旗舰店", shopType: "tmall", idSuffix: "t-manket",
  },
  {
    title: "达利园软面包 500g 小面包整箱",
    brand: "达利园", model: "", category: "bread", spec: "500g",
    price: 13.9, original: 19.9, coupon: 2, commissionRatePct: 5,
    reviews: 80000, sales: 60000, shopName: "达利园天猫旗舰店", shopType: "tmall", idSuffix: "t-dali",
  },
  {
    title: "杂牌面包 1kg 批发便宜",
    brand: "", model: "", category: "bread", spec: "1kg",
    price: 8.9, original: 15.9, coupon: 1, commissionRatePct: 20,
    reviews: 150000, sales: 200000, shopName: "某某食品专营店", shopType: "taobao-c", idSuffix: "t-bcheap",
  },
  // ===== 手机（同型号）=====
  {
    title: "小米14 5G手机 8GB+256GB 官方旗舰",
    brand: "小米", model: "小米14", category: "phone", spec: "8G256G",
    price: 3299, original: 3599, coupon: 300, commissionRatePct: 2,
    reviews: 90000, sales: 60000, shopName: "小米官方天猫旗舰店", shopType: "tmall", idSuffix: "t-mi14",
  },
  {
    title: "iPhone 15 128GB 苹果手机",
    brand: "苹果", model: "iPhone 15", category: "phone", spec: "128G",
    price: 4799, original: 5999, coupon: 300, commissionRatePct: 1,
    reviews: 70000, sales: 45000, shopName: "Apple天猫旗舰店", shopType: "tmall", idSuffix: "t-ip15",
  },
];

export class MockAdapter implements PlatformAdapter {
  key: string;
  label: string;
  private initState: PlatformInit | null = null;
  private trustedShopTypes: Record<string, string[]> = {
    taobao: ["tmall"],
    pdd: ["flagship"],
    jd: ["self-run"],
  };

  constructor(key: string) {
    this.key = key;
    const labels: Record<string, string> = {
      taobao: "淘宝",
      pdd: "拼多多",
      jd: "京东",
      meituan: "美团",
      amazon: "亚马逊",
      shopee: "虾皮",
    };
    this.label = labels[key] ?? key;
  }

  async init(init: PlatformInit): Promise<void> {
    this.initState = init;
  }

  private platformProduct(entry: CatalogEntry): Product | null {
    const platform = this.key;
    if (platform === "taobao") {
      return this.build(entry, `t-${entry.idSuffix}`, entry.shopType);
    }
    if (platform === "pdd") {
      const isBranded = entry.brand !== "";
      const shopType = isBranded ? "flagship" : "pdd-c";
      const discount = isBranded ? 0.82 : 0.62;
      return this.build(
        {
          ...entry,
          price: Math.round(entry.price * discount * 10) / 10,
          coupon: entry.coupon,
          reviews: Math.floor(entry.reviews * 0.7),
          sales: Math.floor(entry.sales * 0.9),
          shopName: entry.brand ? `${entry.brand}拼多多官方旗舰店` : "拼多多百货店",
        },
        `p-${entry.idSuffix}`,
        shopType,
      );
    }
    if (platform === "jd") {
      const isBranded = entry.brand !== "";
      const shopType = isBranded ? "self-run" : "jd-pop";
      const price = Math.round(entry.price * (isBranded ? 0.93 : 0.7) * 10) / 10;
      return this.build(
        {
          ...entry,
          price,
          coupon: entry.coupon,
          reviews: Math.floor(entry.reviews * 1.25),
          sales: Math.floor(entry.sales * 1.1),
          shopName: isBranded ? `${entry.brand}京东自营旗舰店` : "京东第三方店",
        },
        `j-${entry.idSuffix}`,
        shopType,
      );
    }
    return null;
  }

  private build(entry: CatalogEntry, id: string, shopType: string): Product {
    const trustedTypes = this.trustedShopTypes[this.key] ?? [];
    const price = entry.price;
    return {
      externalId: id,
      title: entry.title,
      brand: entry.brand,
      model: entry.model,
      category: entry.category,
      spec: entry.spec,
      priceYuan: price,
      originalPriceYuan: entry.original,
      couponYuan: entry.coupon,
      commissionRatePct: entry.commissionRatePct,
      commissionYuan: Math.round(price * entry.commissionRatePct) / 100,
      reviewCount: entry.reviews,
      salesCount: entry.sales,
      shopName: entry.shopName,
      shopType,
      trusted: trustedTypes.includes(shopType),
      imageUrl: "",
      itemUrl: `https://item.example.${this.key}/${id}`,
      shortUrl: `https://s.click.moke/${id}`,
      raw: { catalog: entry.idSuffix },
    };
  }

  async search(req: SearchRequest): Promise<Product[]> {
    const kw = req.keyWords.toLowerCase();
    const products: Product[] = [];
    for (const entry of CATALOG) {
      const p = this.platformProduct(entry);
      if (!p) continue;
      const hay = `${entry.title}${entry.category}${entry.brand}${entry.model}`.toLowerCase();
      const categoryHit = req.category ? entry.category === req.category : false;
      const kwHit = kw.split(/\s+/).filter(Boolean).every((token) => hay.includes(token));
      if (categoryHit || kwHit) {
        products.push(p);
      }
    }
    if (products.length === 0) return [];
    return products
      .filter((p) => p.trusted)
      .sort((a, b) => b.reviewCount - a.reviewCount)
      .slice(0, req.pageSize ?? 20);
  }

  async convert(req: ConvertRequest): Promise<ConvertResult> {
    return {
      shortUrl: `https://s.click.moke/${req.goodsId}`,
      priceYuan: undefined,
      couponYuan: undefined,
    };
  }

  async parseAndMatch(content: string): Promise<ParseResult | null> {
    const idMatch = content.match(/(?:t|p|j)-([a-z0-9-]+)/i);
    for (const entry of CATALOG) {
      const p = this.platformProduct(entry);
      if (!p) continue;
      if (content.includes(entry.title.slice(0, 8)) || (idMatch && p.externalId.endsWith(idMatch[1]))) {
        return { goodsId: p.externalId, title: p.title, priceYuan: p.priceYuan, platform: this.key };
      }
    }
    return null;
  }

  async syncOrders(req: SyncOrdersRequest): Promise<ExternalOrder[]> {
    const seed = sha256Hex(`${this.key}:${req.startTime}:${req.endTime}`);
    const entries = CATALOG.slice(0, 3).map((entry, i) => {
      const p = this.platformProduct(entry);
      return { entry, p, i };
    });
    const orders: ExternalOrder[] = entries.map(({ entry, p, i }) => ({
      externalId: `mock-${this.key}-${seed.slice(0, 12)}-${i + 1}`,
      productTitle: entry.title,
      category: entry.category,
      spec: entry.spec,
      priceRmb: p?.priceYuan ?? entry.price,
      commissionRmb: Math.round((p?.commissionYuan ?? 0.5) * 100) / 100,
      status: "已结算",
      settled: true,
      paidAt: req.endTime,
      raw: {},
    }));
    return orders;
  }
}

