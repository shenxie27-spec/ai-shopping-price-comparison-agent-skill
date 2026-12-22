import type { DataokeConfig, HaodankuConfig } from "../config.js";

export type PlatformKey = string;

export interface Product {
  externalId: string;
  title: string;
  brand: string;
  model: string;
  category: string;
  spec: string;
  priceYuan: number;
  originalPriceYuan: number;
  couponYuan: number;
  commissionRatePct: number;
  commissionYuan: number;
  reviewCount: number;
  salesCount: number;
  shopName: string;
  shopType: string;
  trusted: boolean;
  imageUrl: string;
  itemUrl: string;
  shortUrl: string;
  raw: Record<string, unknown>;
}

export interface SearchRequest {
  keyWords: string;
  category?: string;
  specHints?: string[];
  pageNo?: number;
  pageSize?: number;
}

export interface ConvertRequest {
  goodsId: string;
  externalId?: string;
  title?: string;
}

export interface ConvertResult {
  shortUrl: string;
  couponUrl?: string;
  taoWord?: string;
  priceYuan?: number;
  couponYuan?: number;
}

export interface ParseResult {
  goodsId: string;
  title: string;
  priceYuan?: number;
  platform?: PlatformKey;
}

export interface SyncOrdersRequest {
  startTime: string;
  endTime: string;
  pageNo?: number;
  pageSize?: number;
}

export interface ExternalOrder {
  externalId: string;
  productTitle: string;
  category: string;
  spec: string;
  priceRmb: number;
  commissionRmb: number;
  status: string;
  settled: boolean;
  paidAt: string;
  raw: Record<string, unknown>;
}

export interface PlatformInit {
  dataoke: DataokeConfig;
  haodanku: HaodankuConfig;
  provider: "dataoke" | "haodanku";
  platformKey: PlatformKey;
  mock: boolean;
}

export interface PlatformAdapter {
  key: PlatformKey;
  label: string;
  init(init: PlatformInit): Promise<void>;
  search(req: SearchRequest): Promise<Product[]>;
  convert(req: ConvertRequest): Promise<ConvertResult>;
  parseAndMatch(content: string): Promise<ParseResult | null>;
  syncOrders(req: SyncOrdersRequest): Promise<ExternalOrder[]>;
}
