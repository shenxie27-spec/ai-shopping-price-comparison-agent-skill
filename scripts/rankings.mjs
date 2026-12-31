/**
 * Category leaderboard generator for the mobile-first shopping page.
 *
 * Structure: 8 first-level categories (no products shown) -> second-level
 * subcategories -> 5 products each, ranked across Taobao/Tmall and PDD by
 * price (45%) + sales volume (55%). Only final picks are converted to sealed
 * buy URLs. Schedule: every 30 minutes (cron on the server).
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
const HISTORY_DIR = path.join(PUBLIC_DIR, "history");
const HISTORY_KEEP = 48;

/**
 * Top-level groups (一级分类) -> subcategories (二级分类, each shows 5 items).
 * `keywords` are short, high-recall Haodanku search terms; `exclude` removes
 * obvious cross-category noise (e.g. men's T-shirts in women's clothing).
 */
export const GROUPS = [
  {
    id: "digital", name: "数码电子", icon: "📱",
    subs: [
      { id: "smartphone", name: "智能手机", keywords: ["智能手机", "5G手机"], exclude: ["非智能", "功能机", "按键"], minPrice: 200 },
      { id: "laptop", name: "笔记本电脑", keywords: ["笔记本电脑", "轻薄本"], exclude: ["螺丝刀", "拆机", "维修", "清灰", "工具", "支架", "电脑包", "贴膜", "散热", "活页本", "作业本", "错题本", "记事本", "本子", "文具"], minPrice: 500, minSales: 50 },
      { id: "bluetooth-earbuds", name: "蓝牙耳机", keywords: ["蓝牙耳机"] },
      { id: "tablet", name: "平板电脑", keywords: ["平板电脑"], minPrice: 150, minSales: 20 },
      { id: "smart-watch", name: "智能手表", keywords: ["智能手表"], require: ["手表"], exclude: ["手环", "表带", "表链", "贴膜", "保护膜", "充电线", "充电器", "支架", "保护壳", "表壳", "配件"] },
      { id: "smart-band", name: "智能手环", keywords: ["智能手环"], require: ["手环"], exclude: ["表带", "腕带", "贴膜", "保护膜", "充电线", "充电器", "支架", "保护壳", "配件"] },
      { id: "ai-glasses", name: "AI眼镜", keywords: ["AI眼镜", "智能眼镜"], exclude: ["清洁", "湿巾", "擦拭", "防近视", "矫正", "老花", "偏光", "太阳镜"] },
      { id: "action-camera", name: "运动相机", keywords: ["运动相机"], exclude: ["内存卡", "SD卡", "存储卡", "租赁", "租", "电池", "充电器", "保护壳", "数据线", "支架"] },
    ],
  },
  {
    id: "phone-accessories", name: "手机配件", icon: "🔌",
    subs: [
      { id: "phone-case", name: "手机壳", keywords: ["手机壳"] },
      { id: "screen-protector", name: "钢化膜/AR增透膜", keywords: ["钢化膜", "AR增透膜"] },
      { id: "charger-cable", name: "充电器/数据线", keywords: ["充电器", "数据线"] },
      { id: "power-bank", name: "移动电源（充电宝）", keywords: ["充电宝", "移动电源"] },
      { id: "phone-holder", name: "手机支架（磁吸/车载）", keywords: ["手机支架", "车载支架"] },
      { id: "privacy-film", name: "防窥膜", keywords: ["防窥膜", "手机防窥膜", "防窥钢化膜"], require: ["手机", "屏幕", "iPhone", "华为", "小米", "苹果", "vivo", "OPPO", "荣耀", "三星"], exclude: ["窗", "墙", "玻璃贴", "浴室", "办公室", "卫生间", "贴纸", "磨砂"] },
      { id: "phone-strap", name: "手机挂绳", keywords: ["手机挂绳", "手机挂件"] },
    ],
  },
  {
    id: "appliances", name: "家用电器", icon: "🔧",
    subs: [
      { id: "rice-cooker", name: "电饭煲", keywords: ["电饭煲"] },
      { id: "hair-dryer", name: "吹风机", keywords: ["吹风机"] },
      { id: "electric-kettle", name: "热水壶", keywords: ["电热水壶", "烧水壶"], exclude: ["除垢剂", "除水垢", "清洁剂", "去水垢", "水垢", "清洗剂", "清洁片", "泡腾片", "柠檬酸", "除垢", "配件", "底座", "耦合器", "开关"] },
      { id: "air-conditioner", name: "空调", keywords: ["空调"], exclude: ["空调被", "空调毯", "空调扇", "电池", "遥控器", "清洁剂", "清洗剂", "消毒", "挡风板", "导风板", "防直吹", "空调罩", "滤网", "滤芯"] },
      { id: "fridge", name: "冰箱", keywords: ["冰箱", "电冰箱", "双门冰箱"], exclude: ["清洁剂", "除菌", "保鲜袋", "保鲜膜", "冰箱贴", "除味", "除臭", "活性炭", "收纳", "整理盒", "冰箱罩", "冰箱垫"] },
      { id: "washer", name: "洗衣机", keywords: ["洗衣机", "全自动洗衣机", "滚筒洗衣机"], exclude: ["吸色片", "吸色纸", "清洁剂", "清洗剂", "除垢", "除菌", "防串色", "洗衣片", "洗衣袋", "洗衣机罩", "洗衣机底座", "洗衣机支架", "洗衣杯"] },
      { id: "tv", name: "电视", keywords: ["电视机"] },
      { id: "floor-robot", name: "扫地机器人", keywords: ["扫地机器人"], require: ["扫地机器人"], exclude: ["拖布", "滚刷", "滤网", "滤芯", "清洁液", "清洗液", "耗材", "尘袋", "边刷", "电池", "充电座", "配件"] },
      { id: "floor-washer", name: "洗地机", keywords: ["洗地机"], require: ["洗地机"], exclude: ["清洁液", "清洗液", "清洁剂", "滚刷", "滤网", "滤芯", "耗材", "吸头", "拖布", "电池", "充电座", "配件"] },
      { id: "washer-dryer", name: "洗烘一体机", keywords: ["洗烘一体机"] },
      { id: "air-purifier", name: "空气净化器", keywords: ["空气净化器"] },
    ],
  },
  {
    id: "women", name: "女装", icon: "👗",
    subs: [
      { id: "dress", name: "连衣裙", keywords: ["连衣裙"] },
      { id: "down-jacket-w", name: "羽绒服", keywords: ["羽绒服 女", "女羽绒服"] },
      { id: "tshirt-w", name: "T恤", keywords: ["女T恤", "T恤 女"] },
      { id: "pants-w", name: "休闲裤", keywords: ["女休闲裤", "休闲裤 女"] },
      { id: "knit-sweater-w", name: "毛针织衫", keywords: ["针织衫 女", "毛衣 女"] },
      { id: "wool-coat-w", name: "毛呢外套", keywords: ["毛呢外套 女", "呢子大衣 女"] },
      { id: "shirt-w", name: "衬衫", keywords: ["衬衫 女", "女衬衫"] },
      { id: "outfit-w", name: "时尚套装", keywords: ["女装套装", "时尚套装 女"] },
    ],
  },
  {
    id: "men", name: "男装", icon: "👕",
    subs: [
      { id: "down-jacket-m", name: "羽绒服", keywords: ["羽绒服 男", "男羽绒服"] },
      { id: "jacket-m", name: "夹克", keywords: ["夹克 男", "男夹克"] },
      { id: "pants-m", name: "休闲裤", keywords: ["休闲裤 男", "男休闲裤"] },
      { id: "hoodie-m", name: "卫衣", keywords: ["卫衣 男", "男卫衣"] },
      { id: "tshirt-m", name: "T恤", keywords: ["男T恤", "T恤 男"] },
      { id: "padded-coat-m", name: "棉衣", keywords: ["棉衣 男", "男棉服"] },
      { id: "knit-m", name: "针织衫", keywords: ["针织衫 男", "男毛衣"] },
    ],
  },
  {
    id: "shoes", name: "鞋靴", icon: "👟",
    subs: [
      { id: "casual-sneakers", name: "运动休闲鞋", keywords: ["运动休闲鞋"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿"] },
      { id: "running-shoes", name: "跑步鞋", keywords: ["跑步鞋"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿"] },
      { id: "canvas-shoes", name: "板鞋", keywords: ["板鞋"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿"] },
      { id: "basketball-shoes", name: "篮球鞋", keywords: ["篮球鞋"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿", "篮球架", "篮球服", "篮球包"] },
      { id: "slippers", name: "拖鞋/凉拖", keywords: ["拖鞋", "凉拖"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿", "拖鞋架", "拖鞋收纳"] },
      { id: "chunky-sneakers", name: "老爹鞋", keywords: ["老爹鞋"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿"] },
      { id: "boots", name: "德训鞋/马丁靴", keywords: ["德训鞋", "马丁靴"], exclude: ["童鞋", "儿童", "宝宝", "男童", "女童", "婴童", "幼儿"] },
    ],
  },
  {
    id: "food", name: "食品饮料", icon: "🥛",
    subs: [
      { id: "water", name: "包装饮用水", keywords: ["矿泉水", "饮用水"] },
      { id: "tea-drink", name: "茶饮料（无糖茶）", keywords: ["无糖茶", "茶饮料"] },
      { id: "juice", name: "果汁/果蔬汁", keywords: ["果汁", "果蔬汁"] },
      { id: "biscuits", name: "饼干/膨化食品", keywords: ["饼干", "薯片"] },
      { id: "nuts", name: "坚果炒货", keywords: ["坚果", "炒货"] },
      { id: "soda", name: "碳酸饮料", keywords: ["可乐", "碳酸饮料"] },
      { id: "energy-drink", name: "功能饮料", keywords: ["功能饮料", "红牛"] },
      { id: "herbal-water", name: "中式养生水", keywords: ["中式养生水", "养生水"] },
    ],
  },
  {
    id: "seasoning", name: "调味料", icon: "🧂",
    subs: [
      { id: "soy-sauce", name: "酱油", keywords: ["酱油", "生抽", "老抽"], exclude: ["酱油碟", "酱油瓶", "酱油壶", "调味瓶"] },
      { id: "vinegar", name: "食醋", keywords: ["食醋", "陈醋", "香醋"], exclude: ["醋碟", "醋瓶", "醋壶"] },
      { id: "salt", name: "食盐", keywords: ["食用盐", "食盐"], exclude: ["沐浴盐", "热敷", "粗盐", "盐袋", "盐灯"] },
      { id: "cooking-oil", name: "食用油", keywords: ["食用油", "花生油", "菜籽油"], exclude: ["油壶", "喷油瓶", "油污", "清洁剂", "滤油壶", "油瓶"] },
      { id: "oyster-sauce", name: "蚝油", keywords: ["蚝油"], exclude: ["蚝油瓶", "挤压瓶", "瓶嘴"] },
      { id: "cooking-wine", name: "料酒", keywords: ["料酒"], exclude: ["料酒瓶"] },
      { id: "sugar", name: "白糖/红糖/冰糖", keywords: ["白糖", "红糖", "冰糖"], exclude: ["糖罐", "糖果", "糖盒", "糖纸"] },
      { id: "chicken-essence", name: "鸡精/味精", keywords: ["鸡精", "味精"], exclude: ["鸡精罐", "味精瓶", "储物罐", "调料罐"] },
      { id: "chili-sauce", name: "辣椒酱", keywords: ["辣椒酱", "辣酱"], exclude: ["辣椒酱瓶", "酱瓶"] },
      { id: "spices", name: "胡椒粉/香辛料", keywords: ["胡椒粉", "香辛料", "五香粉", "黑胡椒"], exclude: ["研磨器", "研磨瓶", "胡椒罐"] },
    ],
  },
  {
    id: "alcohol", name: "酒类", icon: "🍶",
    subs: [
      { id: "baijiu", name: "白酒", keywords: ["白酒"] },
      { id: "beer", name: "啤酒（含精酿）", keywords: ["啤酒", "精酿啤酒"] },
      { id: "cocktail", name: "预调鸡尾酒", keywords: ["预调鸡尾酒", "鸡尾酒"] },
      { id: "fruit-wine", name: "果酒/低度酒", keywords: ["果酒", "低度酒"], exclude: ["酒杯", "酒具", "开瓶器", "醒酒器", "酒瓶"] },
      { id: "grape-wine", name: "葡萄酒", keywords: ["葡萄酒", "红酒"] },
      { id: "whisky", name: "洋酒/威士忌", keywords: ["威士忌", "洋酒"] },
      { id: "yellow-wine", name: "黄酒", keywords: ["黄酒", "绍兴黄酒", "花雕酒", "加饭酒", "古越龙山黄酒", "女儿红黄酒"], exclude: ["料酒", "烹饪", "调味", "做菜", "去腥", "酒曲", "米酒", "醪糟", "甜酒酿", "酒酿", "煮鸡蛋", "泡脚", "做菜用", "炒菜用", "烧菜", "炒菜", "厨用", "厨房", "红烧", "炖肉", "炖菜", "烧鱼", "煮菜", "卤味", "腌肉", "泡菜", "入菜", "佐餐", "烹调用"] },
      { id: "rice-wine", name: "米酒", keywords: ["米酒", "糯米酒", "孝感米酒", "甜酒酿", "醪糟", "米酒 饮用"], exclude: ["料酒", "烹饪", "调味", "做菜", "去腥", "酒曲", "密封罐", "发酵容器", "容器", "酒罐", "玻璃罐", "保鲜盒", "储物", "罐子", "酒坛", "坛子", "酒瓶", "瓶子", "酒杯", "酒具", "汤勺", "酒勺", "勺"] },
      { id: "gift-wine", name: "年份/礼盒酒", keywords: ["年份酒", "白酒礼盒装", "送礼白酒礼盒", "葡萄酒礼盒装", "红酒礼盒装", "洋酒礼盒", "威士忌礼盒", "黄酒礼盒", "白酒 礼盒 52度", "过年送礼白酒", "送礼酒"], require: ["礼盒", "年份", "送礼", "礼装"], exclude: ["空盒", "空盒", "包装盒", "包装袋", "礼品袋", "手提袋", "袋子", "纸盒", "木盒", "红酒盒", "酒盒", "酒瓶", "酒杯", "酒具", "开瓶器", "醒酒器", "分酒器", "礼袋", "包装", "酒心", "酒味", "酒酿", "酒曲", "料酒", "下酒", "酒柜", "酒架", "酒杯", "酒壶", "酒坛", "坛子", "酒桶", "酒塞", "酒刀", "酒贴", "酒标", "酒嘴"] },
    ],
  },
  {
    id: "soft-decoration", name: "软装", icon: "🛋️",
    subs: [
      { id: "sofa", name: "沙发", keywords: ["沙发", "布艺沙发", "实木沙发", "真皮沙发"], exclude: ["沙发套", "沙发垫", "沙发罩", "沙发巾", "沙发毯", "沙发枕", "沙发靠", "沙发盖", "婴儿", "宝宝", "儿童", "学坐", "充气"] },
      { id: "bed", name: "床", keywords: ["实木床", "双人床", "单人床", "布艺床", "皮床"], exclude: ["床单", "床罩", "床品", "床垫", "床笠", "床上", "床毯", "床围", "床铃", "床刷", "床边毯", "床头柜", "折叠床", "拼接床", "儿童床", "延长"] },
      { id: "mattress", name: "床垫", keywords: ["床垫", "椰棕床垫", "弹簧床垫", "乳胶床垫"], exclude: ["床垫套", "床垫保护", "床垫罩"] },
      { id: "wardrobe", name: "衣柜", keywords: ["衣柜", "实木衣柜", "推拉门衣柜", "布衣柜"], exclude: ["衣柜垫", "衣柜贴", "衣柜灯", "衣柜顶", "配件", "零件", "挂钩", "挂杆", "连接头", "支架", "横轨", "竖轨", "横梁", "衣帽间"] },
      { id: "dressing-table", name: "梳妆台", keywords: ["梳妆台", "化妆台", "梳妆桌"], exclude: ["梳妆镜", "化妆镜", "梳妆椅", "梳妆凳", "收纳盒", "置物架", "收纳架", "化妆品"] },
      { id: "dining-table", name: "餐桌", keywords: ["餐桌", "实木餐桌", "折叠餐桌"], exclude: ["餐桌布", "餐桌垫", "桌布", "餐垫", "餐桌套", "餐桌转盘", "餐桌罩", "户外", "露营", "摆摊", "车载", "菜罩", "盖罩", "饭菜罩", "防虫网"] },
      { id: "dining-chair", name: "餐椅", keywords: ["餐椅", "实木餐椅", "餐椅家用"], exclude: ["餐椅垫", "餐椅套", "椅垫", "椅套", "宝宝", "婴儿", "儿童", "幼儿园", "塑料"] },
      { id: "coffee-table", name: "茶几", keywords: ["茶几", "实木茶几", "茶几桌"], exclude: ["茶几垫", "茶几布", "茶几套", "茶几桌布", "果盘", "水果", "糖果", "干果", "小推车", "置物架"] },
      { id: "tv-stand", name: "电视柜", keywords: ["电视柜", "实木电视柜", "电视柜现代"], exclude: ["电视柜垫", "电视柜布"] },
      { id: "desk", name: "书桌/电脑桌", keywords: ["书桌", "电脑桌", "实木书桌"], exclude: ["书桌垫", "书桌套", "桌布", "床边桌", "小桌"] },
    ],
  },
];

const FEMALE_WORDS = ["男", "男士", "男款", "男装", "男友", "男式"];
const MALE_WORDS = ["女", "女士", "女款", "女装", "女友", "女式"];
const ALL_SUBS = GROUPS.flatMap((g) => g.subs.map((s) => ({ ...s, groupId: g.id, groupName: g.name })));

function round(n, d = 2) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  const k = 10 ** d;
  return Math.round(x * k) / k;
}

/** Map the original adapter's Product shape into a compact leaderboard row. */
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

/** Relative-to-pool score: lower price (45%) + higher sales volume (55%), both log-scaled. */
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

function matchesSub(item, sub, { relax = false } = {}) {
  const text = item.title || "";
  if (sub.groupId === "women" && FEMALE_WORDS.some((w) => text.includes(w))) return false;
  if (sub.groupId === "men" && MALE_WORDS.some((w) => text.includes(w))) return false;
  if (sub.exclude?.some((w) => text.includes(w))) return false;
  if (sub.require?.length && !sub.require.some((w) => text.includes(w))) return false;
  if (!relax) {
    if (sub.minPrice && item.price < sub.minPrice) return false;
    if (sub.minSales && item.sales < sub.minSales) return false;
  }
  return true;
}

function titleKey(x) {
  return String(x.title).replace(/\s+/g, "").toLowerCase().slice(0, 28);
}

function pickTop(items, n, used = new Set()) {
  const ranked = rankItems(items);
  const seen = new Set();
  const seenTitle = new Set();
  const byPlatform = { taobao: 0, pdd: 0 };
  const sorted = ranked
    .filter((x) => {
      const k = `${x.platform}:${x.goodsId}`;
      if (seen.has(k) || used.has(k)) return false;
      seen.add(k);
      const tk = titleKey(x);
      if (seenTitle.has(tk)) return false;
      seenTitle.add(tk);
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

/** Rank by sales volume (used by the 销量 TOP10 leaderboards). */
function pickTopBySales(items, n, used = new Set()) {
  const seen = new Set();
  const seenTitle = new Set();
  return [...items]
    .sort((a, b) => b.sales - a.sales || a.price - b.price)
    .filter((x) => {
      const k = `${x.platform}:${x.goodsId}`;
      if (seen.has(k) || used.has(k)) return false;
      seen.add(k);
      const tk = titleKey(x);
      if (seenTitle.has(tk)) return false;
      seenTitle.add(tk);
      return true;
    })
    .slice(0, n);
}

function displaySales(n) {
  const x = Number(n) || 0;
  if (x >= 10000) return `${(x / 10000).toFixed(x >= 100000 ? 0 : 1).replace(/\.0$/, "")}万+`;
  return String(x);
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function countPlatforms(groups) {
  const counts = { taobao: 0, pdd: 0 };
  for (const group of groups) {
    for (const sub of group.subcategories) {
      for (const item of sub.items) counts[item.platform] = (counts[item.platform] || 0) + 1;
    }
  }
  return counts;
}

/**
 * Publish guard: never overwrite the last good rankings when a platform
 * silently disappears, a subcategory is short, or too many upstream calls fail.
 */
function validateRankings(doc, platformCounts) {
  const issues = [];
  const expected = ALL_SUBS.reduce((sum, x) => sum + (x.topN || 5), 0);
  if (doc.totalItems !== expected) issues.push(`商品数 ${doc.totalItems} != 预期 ${expected}`);
  for (const group of doc.groups) {
    for (const sub of group.subcategories) {
      const want = sub.topN || 5;
      if (sub.items.length !== want) issues.push(`${group.name}/${sub.name} 只有 ${sub.items.length} 件（预期 ${want}）`);
    }
  }
  if ((platformCounts.pdd || 0) < 30) issues.push(`拼多多仅 ${platformCounts.pdd || 0} 件，疑似渠道静默失败`);
  if ((platformCounts.taobao || 0) < 50) issues.push(`淘宝仅 ${platformCounts.taobao || 0} 件，疑似渠道异常`);
  if (doc.warnings.length > 20) issues.push(`上游告警 ${doc.warnings.length} 条，超过阈值`);
  return { ok: issues.length === 0, issues };
}

/**
 * 失败告警钩子。默认写本地告警文件（history/alerts.jsonl）；
 * 配置以下任一环境变量后还会推送：
 *   DSH_ECOM_REBATE_ALERT_WEBHOOK  通用 webhook，POST JSON {text}
 *   DSH_ECOM_REBATE_ALERT_BARK     Bark URL 前缀（https://api.day.app/<key>）
 */
async function sendAlert(title, detail) {
  const line = `${new Date().toISOString()} ${title} ${detail}`;
  try {
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
    fs.appendFileSync(path.join(HISTORY_DIR, "alerts.jsonl"), line + "\n", "utf8");
  } catch {
    // local alert log is best-effort
  }
  const webhook = process.env.DSH_ECOM_REBATE_ALERT_WEBHOOK || "";
  const bark = process.env.DSH_ECOM_REBATE_ALERT_BARK || "";
  const text = `${title}\n${detail}`.slice(0, 1800);
  try {
    if (webhook) {
      await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(10_000),
      });
    } else if (bark) {
      await fetch(`${bark.replace(/\/+$/, "")}/${encodeURIComponent(title)}/${encodeURIComponent(detail.slice(0, 900))}`, {
        signal: AbortSignal.timeout(10_000),
      });
    }
  } catch (err) {
    console.error(`[rankings] alert delivery failed: ${err?.message || err}`);
  }
}

/** Shared keyword cache so overlapping subcategories don't re-query upstream. */
function createSearchCache(runtime, warnings) {
  const cache = new Map();
  return async function fetchKeyword(platform, keyword) {
    const key = `${platform}:${keyword}`;
    if (cache.has(key)) return cache.get(key);
    const adapter = runtime.registry.get(platform);
    if (!adapter) return [];
    let rows = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        rows = await adapter.search({ keyWords: keyword, pageSize: 20 });
        if (Array.isArray(rows) && rows.length > 0) break;
      } catch (err) {
        if (attempt === 1) {
          const c = classifyUpstreamError(err);
          warnings.push({ platform, keyword, code: c.code, message: err?.message || String(err) });
        }
      }
    }
    const out = (rows || []).map((p) => normalizeProduct(platform, p)).filter(Boolean);
    cache.set(key, out);
    return out;
  };
}

async function convertItem(ownerState, runtime, item) {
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
      if (attempt === 1) {
        return { buyUrl: null, linkError: { code: classifyUpstreamError(err).code, message: err?.message || String(err) } };
      }
    }
  }
  return { buyUrl: null };
}

async function mapWithConcurrency(items, limit, fn) {
  let idx = 0;
  const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

export async function generateRankings({ write = true, now = new Date(), searchConcurrency = 8, convertConcurrency = 8 } = {}) {
  const ownerState = loadOwnerState();
  if (!ownerState || ownerState.invalid) throw new Error(`服务端签名校验失败：${ownerState?.reason || "not configured"}`);
  const verified = verifyOwnerLock(ownerState.lock);
  if (!verified.ok) throw new Error(`签名锁校验失败：${verified.reason}`);
  const runtime = await createLoyaltyRuntime(ownerState);
  const warnings = [];
  const fetchKeyword = createSearchCache(runtime, warnings);

  // Collect unique (platform, keyword) queries across all subcategories.
  const queries = [];
  for (const sub of ALL_SUBS) {
    for (const kw of sub.keywords) {
      for (const platform of ["taobao", "pdd"]) queries.push({ platform, keyword: kw });
    }
  }
  const seenQuery = new Set();
  const uniqueQueries = queries.filter((q) => {
    const k = `${q.platform}:${q.keyword}`;
    if (seenQuery.has(k)) return false;
    seenQuery.add(k);
    return true;
  });
  await mapWithConcurrency(uniqueQueries, searchConcurrency, async (q) => {
    await fetchKeyword(q.platform, q.keyword);
  });
  console.log(`[rankings] searched ${uniqueQueries.length} platform-keyword combinations`);

  // Build each second-level list (normally 5 items; TOP10 lists use 10 by sales),
  // then deduplicate conversion targets.
  const subResults = [];
  const usedGoods = new Set();
  for (const sub of ALL_SUBS) {
    const pool = [];
    for (const kw of sub.keywords) {
      for (const platform of ["taobao", "pdd"]) {
        const rows = await fetchKeyword(platform, kw);
        for (const item of rows) pool.push({ keyword: kw, ...item });
      }
    }
    const limit = sub.topN || 5;
    // Strict pass first (excludes + minPrice/minSales); if not enough candidates,
    // relax minPrice/minSales but still keep excludes/require; lastly fall back to pool.
    let filtered = pool.filter((x) => matchesSub(x, sub));
    let relaxLevel = "strict";
    if (filtered.length < limit) {
      const relaxed = pool.filter((x) => matchesSub(x, sub, { relax: true }));
      if (relaxed.length > filtered.length) {
        filtered = relaxed;
        relaxLevel = "relaxed-price-sales";
      }
    }
    const base = filtered.length >= limit ? filtered : pool;
    if (filtered.length < limit) relaxLevel = "pool-fallback";
    const deduped = [...new Map(base.map((x) => [`${x.platform}:${x.goodsId}`, x])).values()];
    const medianPrice = round(median(deduped.map((x) => x.price)));
    let picked = sub.rank === "sales" ? pickTopBySales(deduped, limit) : pickTop(deduped, limit, usedGoods);
    // Make sure usedGoods doesn't leave the subcategory short: fall back to unused duplicates only if needed.
    if (picked.length < limit) {
      const remaining = deduped.filter((x) => !usedGoods.has(`${x.platform}:${x.goodsId}`));
      picked = sub.rank === "sales" ? pickTopBySales(remaining, limit) : pickTop(remaining, limit);
    }
    for (const item of picked) usedGoods.add(`${item.platform}:${item.goodsId}`);
    const chosen = picked.map((item) => ({
      ...item,
      belowMedianPct: medianPrice > 0 ? round((1 - item.price / medianPrice) * 100, 0) : 0,
    }));
    subResults.push({
      sub,
      chosen,
      poolSize: filtered.length,
      relaxLevel,
      stats: { sampleCount: deduped.length, medianPrice },
    });
  }

  const uniqueItems = new Map();
  for (const { chosen } of subResults) {
    for (const item of chosen) uniqueItems.set(`${item.platform}:${item.goodsId}`, item);
  }
  const allItems = [...uniqueItems.values()];
  console.log(`[rankings] picked ${allItems.length} unique items across ${subResults.length} subcategories`);
  const converted = await mapWithConcurrency(allItems, convertConcurrency, (item) => convertItem(ownerState, runtime, item));
  const sealedByKey = new Map(allItems.map((item, i) => [`${item.platform}:${item.goodsId}`, converted[i]]));

  const groups = GROUPS.map((g) => ({
    id: g.id,
    name: g.name,
    icon: g.icon,
    updatedAt: now.toISOString(),
    subcategories: subResults
      .filter((r) => r.sub.groupId === g.id)
      .map(({ sub, chosen, poolSize, stats, relaxLevel }) => ({
        id: sub.id,
        name: sub.name,
        keywords: sub.keywords,
        ...(sub.description ? { description: sub.description } : {}),
        updatedAt: now.toISOString(),
        poolSize,
        topN: sub.topN || 5,
        rank: sub.rank || "value",
        relaxLevel: relaxLevel || "strict",
        stats,
        itemCount: chosen.length,
        items: chosen.map((item) => ({
          ...item,
          salesLabel: displaySales(item.sales),
          ...(sealedByKey.get(`${item.platform}:${item.goodsId}`) || { buyUrl: null }),
        })),
      })),
  }));

  const totalItems = groups.reduce((s, g) => s + g.subcategories.reduce((a, c) => a + c.items.length, 0), 0);
  const platformCounts = countPlatforms(groups);
  for (const g of groups) {
    const platforms = new Set(g.subcategories.flatMap((s) => s.items.map((i) => i.platform)));
    g.onlyTaobao = platforms.size === 1 && platforms.has("taobao");
    for (const s of g.subcategories) {
      const ps = new Set(s.items.map((i) => i.platform));
      if (ps.size === 1 && ps.has("taobao")) s.onlyTaobao = true;
    }
  }
  const doc = {
    version: 3,
    generatedAt: now.toISOString(),
    schedule: "every 30 minutes (cron on the server)",
    rankingRule: "综合淘宝/天猫与拼多多的券后价和销量（对数归一化，价格 45%、销量 55%，单平台最多 3 件）；belowMedianPct 为相对本次同类候选池中位价的低幅",
    groupCount: groups.length,
    subcategoryCount: ALL_SUBS.length,
    totalItems,
    platformCounts,
    warnings: warnings.slice(0, 60),
    groups,
  };
  doc.groupFiles = Object.fromEntries(
    groups.map((g) => {
      return [g.id, `rankings-${g.id}.json`];
    }),
  );
  const validation = validateRankings(doc, platformCounts);
  doc.validation = { ok: validation.ok, issues: validation.issues };
  if (write && !validation.ok) {
    await sendAlert("榜单校验失败", `未覆盖旧文件：${validation.issues.join("；")}`);
    throw new Error(`榜单校验失败，未覆盖旧文件：${validation.issues.join("；")}`);
  }
  if (write) {
    // 价格历史趋势：每个二级品类记录中位价与最低价，追加到 history/trend.jsonl。
    try {
      fs.mkdirSync(HISTORY_DIR, { recursive: true });
      const snapshot = {
        generatedAt: doc.generatedAt,
        groups: groups.map((g) => ({
          id: g.id,
          name: g.name,
          subcategories: g.subcategories.map((s) => ({
            id: s.id,
            name: s.name,
            medianPrice: s.stats?.medianPrice || 0,
            sampleCount: s.stats?.sampleCount || 0,
            minPrice: s.items.length ? Math.min(...s.items.map((i) => i.price)) : 0,
            itemCount: s.items.length,
          })),
        })),
      };
      fs.appendFileSync(path.join(HISTORY_DIR, "trend.jsonl"), JSON.stringify(snapshot) + "\n", "utf8");
      // trend.jsonl 追加记录保留最近 48 份快照，避免无限增长。
      const lines = fs.readFileSync(path.join(HISTORY_DIR, "trend.jsonl"), "utf8").split("\n").filter(Boolean);
      if (lines.length > HISTORY_KEEP) fs.writeFileSync(path.join(HISTORY_DIR, "trend.jsonl"), lines.slice(-HISTORY_KEEP).join("\n") + "\n", "utf8");
    } catch (err) {
      console.error(`[rankings] history write failed: ${err?.message || err}`);
    }
    // 与上一份榜单对比：二级品类中位价涨跌超过 30% 时告警。
    try {
      const previousRaw = fs.readFileSync(OUTPUT_FILE, "utf8");
      const previous = JSON.parse(previousRaw);
      const prevMedian = new Map();
      for (const g of previous.groups || []) {
        for (const s of g.subcategories || []) prevMedian.set(s.id, s.stats?.medianPrice || 0);
      }
      const alerts = [];
      for (const g of groups) {
        for (const s of g.subcategories) {
          const prev = prevMedian.get(s.id);
          if (prev > 0) {
            const change = (s.stats.medianPrice - prev) / prev;
            if (Math.abs(change) >= 0.3) alerts.push(`${g.name}/${s.name} 中位价${change > 0 ? "上涨" : "下降"}${Math.round(Math.abs(change) * 100)}%（¥${prev} → ¥${s.stats.medianPrice}）`);
          }
        }
      }
      if (alerts.length) await sendAlert("榜单价格波动告警", alerts.join("；").slice(0, 1500));
    } catch (err) {
      if (!(err instanceof SyntaxError) && err?.code !== "ENOENT") {
        console.error(`[rankings] trend compare failed: ${err?.message || err}`);
      }
    }
    const tmp = `${OUTPUT_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc), "utf8");
    fs.renameSync(tmp, OUTPUT_FILE);
    // Per-group shards for mobile: index (light) + one file per top-level group.
    for (const g of groups) {
      const shard = { version: doc.version, generatedAt: doc.generatedAt, schedule: doc.schedule, rankingRule: doc.rankingRule, group: g };
      const shardTmp = path.join(PUBLIC_DIR, `rankings-${g.id}.json.tmp`);
      fs.writeFileSync(shardTmp, JSON.stringify(shard), "utf8");
      fs.renameSync(shardTmp, path.join(PUBLIC_DIR, `rankings-${g.id}.json`));
    }
    const index = {
      version: doc.version,
      generatedAt: doc.generatedAt,
      schedule: doc.schedule,
      rankingRule: doc.rankingRule,
      groupCount: doc.groupCount,
      subcategoryCount: doc.subcategoryCount,
      totalItems: doc.totalItems,
      platformCounts: doc.platformCounts,
      validation: doc.validation,
      warnings: doc.warnings,
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        icon: g.icon,
        updatedAt: g.updatedAt,
        onlyTaobao: Boolean(g.onlyTaobao),
        file: `rankings-${g.id}.json`,
        subcategories: g.subcategories.map((s) => ({
          id: s.id, name: s.name, itemCount: s.itemCount, topN: s.topN, rank: s.rank, poolSize: s.poolSize, relaxLevel: s.relaxLevel,
          onlyTaobao: Boolean(s.onlyTaobao),
        })),
      })),
    };
    fs.writeFileSync(path.join(PUBLIC_DIR, "rankings-index.json.tmp"), JSON.stringify(index), "utf8");
    fs.renameSync(path.join(PUBLIC_DIR, "rankings-index.json.tmp"), path.join(PUBLIC_DIR, "rankings-index.json"));
    console.log(`[rankings] wrote ${OUTPUT_FILE} (${fs.statSync(OUTPUT_FILE).size} bytes), warnings=${warnings.length}, totalItems=${totalItems}, platforms=${JSON.stringify(platformCounts)}`);
  }
  return doc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateRankings().then(() => process.exit(0)).catch((err) => {
    console.error("[rankings] failed:", err);
    process.exit(1);
  });
}
