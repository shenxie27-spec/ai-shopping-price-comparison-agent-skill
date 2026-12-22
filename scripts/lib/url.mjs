const SHOPPING_HOSTS = [
  "taobao.com",
  "tmall.com",
  "tb.cn",
  "jd.com",
  "jd.hk",
  "pinduoduo.com",
  "yangkeduo.com",
  "pdd.cn",
];

function endsWithHost(host, suffix) {
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function hostPlatform(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (endsWithHost(host, "taobao.com") || endsWithHost(host, "tmall.com") || endsWithHost(host, "tb.cn")) {
    return "taobao";
  }
  if (endsWithHost(host, "jd.com") || endsWithHost(host, "jd.hk")) return "jd";
  if (endsWithHost(host, "pinduoduo.com") || endsWithHost(host, "yangkeduo.com") || endsWithHost(host, "pdd.cn")) {
    return "pdd";
  }
  return null;
}

export function isShoppingHost(hostname) {
  return hostPlatform(hostname) !== null;
}

export function extractFirstUrl(text) {
  const m = String(text || "").match(/https?:\/\/[^\s"'<>]+/i);
  if (!m) return null;
  return m[0].replace(/[），。；、】》」』]+$/g, "");
}

/**
 * Extract platform + goods id from a product URL. Short links (tb.cn / u.jd.com /
 * p.pinduoduo.com) need to be resolved first with fetchProductPage().
 */
export function parseProductUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const platform = hostPlatform(host);
  const href = u.href;
  let goodsId = null;
  if (platform === "taobao") {
    goodsId =
      u.searchParams.get("id") ||
      u.searchParams.get("itemid") ||
      u.searchParams.get("item_id") ||
      href.match(/[?&](?:id|itemid|item_id)=(\d+)/i)?.[1] ||
      href.match(/\/(?:item|goods)\/(\d+)\.html/i)?.[1] ||
      null;
  } else if (platform === "jd") {
    goodsId =
      href.match(/item\.(?:m\.)?jd\.com\/(?:product\/)?(\d+)\.html/i)?.[1] ||
      href.match(/item\.jd\.hk\/(\d+)\.html/i)?.[1] ||
      u.searchParams.get("skuId") ||
      u.searchParams.get("sku") ||
      u.searchParams.get("wareId") ||
      href.match(/ware\/view\.action.*?wareId=(\d+)/i)?.[1] ||
      null;
  } else if (platform === "pdd") {
    goodsId =
      u.searchParams.get("goods_id") ||
      u.searchParams.get("goodsId") ||
      href.match(/goods_id=(\d+)/i)?.[1] ||
      href.match(/goods(?:2)?\.html.*?goods_id=(\d+)/i)?.[1] ||
      null;
  }
  return { url: href, host, platform, goodsId: goodsId ? String(goodsId) : null };
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(tag)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

function cleanPageTitle(title) {
  let s = decodeEntities(title);
  s = s.replace(/[【\[（(][^【】\[\]（）()]{0,40}(?:图片|价格|品牌|评论|参数|评测|报价|怎么样|多少钱)[^【】\[\]（）()]{0,30}[】\]）)]/g, " ");
  s = s.replace(/\s*[|｜]\s*(?:淘宝网|天猫|京东商城|京东|拼多多).*$/i, "");
  s = s.replace(/\s*[-–—_]\s*(?:淘宝网|天猫商城|天猫|京东商城|京东|拼多多)\s*$/i, "");
  return s.trim();
}

function looksLikeBlockPage(title) {
  return !title || title.length < 4 || /^(淘宝网|京东|拼多多|登录|验证|安全验证)/.test(title);
}

async function readLimitedText(res, maxBytes = 800_000) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) break;
      const chunk = value.length > remaining ? value.subarray(0, remaining) : value;
      chunks.push(Buffer.from(chunk));
      total += chunk.length;
      if (total >= maxBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  const buf = Buffer.concat(chunks);
  const charset = (res.headers.get("content-type") || "").match(/charset=([\w-]+)/i)?.[1] || "utf-8";
  try {
    return new TextDecoder(/gbk|gb2312|gb18030/i.test(charset) ? "gb18030" : "utf-8").decode(buf);
  } catch {
    return buf.toString("utf8");
  }
}

/**
 * Best-effort retrieval of a public product page title (og:title / <title>).
 * Only shopping hosts are allowed — never arbitrary/user-supplied internal URLs.
 */
export async function fetchProductPage(rawUrl, fetchImpl = globalThis.fetch) {
  const parsed = parseProductUrl(rawUrl);
  if (!parsed || !isShoppingHost(parsed.host)) {
    return { ok: false, error: "不是淘宝/天猫/京东/拼多多的商品链接" };
  }
  let res;
  try {
    res = await fetchImpl(parsed.url, {
      redirect: "follow",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "user-agent":
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
        accept: "text/html,application/xhtml+xml",
        "accept-language": "zh-CN,zh;q=0.9",
      },
    });
  } catch (err) {
    return { ok: false, finalUrl: parsed.url, error: err instanceof Error ? err.message : String(err) };
  }
  let html = "";
  try {
    html = await readLimitedText(res);
  } catch (err) {
    return { ok: false, finalUrl: res.url || parsed.url, error: err instanceof Error ? err.message : String(err) };
  }
  const finalUrl = res.url || parsed.url;
  let title = "";
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metas) {
    const attrs = parseAttributes(tag);
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (["og:title", "twitter:title"].includes(key) && attrs.content) {
      title = decodeEntities(attrs.content);
      break;
    }
  }
  if (!title) {
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (m) title = decodeEntities(m[1]);
  }
  title = cleanPageTitle(title);
  let price = null;
  for (const tag of metas) {
    const attrs = parseAttributes(tag);
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (["og:price:amount", "product:price:amount"].includes(key) && attrs.content) {
      const n = Number.parseFloat(String(attrs.content).replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n > 0) {
        price = n;
        break;
      }
    }
  }
  return {
    ok: Boolean(title) && !looksLikeBlockPage(title) && res.ok,
    finalUrl,
    title: looksLikeBlockPage(title) ? "" : title,
    price,
    status: res.status,
  };
}
