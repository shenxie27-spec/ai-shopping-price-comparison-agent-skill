(function () {
  "use strict";

  const CFG = window.ECOM_REBATE_CONFIG || {};
  const API_BASE = String(CFG.apiBase || "/ecom-rebate-api").replace(/\/+$/, "");
  const PREF_KEY = "ecom_rebate_prefs_v1";
  const INTRO_KEY = "ecom_rebate_intro_seen_v1";
  const LAST_RANK_KEY = "ecom_rebate_last_rank_v1";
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

  const state = {
    mode: "rank", loading: false, seq: 0, activeAbort: null, candidates: [],
    rankings: null, rankIndex: null, groupCache: new Map(), groupLoading: null,
    rankGroup: null, rankSub: null, filterPlatform: "", filterBudget: 0,
  };

  const $ = (id) => document.getElementById(id);
  const queryEl = $("query");
  const sameRefEl = $("sameRef");
  const sameTitleEl = $("sameTitle");
  const tabRank = $("tabRank");
  const tabSearch = $("tabSearch");
  const tabSame = $("tabSame");
  const rankPanel = $("rankPanel");
  const searchPanel = $("searchPanel");
  const samePanel = $("samePanel");
  const rankGroups = $("rankGroups");
  const rankSubs = $("rankSubs");
  const rankList = $("rankList");
  const rankMeta = $("rankMeta");
  const rankSearchEl = $("rankSearch");
  const rankSearchResults = $("rankSearchResults");
  const offlineBanner = $("offlineBanner");
  const offlineText = $("offlineText");
  const offlineRetry = $("offlineRetry");
  const searchPlatforms = $("searchPlatforms");
  const loadingEl = $("loading");
  const loadingText = $("loadingText");
  const loadingHint = $("loadingHint");
  const cancelSearchBtn = $("cancelSearch");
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
  let sessionToken = "";
  let sessionFetchedAt = 0;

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

  /** Exchange the origin handshake for a short-lived session token (token收口). */
  async function fetchSessionToken({ force = false } = {}) {
    const fresh = Date.now() - sessionFetchedAt < (sessionTtlMinutes() - 1) * 60_000;
    if (sessionToken && fresh && !force) return sessionToken;
    const res = await fetch(`${API_BASE}/session`, { cache: "no-store" });
    if (!res.ok) throw new UiError("SESSION_FAILED", `服务暂时不可用（${res.status}），请稍后再试。`, res.status);
    const json = await res.json();
    if (!json.ok || !json.sessionToken) throw new UiError("SESSION_FAILED", "会话令牌获取失败，请稍后再试。", res.status);
    sessionToken = String(json.sessionToken);
    sessionFetchedAt = Date.now();
    return sessionToken;
  }

  function sessionTtlMinutes() {
    return 15;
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
    tabRank.classList.toggle("is-active", mode === "rank");
    tabSearch.classList.toggle("is-active", mode === "search");
    tabSame.classList.toggle("is-active", mode === "same");
    tabRank.setAttribute("aria-selected", String(mode === "rank"));
    tabSearch.setAttribute("aria-selected", String(mode === "search"));
    tabSame.setAttribute("aria-selected", String(mode === "same"));
    rankPanel.hidden = mode !== "rank";
    searchPanel.hidden = mode !== "search";
    samePanel.hidden = mode !== "same";
    searchPlatforms.hidden = mode === "rank";
    resultsEl.hidden = true;
    errorBox.hidden = true;
  }

  function rankTimeText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${min} 更新`;
  }

  function rankCardHtml(item, index) {
    const cls = platformClass(item.platform);
    const shop = item.shop || item.brand || "";
    const image = safeUrl(item.imageUrl || "");
    const below = Number(item.belowMedianPct);
    const medianBadge = Number.isFinite(below) && below > 0 ? `<span class="rank-score">较同类均价低 ${esc(Math.round(below))}%</span>` : "";
    return `<article class="rank-item ${index === 0 ? "is-top" : ""}">
      <div class="rank-media">
        ${image ? `<img src="${esc(image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />` : ""}
        <span class="rank-num">${index + 1}</span>
      </div>
      <div class="rank-body">
        <div class="rank-topline">
          <span class="platform-badge ${cls}">${esc(PLATFORM_SHORT[item.platform] || item.platform)}</span>
          ${shopTypeText(item.shopType) ? `<span class="shop-type">${esc(shopTypeText(item.shopType))}</span>` : ""}
        </div>
        <h4 class="rank-title">${esc(item.title)}</h4>
        <div class="rank-price-row">
          <span class="rank-price"><small>¥</small>${esc(money(item.price))}</span>
          ${Number(item.coupon) > 0 ? `<span class="coupon-tag">券 ¥${esc(money(item.coupon))}</span>` : ""}
          <span class="rank-sales">月销 ${esc(item.salesLabel || sales(item.sales))}</span>
          ${medianBadge}
        </div>
        ${shop ? `<div class="rank-shop">${esc(shop)}${item.spec ? ` · ${esc(item.spec)}` : ""}</div>` : ""}
        ${buyActionsHtml(item.buyUrl, item.platform)}
      </div>
    </article>`;
  }

  function rankBase() {
    return location.pathname.replace(/[^/]*$/, "");
  }

  function renderRankGroups() {
    const groups = state.rankIndex?.groups || [];
    if (!groups.length) {
      rankGroups.innerHTML = "";
      rankSubs.innerHTML = "";
      rankList.innerHTML = '<div class="rank-empty">榜单正在生成，请稍后再来，或切换到「搜商品」直接找。</div>';
      return;
    }
    if (!state.rankGroup || !groups.some((g) => g.id === state.rankGroup)) {
      const last = readLastRank();
      if (last && groups.some((g) => g.id === last.groupId)) {
        state.rankGroup = last.groupId;
        state.rankSub = last.subId || null;
      } else {
        state.rankGroup = groups[0].id;
        state.rankSub = null;
      }
    }
    rankGroups.innerHTML = groups
      .map((g) => `<button class="rank-cat ${g.id === state.rankGroup ? "is-active" : ""}" type="button" data-rank-group="${esc(g.id)}">${esc(g.icon || "")} ${esc(g.name)}</button>`)
      .join("");
    renderRankGroup();
  }

  function renderRankGroup() {
    const groups = state.rankIndex?.groups || [];
    const meta = groups.find((g) => g.id === state.rankGroup) || groups[0];
    if (!meta) return;
    rankGroups.querySelectorAll("[data-rank-group]").forEach((b) => {
      b.classList.toggle("is-active", b.getAttribute("data-rank-group") === meta.id);
    });
    const cached = state.groupCache.get(meta.id);
    if (!cached) {
      rankSubs.innerHTML = "";
      rankList.innerHTML = '<div class="rank-empty">正在加载该分类…</div>';
      ensureGroup(meta.id).then(() => {
        if (state.rankGroup === meta.id) renderRankGroup();
      }).catch(() => {
        if (state.rankGroup === meta.id) rankList.innerHTML = '<div class="rank-empty">该分类加载失败，请稍后重试或直接搜商品。</div>';
      });
      return;
    }
    const group = cached;
    const subs = Array.isArray(group.subcategories) ? group.subcategories : [];
    if (!state.rankSub || !subs.some((s) => s.id === state.rankSub)) {
      state.rankSub = subs[0]?.id || null;
    }
    rankSubs.innerHTML = subs
      .map((s) => `<button class="rank-sub ${s.id === state.rankSub ? "is-active" : ""}" type="button" data-rank-sub="${esc(s.id)}">${esc(s.name)}</button>`)
      .join("");
    renderRankSub();
  }

  function readLastRank() {
    try {
      const v = JSON.parse(localStorage.getItem(LAST_RANK_KEY) || "null");
      if (v && typeof v.groupId === "string") return v;
    } catch {
      // ignore
    }
    return null;
  }

  function saveLastRank() {
    try {
      if (state.rankGroup) localStorage.setItem(LAST_RANK_KEY, JSON.stringify({ groupId: state.rankGroup, subId: state.rankSub || null }));
    } catch {
      // ignore
    }
  }

  function plainText(html) {
    return String(html || "").replace(/<[^>]*>/g, "");
  }

  /** Flatten all top-level groups and subcategories from the index for category search. */
  function categorySearchIndex() {
    const out = [];
    for (const g of state.rankIndex?.groups || []) {
      out.push({ type: "group", id: g.id, name: g.name, icon: g.icon || "", groupId: g.id, subId: null, label: plainText(g.name) });
      for (const s of g.subcategories || []) {
        out.push({ type: "sub", id: s.id, name: s.name, icon: "", groupId: g.id, subId: s.id, label: plainText(s.name), groupName: plainText(g.name) });
      }
    }
    return out;
  }

  function renderRankSearch(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) {
      rankSearchResults.hidden = true;
      rankSearchResults.innerHTML = "";
      return;
    }
    const terms = q.split(/\s+/).filter(Boolean);
    const hits = categorySearchIndex().filter((c) => {
      const hay = `${c.label} ${c.groupName || ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    // Prefer exact/prefix matches on subcategory names.
    hits.sort((a, b) => {
      const aExact = a.label.toLowerCase() === q ? 0 : a.label.toLowerCase().startsWith(q) ? 1 : a.label.toLowerCase().includes(q) ? 2 : 3;
      const bExact = b.label.toLowerCase() === q ? 0 : b.label.toLowerCase().startsWith(q) ? 1 : b.label.toLowerCase().includes(q) ? 2 : 3;
      return aExact - bExact || (a.type === "sub" ? 0 : 1) - (b.type === "sub" ? 0 : 1);
    });
    if (!hits.length) {
      rankSearchResults.innerHTML = `<div class="rank-search-empty">没有找到匹配的品类，去「搜商品」直接搜关键词试试。</div>`;
      rankSearchResults.hidden = false;
      return;
    }
    rankSearchResults.innerHTML = hits.slice(0, 12).map((c) => {
      const icon = c.icon ? `<span>${esc(c.icon)}</span>` : "";
      const group = c.type === "group" ? "一级分类" : c.groupName;
      return `<button type="button" class="rank-search-item" data-search-group="${esc(c.groupId)}" data-search-sub="${esc(c.subId || "")}">${icon}<span class="rs-hit">${esc(c.label)}</span><span class="rs-group">${esc(group)}</span></button>`;
    }).join("");
    rankSearchResults.hidden = false;
  }

  function jumpToCategory(groupId, subId) {
    if (!groupId) return;
    state.rankGroup = groupId;
    state.rankSub = subId || null;
    saveLastRank();
    renderRankGroup();
    rankSearchEl.value = "";
    rankSearchResults.hidden = true;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderRankSub() {
    const group = state.groupCache.get(state.rankGroup);
    if (!group) return;
    const sub = (group.subcategories || []).find((s) => s.id === state.rankSub) || group?.subcategories?.[0];
    if (!sub) return;
    rankSubs.querySelectorAll("[data-rank-sub]").forEach((b) => {
      b.classList.toggle("is-active", b.getAttribute("data-rank-sub") === sub.id);
    });
    const items = Array.isArray(sub.items) ? sub.items : [];
    const stats = sub.stats || {};
    const count = sub.itemCount || items.length;
    const rule = sub.rank === "sales"
      ? `按销量从高到低排序，取销量前 ${count} 件；`
      : `按券后价与销量综合排序，每个细分品类 ${count} 件；`;
    const taobaoNote = sub.onlyTaobao ? "本类暂无拼多多结果，当前仅展示淘宝/天猫商品。" : "";
    const head = `<div class="rank-head"><h3>${esc(group.name)} · ${esc(sub.name)}</h3><span>${esc(rankTimeText(sub.updatedAt || group.updatedAt || state.rankings?.generatedAt))}</span></div>
      <p class="rank-note">${rule}${stats.medianPrice ? `本次同类中位价 ¥${esc(money(stats.medianPrice))}，` : ""}不同规格请点进商品核对，价格、券以结算页为准。${taobaoNote}</p>`;
    rankList.innerHTML = head + (items.length
      ? items.map(rankCardHtml).join("")
      : '<div class="rank-empty">这个品类本次没有抓到商品，换个品类看看，或直接搜商品。</div>');
  }

  async function ensureGroup(groupId) {
    if (state.groupCache.has(groupId)) return state.groupCache.get(groupId);
    if (state.groupLoading && state.groupLoading[groupId]) return state.groupLoading[groupId];
    const meta = (state.rankIndex?.groups || []).find((g) => g.id === groupId);
    if (!meta) return null;
    state.groupLoading = state.groupLoading || {};
    const job = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(`${rankBase()}${meta.file || `rankings-${groupId}.json`}?t=${Date.now()}`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const shard = await res.json();
        const group = shard.group || shard;
        state.groupCache.set(groupId, group);
        return group;
      } finally {
        clearTimeout(timer);
        if (state.groupLoading) delete state.groupLoading[groupId];
      }
    })();
    state.groupLoading[groupId] = job;
    return job;
  }

  async function loadRankings({ force = false, silent = false } = {}) {
    if (state.rankIndex && !force) return;
    if (!silent) rankMeta.textContent = "正在加载榜单…";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      // 先用索引判断版本是否变化；未变化时直接复用缓存，不重复下载分片。
      const res = await fetch(`${rankBase()}rankings-index.json?t=${Date.now()}`, { signal: controller.signal, cache: "no-store" });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const index = await res.json();
      state.rankIndex = index;
      state.rankings = index;
      rankMeta.textContent = index.generatedAt ? rankTimeText(index.generatedAt) : "每 30 分钟更新";
      // Only reload the visible group when a new generation has been published.
      if (state.lastRenderedAt && index.generatedAt !== state.lastRenderedAt) {
        state.groupCache.clear();
        state.groupLoading = null;
        renderRankGroups();
        if (state.mode === "rank") showToast("榜单已更新");
      } else if (!state.lastRenderedAt) {
        renderRankGroups();
      }
      state.lastRenderedAt = index.generatedAt;
      state.rankingsLoadedAt = Date.now();
      if (navigator.onLine === false) setOfflineUi(true);
    } catch {
      if (!state.rankIndex) {
        rankMeta.textContent = "榜单暂未就绪";
        rankList.innerHTML = '<div class="rank-empty">榜单暂时没加载出来，可以切到「搜商品」直接找，或稍后再打开。</div>';
      }
    }
  }

  // 每半小时重新拉取榜单；页面从后台恢复时如果已超过半小时也刷新。
  const RANKINGS_REFRESH_MS = 30 * 60 * 1000;
  function startRankingsAutoRefresh() {
    if (state.rankTimer) clearInterval(state.rankTimer);
    state.rankTimer = setInterval(() => {
      if (document.visibilityState === "visible") loadRankings({ force: true, silent: true });
    }, RANKINGS_REFRESH_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (!state.rankingsLoadedAt || Date.now() - state.rankingsLoadedAt >= RANKINGS_REFRESH_MS) {
        loadRankings({ force: true, silent: true });
      }
    });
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

  async function api(path, payload, { signal } = {}) {
    const controller = new AbortController();
    let cancelledByCaller = false;
    const onCallerAbort = () => {
      cancelledByCaller = true;
      controller.abort();
    };
    if (signal) {
      if (signal.aborted) {
        cancelledByCaller = true;
        controller.abort();
      } else {
        signal.addEventListener("abort", onCallerAbort, { once: true });
      }
    }
    const timeout = setTimeout(() => controller.abort(), 175000);
    let retriedSession = false;
    let res;
    try {
      const doFetch = async (token) =>
        fetch(`${API_BASE}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      let token = await fetchSessionToken();
      res = await doFetch(token);
      if (res.status === 401 && !retriedSession) {
        // Session may have expired mid-use; mint a new one once and retry.
        retriedSession = true;
        token = await fetchSessionToken({ force: true });
        res = await doFetch(token);
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        if (cancelledByCaller) throw new UiError("CANCELLED", "已取消搜索。", 0);
        throw new UiError("TIMEOUT", "这次搜索花的时间有点长，请稍后重试。", 0);
      }
      throw new UiError("NETWORK", "网络没连上，请检查网络后再试一次。", 0);
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener("abort", onCallerAbort);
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
    const controller = new AbortController();
    state.activeAbort = controller;
    startLoading(kind);
    try {
      const data = await api(kind === "same" ? "/api/same" : "/api/search", {
        ...payload,
        platforms,
        limit: 5,
      }, { signal: controller.signal });
      if (seq !== state.seq) return;
      if (state.activeAbort === controller) state.activeAbort = null;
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
      if (state.activeAbort === controller) state.activeAbort = null;
      stopLoading();
      if (err.code === "CANCELLED") return;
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
    return `<article class="pick-card ${opts.best ? "is-best" : ""}" data-price="${esc(money(item.price))}" data-platform="${esc(item.platform)}">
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
    return `<article class="more-item" data-price="${esc(money(item.price))}" data-platform="${esc(item.platform)}">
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

  function filterBarHtml() {
    return `<div class="filter-bar" id="filterBar">
      <div class="filter-row">
        <span class="filter-label">平台</span>
        <button class="filter-chip is-active" type="button" data-filter-platform="">全部</button>
        <button class="filter-chip" type="button" data-filter-platform="taobao">淘宝 / 天猫</button>
        <button class="filter-chip" type="button" data-filter-platform="pdd">拼多多</button>
      </div>
      <div class="filter-row">
        <span class="filter-label">预算</span>
        <button class="filter-chip is-active" type="button" data-filter-budget="0">不限</button>
        <button class="filter-chip" type="button" data-filter-budget="50">≤¥50</button>
        <button class="filter-chip" type="button" data-filter-budget="100">≤¥100</button>
        <button class="filter-chip" type="button" data-filter-budget="300">≤¥300</button>
        <button class="filter-chip" type="button" data-filter-budget="1000">≤¥1000</button>
      </div>
      <span class="filter-count" id="filterCount"></span>
    </div>
    <div id="filterEmpty" class="empty-card" hidden>没有符合当前筛选的商品，换个预算或平台试试。</div>`;
  }

  function applyResultFilter() {
    if (!resultsEl) return;
    const platform = state.filterPlatform || "";
    const budget = Number(state.filterBudget) || 0;
    let visible = 0;
    let total = 0;
    resultsEl.querySelectorAll(".pick-card, .more-item").forEach((el) => {
      total += 1;
      const show = (!platform || el.getAttribute("data-platform") === platform)
        && (!budget || Number(el.getAttribute("data-price")) <= budget);
      el.hidden = !show;
      if (show) visible += 1;
    });
    const countEl = document.getElementById("filterCount");
    if (countEl) countEl.textContent = total ? `匹配 ${visible} / ${total} 件` : "";
    const empty = document.getElementById("filterEmpty");
    if (empty) empty.hidden = visible > 0;
  }

  function renderSearch(data) {
    state.candidates = [];
    state.filterPlatform = "";
    state.filterBudget = 0;
    const picks = Array.isArray(data.picks) ? data.picks : [];
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    const summary = data.summary || "";
    let html = `<div class="result-head"><div><p class="eyebrow">搜索结果</p><h2>${picks.length ? `找到了 ${picks.length} 个平台推荐` : "这次没找到"}</h2></div></div>`;
    if (picks.length) html += filterBarHtml();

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
    applyResultFilter();
  }

  function renderSame(data) {
    const ref = data.reference || {};
    const rows = Array.isArray(data.results) ? data.results : [];
    const counts = data.matchCounts || { same: 0, similar: 0 };
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    state.filterPlatform = "";
    state.filterBudget = 0;
    let html = `<div class="result-head"><div><p class="eyebrow">同款低价</p><h2>${rows.length ? `找到 ${rows.length} 个低价候选` : "没找到同款"}</h2></div></div>`;
    if (rows.length) html += filterBarHtml();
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
    applyResultFilter();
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
    setMode("rank", { silent: true });

    tabRank.addEventListener("click", () => setMode("rank"));
    tabSearch.addEventListener("click", () => setMode("search"));
    tabSame.addEventListener("click", () => setMode("same"));

    rankGroups.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rank-group]");
      if (!btn) return;
      state.rankGroup = btn.getAttribute("data-rank-group");
      state.rankSub = null;
      saveLastRank();
      renderRankGroup();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    rankSubs.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rank-sub]");
      if (!btn) return;
      state.rankSub = btn.getAttribute("data-rank-sub");
      saveLastRank();
      renderRankSub();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    rankSearchEl.addEventListener("input", () => renderRankSearch(rankSearchEl.value));
    rankSearchEl.addEventListener("focus", () => { if (rankSearchEl.value.trim()) renderRankSearch(rankSearchEl.value); });
    rankSearchEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const first = rankSearchResults.querySelector(".rank-search-item");
        if (first) jumpToCategory(first.getAttribute("data-search-group"), first.getAttribute("data-search-sub"));
      } else if (e.key === "Escape") {
        rankSearchEl.value = "";
        rankSearchResults.hidden = true;
      }
    });
    rankSearchResults.addEventListener("click", (e) => {
      const btn = e.target.closest(".rank-search-item");
      if (!btn) return;
      jumpToCategory(btn.getAttribute("data-search-group"), btn.getAttribute("data-search-sub") || null);
    });
    document.addEventListener("click", (e) => {
      if (!rankSearchResults.hidden && !e.target.closest(".rank-search")) rankSearchResults.hidden = true;
    });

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

    function handleCardClick(e) {
      const filterBtn = e.target.closest("[data-filter-platform], [data-filter-budget]");
      if (filterBtn) {
        if (filterBtn.hasAttribute("data-filter-platform")) {
          state.filterPlatform = filterBtn.getAttribute("data-filter-platform") || "";
          resultsEl.querySelectorAll("[data-filter-platform]").forEach((b) => {
            b.classList.toggle("is-active", (b.getAttribute("data-filter-platform") || "") === state.filterPlatform);
          });
        } else {
          state.filterBudget = Number(filterBtn.getAttribute("data-filter-budget")) || 0;
          resultsEl.querySelectorAll("[data-filter-budget]").forEach((b) => {
            b.classList.toggle("is-active", (Number(b.getAttribute("data-filter-budget")) || 0) === state.filterBudget);
          });
        }
        applyResultFilter();
        return;
      }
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
    }
    resultsEl.addEventListener("click", handleCardClick);
    rankList.addEventListener("click", handleCardClick);

    errorTitleBtn.addEventListener("click", () => openTitleField());
    cancelSearchBtn.addEventListener("click", () => {
      if (!state.loading) return;
      const controller = state.activeAbort;
      state.seq += 1;
      state.activeAbort = null;
      if (controller) controller.abort();
      stopLoading();
      showToast("已取消，可以换个关键词再搜");
    });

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

    loadRankings();
    startRankingsAutoRefresh();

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
    } else if (params.get("group")) {
      // ?group=digital — open a specific top-level category directly.
      const wanted = params.get("group");
      const tryOpen = () => {
        if (state.rankIndex?.groups?.some((g) => g.id === wanted)) {
          hideIntro();
          state.rankGroup = wanted;
          state.rankSub = params.get("sub") || null;
          saveLastRank();
          renderRankGroups();
        } else if (!state.rankIndex) {
          setTimeout(tryOpen, 120);
        }
      };
      tryOpen();
    }

    setupOffline();
    registerServiceWorker();
  }

  function setOfflineUi(offline) {
    if (!offlineBanner) return;
    const isOffline = Boolean(offline);
    offlineBanner.hidden = !isOffline;
    if (!isOffline) return;
    if (state.rankIndex?.generatedAt) {
      offlineText.textContent = `当前无网络，显示的是上次缓存的榜单（${rankTimeText(state.rankIndex.generatedAt)}）。`;
    } else {
      offlineText.textContent = "当前无网络，榜单可能不是最新的。";
    }
  }

  function setupOffline() {
    window.addEventListener("online", () => {
      setOfflineUi(false);
      showToast("网络已恢复，正在刷新榜单");
      loadRankings({ force: true, silent: true }).catch(() => {});
    });
    window.addEventListener("offline", () => setOfflineUi(true));
    setOfflineUi(navigator.onLine === false);
    offlineRetry && offlineRetry.addEventListener("click", () => {
      if (navigator.onLine !== false) {
        setOfflineUi(false);
        loadRankings({ force: true, silent: true }).catch(() => {});
      } else {
        showToast("手机仍处于离线状态，请先打开网络");
      }
    });
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {
        // Service worker is an enhancement; the page still works without it.
      });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
