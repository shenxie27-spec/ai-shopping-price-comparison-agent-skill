(function () {
  "use strict";

  const CFG = window.ECOM_REBATE_CONFIG || {};
  const API_BASE = String(CFG.apiBase || "/ecom-rebate-api").replace(/\/+$/, "");
  const TOKEN = String(CFG.token || "");
  const PREF_KEY = "ecom_rebate_prefs_v1";
  const INTRO_KEY = "ecom_rebate_intro_seen_v1";
  const SHOP_TYPE = {
    "self-run": "自营",
    flagship: "品牌旗舰店",
    tmall: "天猫",
    "taobao-c": "淘宝店铺",
    "jd-pop": "京东店铺",
    "pdd-c": "拼多多店铺",
    "pdd-specialty": "专卖店",
    "pdd-franchise": "专营店",
  };
  const PLATFORM_NAME = { taobao: "淘宝 / 天猫", pdd: "拼多多" };
  const PLATFORM_SHORT = { taobao: "淘宝 / 天猫", pdd: "拼多多" };
  const PLATFORM_ACTION = { taobao: "去淘宝下单", pdd: "去拼多多下单" };

  const state = { mode: "search", loading: false, seq: 0, candidates: [] };

  const $ = (id) => document.getElementById(id);
  const queryEl = $("query");
  const sameRefEl = $("sameRef");
  const sameTitleEl = $("sameTitle");
  const tabSearch = $("tabSearch");
  const tabSame = $("tabSame");
  const searchPanel = $("searchPanel");
  const samePanel = $("samePanel");
  const loadingEl = $("loading");
  const loadingText = $("loadingText");
  const loadingHint = $("loadingHint");
  const errorBox = $("errorBox");
  const errorTitle = $("errorTitle");
  const errorText = $("errorText");
  const errorTitleBtn = $("errorTitleBtn");
  const resultsEl = $("results");
  const introOverlay = $("introOverlay");
  const toastEl = $("toast");
  let loadingTimer = null;
  let loadingStart = 0;
  let toastTimer = null;

  class UiError extends Error {
    constructor(code, message, status) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch]);
  }

  function safeUrl(value) {
    try {
      const u = new URL(value, location.href);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
    } catch {
      return "";
    }
  }

  function money(n) {
    const x = Number(n);
    if (!Number.isFinite(x)) return "—";
    return x.toFixed(2).replace(/\.00$/, "");
  }

  function sales(n) {
    const x = Number(n) || 0;
    if (x >= 10000) return `${(x / 10000).toFixed(x >= 100000 ? 0 : 1).replace(/\.0$/, "")}万`;
    return String(x);
  }

  function platformClass(p) {
    return p === "taobao" ? "taobao" : p === "pdd" ? "pdd" : "other";
  }

  function platformName(p) {
    return PLATFORM_NAME[p] || p || "平台";
  }

  function shopTypeText(p) {
    return SHOP_TYPE[p] || p || "";
  }

  function showToast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
  }

  function readPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
      if (p && Array.isArray(p.platforms)) return p;
    } catch {
      // private mode / storage disabled
    }
    return { platforms: ["taobao", "pdd"] };
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ platforms: getPlatforms() }));
    } catch {
      // ignore
    }
  }

  function getPlatforms() {
    return [...document.querySelectorAll(".platform-check:checked")].map((c) => c.value);
  }

  function applyPrefs() {
    const saved = new Set(readPrefs().platforms);
    document.querySelectorAll(".platform-check").forEach((c) => {
      c.checked = saved.has(c.value);
    });
  }

  function setMode(mode, { silent = false } = {}) {
    if (state.loading) {
      if (!silent) showToast("正在搜索，请稍等一下…");
      return;
    }
    state.mode = mode;
    tabSearch.classList.toggle("is-active", mode === "search");
    tabSame.classList.toggle("is-active", mode === "same");
    tabSearch.setAttribute("aria-selected", String(mode === "search"));
    tabSame.setAttribute("aria-selected", String(mode === "same"));
    searchPanel.hidden = mode !== "search";
    samePanel.hidden = mode !== "same";
    resultsEl.hidden = true;
    errorBox.hidden = true;
  }

  function showError(title, message, { titleButton = false } = {}) {
    errorTitle.textContent = title || "没搜成功";
    errorText.textContent = message || "请稍后再试。";
    errorTitleBtn.hidden = !titleButton;
    errorBox.hidden = false;
    resultsEl.hidden = true;
    try {
      errorBox.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {
      // ignore
    }
  }

  function startLoading(kind) {
    state.loading = true;
    loadingStart = Date.now();
    resultsEl.hidden = true;
    errorBox.hidden = true;
    loadingText.textContent = kind === "same" ? "正在找同款低价…" : "正在帮你找低价…";
    loadingHint.textContent = "正在搜索淘宝 / 天猫、拼多多，通常需要几秒到半分钟。";
    loadingEl.hidden = false;
    if (loadingTimer) clearInterval(loadingTimer);
    loadingTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - loadingStart) / 1000);
      if (sec >= 10) {
        loadingHint.textContent = `还在搜索，请先不要关闭页面（已等待 ${sec} 秒）。`;
      }
    }, 1000);
    document.querySelectorAll(".primary-btn").forEach((b) => {
      b.disabled = true;
    });
  }

  function stopLoading() {
    state.loading = false;
    loadingEl.hidden = true;
    if (loadingTimer) clearInterval(loadingTimer);
    loadingTimer = null;
    document.querySelectorAll(".primary-btn").forEach((b) => {
      b.disabled = false;
    });
  }

  async function api(path, payload) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 175000);
    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new UiError("TIMEOUT", "这次搜索花的时间有点长，请稍后重试。", 0);
      }
      throw new UiError("NETWORK", "网络没连上，请检查网络后再试一次。", 0);
    } finally {
      clearTimeout(timeout);
    }

    let json = null;
    try {
      json = await res.json();
    } catch {
      // handled below
    }
    if (!res.ok || !json || json.ok === false) {
      const e = (json && json.error) || {};
      throw new UiError(e.code || `HTTP_${res.status}`, e.message || `服务暂时不可用（${res.status}），请稍后再试。`, res.status);
    }
    return json;
  }

  function messageForError(err) {
    if (err.code === "REFERENCE_UNRESOLVED") {
      return {
        title: "没读出这个链接里的商品标题",
        message: "点下面「补充商品标题再试」，把商品页上的完整标题粘贴进去，再搜一次就可以。也可以直接把商品名/型号发进来。",
        titleButton: true,
      };
    }
    if (err.code === "RATE_LIMITED") {
      return { title: "搜得有点快", message: err.message || "请求过于频繁，请稍等一会再试。" };
    }
    if (err.code === "UPSTREAM_FAILED") {
      return { title: "这次暂时没搜出来", message: err.message || "上游搜索暂时不可用，请稍后重试或换个关键词。" };
    }
    if (err.code === "UNSUPPORTED_URL") {
      return { title: "这个链接目前不支持", message: "当前支持淘宝/天猫、拼多多的商品链接。京东暂未启用。" };
    }
    if (err.code === "NETWORK") {
      return { title: "网络没连上", message: "检查一下网络，或者稍后再试。" };
    }
    return { title: "没搜成功", message: err.message || "请稍后再试。" };
  }

  async function runSearch(kind, payload) {
    if (state.loading) return;
    const platforms = getPlatforms();
    if (platforms.length === 0) {
      showError("先选一个平台", "至少要勾选「淘宝 / 天猫」或「拼多多」其中一个。");
      return;
    }
    const seq = ++state.seq;
    startLoading(kind);
    try {
      const data = await api(kind === "same" ? "/api/same" : "/api/search", {
        ...payload,
        platforms,
        limit: 5,
      });
      if (seq !== state.seq) return;
      stopLoading();
      if (kind === "same") renderSame(data);
      else renderSearch(data);
      resultsEl.hidden = false;
      try {
        resultsEl.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
          block: "start",
        });
      } catch {
        // ignore
      }
    } catch (err) {
      if (seq !== state.seq) return;
      stopLoading();
      const info = messageForError(err);
      showError(info.title, info.message, { titleButton: Boolean(info.titleButton) });
      if (info.titleButton) openTitleField();
    }
  }

  function buyActionsHtml(url, platform) {
    const safe = safeUrl(url);
    if (!safe) return '<div class="no-link">暂时没有可用的购买链接，可以复制商品名到 App 里搜。</div>';
    const cls = platformClass(platform);
    const label = PLATFORM_ACTION[platform] || "去平台下单";
    return `<div class="buy-row">
      <a class="buy-btn ${cls}" href="${esc(safe)}" target="_blank" rel="noopener noreferrer" data-buy>${esc(label)} <span aria-hidden="true">↗</span></a>
      <button class="copy-btn" type="button" data-copy="${esc(safe)}">复制链接</button>
    </div>`;
  }

  function priceHtml(item) {
    const hasOriginal = Number(item.originalPrice) > Number(item.price);
    return `<div class="price-line">
      <span class="price"><small>¥</small>${esc(money(item.price))}</span>
      ${hasOriginal ? `<span class="original-price">¥${esc(money(item.originalPrice))}</span>` : ""}
      ${Number(item.coupon) > 0 ? `<span class="coupon-tag">券 ¥${esc(money(item.coupon))}</span>` : ""}
    </div>`;
  }

  function metaHtml(item) {
    const shop = item.shop || item.brand || "";
    const bits = [];
    if (shop) bits.push(`<span>${esc(shop)}</span>`);
    if (item.sales !== undefined) bits.push(`<span>月销 ${esc(sales(item.sales))}</span>`);
    if (item.spec) bits.push(`<span>规格 ${esc(item.spec)}</span>`);
    return `<div class="meta-line">${bits.join("")}</div>`;
  }

  function cardHtml(item, opts = {}) {
    const extra = opts.matchLevel
      ? `<span class="match-badge ${opts.matchLevel === "same" ? "same" : "similar"}">${opts.matchLevel === "same" ? "同款候选" : "相似款"}</span>`
      : "";
    const savings = opts.savings;
    const savingsHtml =
      typeof savings === "number"
        ? savings > 0
          ? `<span class="save">比原链接省 ¥${esc(money(savings))}</span>`
          : savings < 0
            ? `<span class="price-up">比原链接贵 ¥${esc(money(-savings))}</span>`
            : ""
        : "";
    const why = (item.why || []).filter(Boolean).join(" · ");
    return `<article class="pick-card ${opts.best ? "is-best" : ""}">
      <div class="pick-topline">
        <span class="platform-badge ${platformClass(item.platform)}">${esc(platformName(item.platform))}</span>
        ${shopTypeText(item.shopType) ? `<span class="shop-type">${esc(shopTypeText(item.shopType))}</span>` : ""}
        ${extra}
      </div>
      <h3 class="pick-title">${esc(item.title || "")}</h3>
      ${priceHtml(item)}
      ${metaHtml(item)}
      ${savingsHtml ? `<p class="pick-why">${savingsHtml}</p>` : ""}
      ${why ? `<p class="pick-why">${esc(why)}</p>` : ""}
      ${buyActionsHtml(item.buyUrl, item.platform)}
    </article>`;
  }

  function warningsHtml(warnings) {
    if (!warnings || warnings.length === 0) return "";
    return `<details class="more-box"><summary>搜索提示（${warnings.length}）</summary><div class="more-list">${warnings
      .map((w) => `<div class="more-item">${esc(w.message || w.code || "部分来源暂不可用")}</div>`)
      .join("")}</div></details>`;
  }

  function moreItemHtml(item, index) {
    return `<article class="more-item">
      <div class="more-meta">
        <span class="platform-badge ${platformClass(item.platform)}">${esc(platformName(item.platform))}</span>
        ${item.shopType ? `<span>${esc(shopTypeText(item.shopType))}</span>` : ""}
      </div>
      <p class="more-item-title">${esc(item.title)}</p>
      <div class="more-meta">
        <span class="more-price">¥${esc(money(item.price))}</span>
        ${item.shop || item.brand ? `<span>${esc(item.shop || item.brand)}</span>` : ""}
        <span>月销 ${esc(sales(item.sales))}</span>
        ${item.spec ? `<span>${esc(item.spec)}</span>` : ""}
      </div>
      <div class="more-actions" data-link-slot="${index}">
        <button class="copy-btn" type="button" data-getlink="${index}">获取购买链接</button>
      </div>
    </article>`;
  }

  function renderSearch(data) {
    state.candidates = [];
    const picks = Array.isArray(data.picks) ? data.picks : [];
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const summary = data.summary || "";
    let html = `<div class="result-head"><div><p class="eyebrow">搜索结果</p><h2>${picks.length ? `找到了 ${picks.length} 个平台推荐` : "这次没找到"}</h2></div></div>`;

    if (picks.length === 0) {
      html += `<div class="empty-card"><p>${esc(summary || "试试更短的关键词，比如只搜品类名；或者换个平台再试一次。")}</p></div>`;
    } else {
      html += cardHtml(picks[0], { best: true });
      if (picks.length > 1) {
        html += `<h3 class="section-title">其他平台推荐</h3>`;
        html += picks.slice(1).map((p) => cardHtml(p)).join("");
      }

      const pickKeys = new Set(picks.map((p) => `${p.platform}:${p.goodsId}`));
      const extra = (Array.isArray(data.candidates) ? data.candidates : [])
        .filter((c) => !pickKeys.has(`${c.platform}:${c.goodsId}`))
        .slice(0, 8);
      state.candidates = extra;
      if (extra.length) {
        html += `<details class="more-box"><summary>查看更多候选（${extra.length}）</summary><div class="more-list">${extra.map(moreItemHtml).join("")}</div></details>`;
      }
      if (summary) html += `<p class="fineprint">${esc(summary)}</p>`;
      html += `<p class="fineprint">点按钮会打开手机里的淘宝 / 拼多多 App；如果没反应，点「复制链接」再粘贴到 App 打开。价格、券以结算页为准。</p>`;
      html += warningsHtml(warnings);
    }
    resultsEl.innerHTML = html;
  }

  function renderSame(data) {
    const ref = data.reference || {};
    const rows = Array.isArray(data.results) ? data.results : [];
    const counts = data.matchCounts || { same: 0, similar: 0 };
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    let html = `<div class="result-head"><div><p class="eyebrow">同款低价</p><h2>${rows.length ? `找到 ${rows.length} 个低价候选` : "没找到同款"}</h2></div></div>`;
    html += `<div class="same-ref"><strong>参考商品</strong>${esc(ref.title || "")}${ref.price != null ? `<br /><span>原链接参考价 ¥${esc(money(ref.price))}</span>` : ""}</div>`;

    if (rows.length === 0) {
      html += `<div class="empty-card"><p>没有找到高置信度的同款或相似款。可以把完整的商品标题补上，再试一次；或者换一个更短的商品名/型号。</p></div>`;
    } else {
      if (!counts.same) {
        html += `<div class="notice-card"><strong>没找到高置信同款</strong>以下是相似款。下单前请核对品牌、型号、容量/包装数量是否一致。</div>`;
      }
      html += rows.map((r) => cardHtml(r, { matchLevel: r.matchLevel, savings: r.cheaperByYuan })).join("");
      html += `<p class="fineprint">同款判定来自品牌 / 型号 / 规格的同款键。拼多多、淘宝展示价可能只是最低 SKU 价，请以你选中的规格和结算页为准。</p>`;
    }
    html += warningsHtml(warnings);
    resultsEl.innerHTML = html;
  }

  function openTitleField() {
    if (state.loading) return;
    setMode("same", { silent: true });
    $("titleDetails").open = true;
    $("sameTitle").focus();
    resultsEl.hidden = true;
    errorBox.hidden = false;
  }

  async function handleGetLink(button) {
    const index = Number(button.getAttribute("data-getlink"));
    const item = state.candidates[index];
    if (!item) return;
    const old = button.textContent;
    button.disabled = true;
    button.textContent = "正在获取…";
    try {
      const data = await api("/api/link", { platform: item.platform, goodsId: item.goodsId, title: item.title });
      const slot = button.closest("[data-link-slot]");
      if (slot) slot.innerHTML = buyActionsHtml(data.buyUrl, item.platform);
      if (data.buyUrl) showToast("找到购买链接，点按钮去 App 下单");
    } catch (err) {
      button.disabled = false;
      button.textContent = old;
      showToast(err.message || "链接获取失败，请稍后再试");
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制链接，可粘贴到淘宝 / 拼多多 App");
      return;
    } catch {
      // fallback for browsers that block clipboard API
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    showToast(ok ? "已复制链接" : "复制失败，请长按链接手动复制");
  }

  function showIntro() {
    introOverlay.hidden = false;
  }

  function hideIntro() {
    introOverlay.hidden = true;
    try {
      localStorage.setItem(INTRO_KEY, "1");
    } catch {
      // ignore
    }
  }

  function init() {
    applyPrefs();

    tabSearch.addEventListener("click", () => setMode("search"));
    tabSame.addEventListener("click", () => setMode("same"));

    document.querySelectorAll(".platform-check").forEach((c) => {
      c.addEventListener("change", () => {
        savePrefs();
        if (getPlatforms().length === 0) showToast("至少保留一个搜索平台");
      });
    });

    $("searchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = queryEl.value.trim();
      if (!q) {
        showError("先告诉我你想买什么呀", "比如「抽纸」「牛奶」「维达 3层100抽 40包」。");
        queryEl.focus();
        return;
      }
      runSearch("search", { query: q });
    });

    $("sameForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const ref = sameRefEl.value.trim();
      if (!ref) {
        showError("先把商品链接或商品名告诉我", "可以粘贴淘宝/拼多多的商品链接，也可以直接输入商品名或型号。");
        sameRefEl.focus();
        return;
      }
      const title = sameTitleEl.value.trim();
      runSearch("same", { ref, ...(title ? { title } : {}) });
    });

    document.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        queryEl.value = chip.getAttribute("data-query") || chip.textContent;
        queryEl.focus();
        $("searchForm").requestSubmit();
      });
    });

    resultsEl.addEventListener("click", (e) => {
      const copyBtn = e.target.closest("[data-copy]");
      if (copyBtn) {
        e.preventDefault();
        copyText(copyBtn.getAttribute("data-copy") || "");
        return;
      }
      const getLinkBtn = e.target.closest("[data-getlink]");
      if (getLinkBtn) {
        handleGetLink(getLinkBtn);
        return;
      }
      const buy = e.target.closest("[data-buy]");
      if (buy) showToast("正在打开 App…如果没反应，就点「复制链接」");
    });

    errorTitleBtn.addEventListener("click", () => openTitleField());

    $("helpBtn").addEventListener("click", showIntro);
    $("introStart").addEventListener("click", hideIntro);
    $("introClose").addEventListener("click", hideIntro);
    introOverlay.addEventListener("click", (e) => {
      if (e.target === introOverlay) hideIntro();
    });

    let seen = false;
    try {
      seen = localStorage.getItem(INTRO_KEY) === "1";
    } catch {
      seen = false;
    }
    if (!seen) showIntro();

    // Deep link: ?q=抽纸  or  ?same=<标题或链接> — enables one-tap sharing.
    const params = new URLSearchParams(location.search);
    const q = params.get("q");
    const same = params.get("same");
    if (q) {
      hideIntro();
      queryEl.value = q;
      setMode("search", { silent: true });
      runSearch("search", { query: q });
    } else if (same) {
      hideIntro();
      sameRefEl.value = same;
      setMode("same", { silent: true });
      runSearch("same", { ref: same });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

