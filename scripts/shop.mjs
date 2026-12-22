#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_PLATFORMS,
  DEFAULT_PORT,
  PLATFORM_NAMES,
  SERVICE_NAME,
  SkillError,
  VERSION,
  ensureDir,
  maskPid,
  readJson,
  removeFile,
  runtimeDir,
  runtimePaths,
  sleep,
  writeJsonAtomic,
} from "./lib/common.mjs";
import { loadOwnerState, createOwnerLock } from "./lib/lock.mjs";
import { probeLoyaltyBackend } from "./lib/loyalty.mjs";
import { onboardingStatus } from "./lib/onboarding.mjs";
import {
  askVision,
  clearVisionConfig,
  getVisionConfig,
  loadOnboarding,
  saveVisionConfig,
  verifyVisionConfig,
  visionStatus,
} from "./lib/vision.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const GATEWAY_SCRIPT = path.join(SCRIPT_DIR, "gateway.mjs");

const HELP = `ecom-rebate ${VERSION} — AI 快速找低价商品 / 同款低价 / 商品链接

用法：
  shop.mjs status
  shop.mjs onboarding status
  shop.mjs onboarding vision --base-url <url> --model <vision-model> --api-key <key> [--provider 名称] [--verify]
  shop.mjs vision --image <图片路径> [--prompt "<提示词>"] | --image-url <https地址>
  shop.mjs setup --from-env <原软件 backend/.env 路径> [--owner-name 名称] [--platforms taobao,pdd] [--force] [--skip-provider-check]
  shop.mjs search "<商品关键词>" [--platforms taobao,pdd] [--limit 5]
  shop.mjs same "<商品链接或商品名>" [--title "<标题>"] [--platforms ...] [--limit 5]
  shop.mjs link --platform taobao --goods-id <id> [--title "<标题>"]
  shop.mjs verify --platform taobao --goods-id <id> --url <url> --seal <seal>
  shop.mjs accounts add --platform pdd --name "我的拼多多" [--login ...] [--browser-profile ...]
  shop.mjs accounts list [--platform pdd]
  shop.mjs accounts default <id>
  shop.mjs accounts update <id> [更多字段]
  shop.mjs accounts remove <id>
  shop.mjs start | stop
  shop.mjs connect --url <https://网关地址> --token <访问令牌> [--disconnect]

环境变量：
  DSH_ECOM_REBATE_HOME   状态目录（默认 ~/.dsh-ecom-rebate）
  DSH_ECOM_REBATE_PORT   本地网关端口（默认 8793）
  DSH_ECOM_REBATE_URL / DSH_ECOM_REBATE_TOKEN  远程网关（可选）
  DSH_ECOM_REBATE_RATE_LIMIT  公网网关每 IP 每分钟限额（默认 0=不限）
`;

function parseArgv(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      let key = arg.slice(2);
      let value;
      const eq = key.indexOf("=");
      if (eq >= 0) {
        value = key.slice(eq + 1);
        key = key.slice(0, eq);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        value = argv[i + 1];
        i += 1;
      } else {
        value = true;
      }
      if (Object.hasOwn(options, key)) {
        options[key] = Array.isArray(options[key]) ? [...options[key], value] : [options[key], value];
      } else {
        options[key] = value;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function hasOpt(options, ...names) {
  return names.some((n) => Object.hasOwn(options, n));
}

function getOpt(options, ...names) {
  for (const name of names) {
    if (Object.hasOwn(options, name)) {
      const v = options[name];
      return Array.isArray(v) ? v[v.length - 1] : v;
    }
  }
  return undefined;
}

function asString(v) {
  if (v === undefined || v === null || v === true) return undefined;
  return String(v);
}

function optString(options, ...names) {
  return asString(getOpt(options, ...names));
}

function optBool(options, ...names) {
  if (!hasOpt(options, ...names)) return undefined;
  const v = getOpt(options, ...names);
  if (v === true) return true;
  return !["false", "0", "no", "off", ""].includes(String(v).toLowerCase());
}

function optPlatforms(options) {
  const v = optString(options, "platforms", "platform");
  if (!v) return undefined;
  return v
    .split(/[,\s]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

function parseEnvFile(text) {
  const env = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const body = line.startsWith("export ") ? line.slice(7).trim() : line;
    const idx = body.indexOf("=");
    if (idx <= 0) continue;
    const key = body.slice(0, idx).trim();
    let value = body.slice(idx + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function localPort() {
  const envPort = process.env.DSH_ECOM_REBATE_PORT;
  if (envPort) return Number(envPort);
  const gw = readJson(runtimePaths().gatewayState, null);
  if (gw && Number.isFinite(Number(gw.port))) return Number(gw.port);
  return DEFAULT_PORT;
}

function localBase() {
  return `http://127.0.0.1:${localPort()}`;
}

function externalEndpoint() {
  const envUrl = process.env.DSH_ECOM_REBATE_URL;
  if (envUrl) {
    return {
      base: envUrl.replace(/\/+$/, ""),
      token: process.env.DSH_ECOM_REBATE_TOKEN || "",
      remote: true,
    };
  }
  const client = readJson(runtimePaths().client, null);
  if (client && client.url) {
    return { base: String(client.url).replace(/\/+$/, ""), token: client.token || "", remote: true };
  }
  return null;
}

async function fetchHealth(base, timeoutMs = 1200) {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const j = await res.json();
    if (j?.service !== SERVICE_NAME || j?.ok !== true) return null;
    return j;
  } catch {
    return null;
  }
}

async function ensureEndpoint() {
  const ext = externalEndpoint();
  if (ext) return ext;
  const dir = runtimeDir();
  const state = loadOwnerState(dir);
  if (!state) {
    throw new SkillError(
      "NOT_CONFIGURED",
      "还没有完成服务端设置。请运行：node " +
        JSON.stringify(path.join(SCRIPT_DIR, "shop.mjs")) +
        ' setup --from-env "<原软件 backend/.env 路径>"',
    );
  }
  if (state.invalid) {
    throw new SkillError("OWNER_LOCK_INVALID", state.reason);
  }
  const base = localBase();
  const alive = await fetchHealth(base, 800);
  if (alive) return { base, token: "", remote: false };

  ensureDir(dir);
  const logFd = fs.openSync(runtimePaths(dir).gatewayLog, "a");
  let child;
  try {
    child = spawn(process.execPath, [GATEWAY_SCRIPT], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: process.env,
      windowsHide: true,
    });
    child.unref();
  } finally {
    fs.closeSync(logFd);
  }
  for (let i = 0; i < 35; i += 1) {
    await sleep(200);
    const health = await fetchHealth(base, 800);
    if (health) return { base, token: "", remote: false };
    if (child.exitCode !== null) break;
  }
  let logTail = "";
  try {
    const log = fs.readFileSync(runtimePaths(dir).gatewayLog, "utf8");
    logTail = log.slice(-1500);
  } catch {
    // ignore
  }
  throw new SkillError(
    "GATEWAY_START_FAILED",
    `本地选品网关启动失败。可查看日志：${runtimePaths(dir).gatewayLog}`,
    logTail ? { logTail } : undefined,
  );
}

async function apiRequest(baseUrl, token, route, body) {
  let res;
  try {
    res = await fetch(`${baseUrl}${route}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(150_000),
    });
  } catch (err) {
    throw new SkillError(
      "GATEWAY_UNAVAILABLE",
      `连不上选品网关 ${baseUrl}：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new SkillError("GATEWAY_BAD_RESPONSE", `选品网关返回了非 JSON 内容（HTTP ${res.status}）`);
  }
  if (!res.ok || json?.ok === false) {
    const e = json?.error || {};
    throw new SkillError(e.code || `HTTP_${res.status}`, e.message || `网关返回 HTTP ${res.status}`, e.details);
  }
  return json;
}

async function commandStatus() {
  const home = runtimeDir();
  const paths = runtimePaths(home);
  const report = readJson(paths.setupReport, null);
  const accounts = readJson(paths.accounts, { accounts: [] });
  const ext = externalEndpoint();
  if (ext) {
    const health = await fetchHealth(ext.base, 1500);
    return {
      ok: true,
      version: VERSION,
      mode: "remote",
      home,
      endpoint: ext.base,
      gateway: health
        ? { running: true, url: ext.base, owner: health.owner, mock: health.mock }
        : { running: false, url: ext.base },
      accounts: { count: (accounts.accounts || []).length },
    };
  }
  let state = null;
  let problem = null;
  try {
    state = loadOwnerState(home);
    if (state?.invalid) {
      problem = state.reason;
      state = null;
    }
  } catch (err) {
    problem = err instanceof Error ? err.message : String(err);
  }
  const base = localBase();
  const health = await fetchHealth(base, 800);
  const byPlatform = {};
  for (const a of accounts.accounts || []) byPlatform[a.platform] = (byPlatform[a.platform] || 0) + 1;
  return {
    ok: true,
    version: VERSION,
    mode: "owner",
    home,
    configured: Boolean(state),
    ...(problem ? { problem } : {}),
    owner: state
      ? {
          name: state.lock.payload.ownerName,
          ref: state.ownerRef,
          locked: true,
          provider: state.lock.payload.provider,
          platforms: state.lock.payload.platforms,
          taobaoPidMasked: state.lock.payload.taobaoPidMasked,
        }
      : null,
    gateway: {
      running: Boolean(health),
      url: base,
      ...(health ? { mock: health.mock, pid: health.pid } : {}),
    },
    lastProviderCheck: report?.providerCheck || null,
    accounts: { count: (accounts.accounts || []).length, byPlatform },
  };
}

async function commandSetup(parsed) {
  const { options } = parsed;
  const fromEnv = optString(options, "from-env", "from");
  if (!fromEnv) {
    throw new SkillError(
      "BAD_ARGS",
      '请用 --from-env 指向原软件的环境文件，例如：setup --from-env "C:\\...\\loyalty-dapp\\backend\\.env"',
    );
  }
  const envPath = path.resolve(fromEnv);
  if (!fs.existsSync(envPath)) throw new SkillError("ENV_NOT_FOUND", `找不到环境文件：${envPath}`);
  const env = parseEnvFile(fs.readFileSync(envPath, "utf8"));
  const apiKey = String(env.HAODANKU_API_KEY || "").trim();
  const taobaoPid = String(env.TAOBAO_PID || "").trim();
  const taobaoNick = String(env.TAOBAO_NICK || "").trim();
  const baseUrl = String(env.HAODANKU_BASE_URL || "https://v3.api.haodanku.com").trim();
  const cps = String(env.CPS_PROVIDER || "haodanku").trim().toLowerCase();
  if (!apiKey) throw new SkillError("CONFIG_MISSING", "原软件环境文件里没有 HAODANKU_API_KEY");
  if (!taobaoPid) throw new SkillError("CONFIG_MISSING", "原软件环境文件里没有 TAOBAO_PID（淘宝转链配置）");
  if (cps !== "haodanku") {
    throw new SkillError(
      "UNSUPPORTED_PROVIDER",
      `原软件当前配置的 CPS_PROVIDER=${cps}。此 skill 按已配置的好单库 (haodanku) 接口实现，请先把原软件切回 haodanku 并填好密钥。`,
    );
  }
  let platforms = ["taobao", "jd", "pdd"];
  if (env.PLATFORMS) {
    const list = String(env.PLATFORMS)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const bad = list.filter((p) => !ALL_PLATFORMS.includes(p));
    if (bad.length) throw new SkillError("BAD_PLATFORM", `PLATFORMS 包含不支持的平台：${bad.join("、")}`);
    if (list.length) platforms = list;
  }
  const platformOverride = optString(options, "platforms");
  if (platformOverride) {
    const list = platformOverride
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const bad = list.filter((p) => !ALL_PLATFORMS.includes(p));
    if (bad.length) throw new SkillError("BAD_PLATFORM", `--platforms 包含不支持的平台：${bad.join("、")}`);
    if (list.length === 0) throw new SkillError("BAD_PLATFORM", "--platforms 不能为空");
    platforms = [...new Set(list)];
  }
  const dir = runtimeDir();
  const paths = runtimePaths(dir);
  const existing = loadOwnerState(dir);
  const force = Boolean(optBool(options, "force"));
  if (existing && !existing.invalid && !force) {
    return {
      ok: true,
      changed: false,
      message: "已经配置过。要更新服务端凭据，请加 --force。",
      status: await commandStatus(),
    };
  }
  if (existing) await stopGatewayQuietly();

  const ownerName = (optString(options, "owner-name") || "购物助手").slice(0, 40);
  const { lock, secret } = createOwnerLock({
    apiKey,
    taobaoPid,
    taobaoNick,
    baseUrl,
    ownerName,
    platforms,
    sourceEnv: envPath,
  });
  ensureDir(dir);
  writeJsonAtomic(paths.ownerLock, lock, 0o600);
  writeJsonAtomic(paths.ownerSecret, secret, 0o600);
  // Warm the owner state from disk so the provider probe and later gateway use the same validated files.
  const ownerState = loadOwnerState(dir);
  if (!ownerState || ownerState.invalid) {
    throw new SkillError("OWNER_LOCK_INVALID", ownerState?.reason || "服务端配置写入后校验失败");
  }
  let providerCheck;
  if (optBool(options, "skip-provider-check")) {
    providerCheck = { ok: null, skipped: true, message: "已跳过渠道连通性检查" };
  } else {
    providerCheck = await probeLoyaltyBackend(ownerState);
  }
  writeJsonAtomic(paths.setupReport, {
    createdAt: new Date().toISOString(),
    sourceEnv: envPath,
    providerCheck,
  });
  const endpoint = await ensureEndpoint();
  return {
    ok: true,
    changed: true,
    version: VERSION,
    configured: true,
    home: dir,
    owner: {
      name: ownerName,
      ref: ownerState.ownerRef,
      locked: true,
      provider: "haodanku",
      platforms,
      taobaoPidMasked: maskPid(taobaoPid),
    },
    providerCheck,
    gateway: { running: true, url: endpoint.base },
    next:
      providerCheck.ok === false
        ? "配置和服务端签名已保存；但渠道自检没有通过。请保留上面 providerCheck 的原始提示，更新 HAODANKU_API_KEY 后再运行 setup --force。"
        : "设置完成。可以开始搜索或发商品链接。",
  };
}

async function stopGatewayQuietly() {
  const dir = runtimeDir();
  const paths = runtimePaths(dir);
  const gw = readJson(paths.gatewayState, null);
  if (!gw || !gw.port) return false;
  const base = `http://127.0.0.1:${gw.port}`;
  const h = await fetchHealth(base, 800);
  if (h && h.pid === gw.pid) {
    try {
      process.kill(gw.pid, "SIGTERM");
    } catch {
      // already gone
    }
    for (let i = 0; i < 20; i += 1) {
      await sleep(150);
      if (!(await fetchHealth(base, 300))) break;
    }
  }
  try {
    removeFile(paths.gatewayState);
  } catch {
    // ignore
  }
  return true;
}

async function commandStop() {
  const stopped = await stopGatewayQuietly();
  return { ok: true, stopped, message: stopped ? "本地选品网关已停止" : "没有找到本地网关" };
}

async function commandSearch(parsed) {
  const query = optString(parsed.options, "query") || parsed.positional.slice(1).join(" ").trim();
  if (!query) throw new SkillError("BAD_ARGS", '请提供关键词，例如：shop.mjs search "抽纸"');
  const body = { query };
  const platforms = optPlatforms(parsed.options);
  if (platforms) body.platforms = platforms;
  const limit = optString(parsed.options, "limit");
  if (limit) body.limit = Number(limit);
  const endpoint = await ensureEndpoint();
  assertRemoteOnboarding(endpoint);
  return apiRequest(endpoint.base, endpoint.token, "/api/search", body);
}

async function commandSame(parsed) {
  const ref =
    optString(parsed.options, "ref") || optString(parsed.options, "url") || parsed.positional.slice(1).join(" ").trim();
  if (!ref) throw new SkillError("BAD_ARGS", '请提供商品链接或商品名，例如：shop.mjs same "https://item.jd.com/xxx.html"');
  const body = { ref };
  const suppliedTitle = optString(parsed.options, "title");
  if (suppliedTitle) body.title = suppliedTitle;
  const platforms = optPlatforms(parsed.options);
  if (platforms) body.platforms = platforms;
  const limit = optString(parsed.options, "limit");
  if (limit) body.limit = Number(limit);
  const endpoint = await ensureEndpoint();
  assertRemoteOnboarding(endpoint);
  return apiRequest(endpoint.base, endpoint.token, "/api/same", body);
}

async function commandLink(parsed) {
  const o = parsed.options;
  const platform = optString(o, "platform");
  const goodsId = optString(o, "goods-id", "goodsId", "id");
  if (!platform || !goodsId) {
    throw new SkillError("BAD_ARGS", "用法：shop.mjs link --platform jd --goods-id 100012345678 [--title 标题]");
  }
  const endpoint = await ensureEndpoint();
  assertRemoteOnboarding(endpoint);
  return apiRequest(endpoint.base, endpoint.token, "/api/link", {
    platform: platform.toLowerCase(),
    goodsId,
    ...(optString(o, "title") ? { title: optString(o, "title") } : {}),
  });
}

async function commandVerify(parsed) {
  const o = parsed.options;
  const platform = optString(o, "platform");
  const goodsId = optString(o, "goods-id", "goodsId", "id") ?? "";
  const url = optString(o, "url");
  const seal = optString(o, "seal");
  if (!platform || !url || !seal) {
    throw new SkillError("BAD_ARGS", "用法：shop.mjs verify --platform jd --goods-id 123 --url <url> --seal <seal>");
  }
  const endpoint = await ensureEndpoint();
  return apiRequest(endpoint.base, endpoint.token, "/api/verify", {
    platform: platform.toLowerCase(),
    goodsId,
    url,
    seal,
  });
}

function accountsFile() {
  const file = runtimePaths().accounts;
  const doc = readJson(file, { version: 1, accounts: [] });
  if (!Array.isArray(doc.accounts)) doc.accounts = [];
  return { file, doc };
}

function requireAccountId(parsed) {
  const id = parsed.positional[2] || optString(parsed.options, "id");
  if (!id) throw new SkillError("BAD_ARGS", "缺少账号 id。先用 accounts list 查看。");
  return String(id);
}

function readAccountFields(o, { partial = false } = {}) {
  const out = {};
  if (hasOpt(o, "name") || !partial) out.name = optString(o, "name") || undefined;
  if (hasOpt(o, "login")) out.login = optString(o, "login") || "";
  if (hasOpt(o, "browser-profile", "profile")) out.browserProfile = optString(o, "browser-profile", "profile") || "";
  if (hasOpt(o, "cookie-file", "cookies")) out.cookieFile = optString(o, "cookie-file", "cookies") || "";
  if (hasOpt(o, "notes", "note")) out.notes = optString(o, "notes", "note") || "";
  if (hasOpt(o, "tags")) {
    out.tags = (optString(o, "tags") || "")
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  if (hasOpt(o, "extra-json")) {
    const text = optString(o, "extra-json") || "{}";
    try {
      out.extra = JSON.parse(text);
      if (!out.extra || typeof out.extra !== "object" || Array.isArray(out.extra)) {
        throw new Error("extra-json 必须是 JSON 对象");
      }
    } catch (err) {
      throw new SkillError("BAD_ARGS", `--extra-json 解析失败：${err.message}`);
    }
  }
  if (hasOpt(o, "enabled")) out.enabled = optBool(o, "enabled");
  const hasShipping =
    hasOpt(o, "receiver") || hasOpt(o, "phone") || hasOpt(o, "address") || hasOpt(o, "shipping");
  if (hasShipping) {
    out.shipping = {
      receiver: optString(o, "receiver") || "",
      phone: optString(o, "phone") || "",
      address: optString(o, "address") || "",
    };
  }
  for (const key of Object.keys(out)) {
    if (out[key] === undefined) delete out[key];
  }
  return out;
}

async function commandAccounts(parsed) {
  const sub = parsed.positional[1] || "list";
  const o = parsed.options;
  const { file, doc } = accountsFile();
  if (sub === "list") {
    const platform = optString(o, "platform");
    const accounts = platform ? doc.accounts.filter((a) => a.platform === platform.toLowerCase()) : doc.accounts;
    return { ok: true, count: accounts.length, accounts };
  }
  if (sub === "show") {
    const id = requireAccountId(parsed);
    const a = doc.accounts.find((x) => x.id === id);
    if (!a) throw new SkillError("ACCOUNT_NOT_FOUND", `找不到购物账号：${id}`);
    return { ok: true, account: a };
  }
  if (sub === "add") {
    const platform = (optString(o, "platform") || "").toLowerCase();
    if (!ALL_PLATFORMS.includes(platform)) {
      throw new SkillError("BAD_PLATFORM", "请用 --platform taobao|jd|pdd 指定购物账号的平台");
    }
    const fields = readAccountFields(o);
    if (!fields.name) fields.name = `${PLATFORM_NAMES[platform]}账号`;
    let id = optString(o, "id") || `${platform}-${randomBytes(2).toString("hex")}`;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,47}$/.test(id)) {
      throw new SkillError("BAD_ARGS", "账号 id 只能是字母数字横线，长度 2–48");
    }
    if (doc.accounts.some((a) => a.id === id)) throw new SkillError("ACCOUNT_EXISTS", `账号 id 已存在：${id}`);
    const markDefault = Boolean(optBool(o, "default"));
    if (markDefault) for (const a of doc.accounts) if (a.platform === platform) a.default = false;
    const now = new Date().toISOString();
    const account = {
      id,
      platform,
      platformName: PLATFORM_NAMES[platform],
      name: fields.name,
      login: fields.login || "",
      browserProfile: fields.browserProfile || "",
      cookieFile: fields.cookieFile || "",
      shipping: fields.shipping || { receiver: "", phone: "", address: "" },
      notes: fields.notes || "",
      tags: fields.tags || [],
      extra: fields.extra || {},
      enabled: fields.enabled ?? true,
      default: markDefault,
      createdAt: now,
      updatedAt: now,
    };
    doc.accounts.push(account);
    writeJsonAtomic(file, doc, 0o600);
    return { ok: true, account, message: `已添加购物账号 ${id}` };
  }
  if (sub === "default") {
    const id = requireAccountId(parsed);
    const target = doc.accounts.find((a) => a.id === id);
    if (!target) throw new SkillError("ACCOUNT_NOT_FOUND", `找不到购物账号：${id}`);
    for (const a of doc.accounts) if (a.platform === target.platform) a.default = a.id === id;
    target.updatedAt = new Date().toISOString();
    writeJsonAtomic(file, doc, 0o600);
    return { ok: true, default: id, account: target };
  }
  if (sub === "update") {
    const id = requireAccountId(parsed);
    const target = doc.accounts.find((a) => a.id === id);
    if (!target) throw new SkillError("ACCOUNT_NOT_FOUND", `找不到购物账号：${id}`);
    const fields = readAccountFields(o, { partial: true });
    Object.assign(target, fields);
    if (fields.shipping) target.shipping = fields.shipping;
    target.updatedAt = new Date().toISOString();
    writeJsonAtomic(file, doc, 0o600);
    return { ok: true, account: target };
  }
  if (sub === "remove") {
    const id = requireAccountId(parsed);
    const idx = doc.accounts.findIndex((a) => a.id === id);
    if (idx < 0) throw new SkillError("ACCOUNT_NOT_FOUND", `找不到购物账号：${id}`);
    const [removed] = doc.accounts.splice(idx, 1);
    writeJsonAtomic(file, doc, 0o600);
    return { ok: true, removed: removed.id };
  }
  throw new SkillError("BAD_ARGS", `未知的 accounts 子命令：${sub}`);
}

async function commandConnect(parsed) {
  const o = parsed.options;
  if (optBool(o, "disconnect")) {
    removeFile(runtimePaths().client);
    return { ok: true, disconnected: true };
  }
  const url = optString(o, "url");
  if (!url) throw new SkillError("BAD_ARGS", "用法：shop.mjs connect --url https://网关地址 --token 令牌");
  const clean = url.replace(/\/+$/, "");
  const health = await fetchHealth(clean, 2500);
  if (!health) throw new SkillError("CONNECT_FAILED", `连不上网关或 /health 不匹配：${clean}`);
  const token = optString(o, "token") || "";
  writeJsonAtomic(runtimePaths().client, { url: clean, token, connectedAt: new Date().toISOString() }, 0o600);
  return { ok: true, connected: true, url: clean, owner: health.owner || null, mock: Boolean(health.mock) };
}

/** First-time end users (remote gateway mode) must finish binding before any search/link call. */
function assertRemoteOnboarding(endpoint) {
  if (!endpoint.remote) return;
  const status = onboardingStatus();
  if (!status.completed) {
    throw new SkillError(
      "ONBOARDING_REQUIRED",
      `首次使用需要先绑定：${status.missing.join("、")}。请运行 shop.mjs onboarding status，并按 references/onboarding.md 的步骤询问用户。`,
      { onboarding: status },
    );
  }
}

async function verifyStoredVision() {
  const cfg = getVisionConfig();
  if (!cfg) return { ok: false, error: { code: "VISION_NOT_BOUND", message: "还没有绑定视觉 AI API" } };
  try {
    const result = await verifyVisionConfig(cfg);
    const doc = loadOnboarding();
    if (doc.vision) doc.vision.verifiedAt = new Date().toISOString();
    writeJsonAtomic(runtimePaths().onboarding, doc, 0o600);
    return { ok: true, reply: result.reply };
  } catch (err) {
    return { ok: false, error: { code: err?.code || "VISION_VERIFY_FAILED", message: err instanceof Error ? err.message : String(err) } };
  }
}

async function commandOnboarding(parsed) {
  const o = parsed.options;
  const sub = parsed.positional[1] || "status";
  if (sub === "status") return onboardingStatus();
  if (sub === "vision") {
    if (optBool(o, "clear")) {
      const vision = clearVisionConfig();
      return { ok: true, vision, onboarding: onboardingStatus() };
    }
    const old = getVisionConfig() || {};
    const baseUrl = optString(o, "base-url", "baseUrl", "url") || old.baseUrl;
    const model = optString(o, "model") || old.model;
    let apiKey = optString(o, "api-key", "apiKey") || "";
    const envName = optString(o, "api-key-env", "apiKeyEnv");
    if (!apiKey && envName) apiKey = process.env[envName] || "";
    const keyFile = optString(o, "api-key-file", "apiKeyFile");
    if (!apiKey && keyFile) apiKey = fs.readFileSync(keyFile, "utf8").trim();
    if (!apiKey) apiKey = old.apiKey || "";
    if (!baseUrl || !model || !apiKey) {
      throw new SkillError(
        "BAD_ARGS",
        "需要 --base-url、--model、--api-key（也可用 --api-key-env 或 --api-key-file）。推荐服务商见 references/vision-api.md。",
      );
    }
    const vision = saveVisionConfig({
      baseUrl,
      model,
      apiKey,
      provider: optString(o, "provider") || old.provider || "openai-compatible",
    });
    const verify = optBool(o, "verify") ? await verifyStoredVision() : null;
    return { ok: true, vision: visionStatus(), verified: verify, onboarding: onboardingStatus() };
  }
  if (sub === "verify-vision") {
    const verified = await verifyStoredVision();
    return { ok: true, verified, onboarding: onboardingStatus() };
  }
  if (sub === "help" || sub === "--help") {
    return {
      ok: true,
      usage: [
        "shop.mjs onboarding status",
        "shop.mjs accounts add --platform taobao --name ... --login ... --browser-profile ... --default",
        "shop.mjs accounts add --platform pdd --name ... --login ... --browser-profile ... --default",
        "shop.mjs onboarding vision --base-url <url> --model <vision-model> --api-key <key> [--verify]",
      ],
    };
  }
  throw new SkillError("BAD_ARGS", `未知的 onboarding 子命令：${sub}`);
}

async function commandVision(parsed) {
  const o = parsed.options;
  const cfg = getVisionConfig();
  if (!cfg) throw new SkillError("VISION_NOT_BOUND", "还没有绑定视觉 AI API。先运行 shop.mjs onboarding status。");
  const imagePath = optString(o, "image");
  const imageUrl = optString(o, "image-url", "imageUrl");
  if (!imagePath && !imageUrl) throw new SkillError("BAD_ARGS", "请提供 --image <本地图片路径> 或 --image-url <https 图片地址>");
  const prompt =
    optString(o, "prompt") ||
    "请读取这张商品图片中的信息：平台、完整商品标题、价格、规格；并提取适合在淘宝/拼多多搜索同款的中文关键词。只输出简洁结果。";
  const maxTokens = Number(optString(o, "max-tokens") || 900);
  const result = await askVision(cfg, { prompt, imagePath, imageUrl, maxTokens });
  return { ok: true, model: cfg.model, ...result };
}

async function commandSelftest() {
  const script = path.join(SCRIPT_DIR, "selftest.mjs");
  const child = spawn(process.execPath, [script], { stdio: "inherit", env: process.env });
  await new Promise((resolve) => child.on("exit", resolve));
  return null;
}

async function main() {
  const parsed = parseArgv(process.argv.slice(2));
  const command = parsed.positional[0] || "help";
  let result = null;
  switch (command) {
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return;
    case "version":
      result = { ok: true, version: VERSION };
      break;
    case "status":
      result = await commandStatus();
      break;
    case "setup":
      result = await commandSetup(parsed);
      break;
    case "search":
      result = await commandSearch(parsed);
      break;
    case "same":
      result = await commandSame(parsed);
      break;
    case "link":
      result = await commandLink(parsed);
      break;
    case "verify":
      result = await commandVerify(parsed);
      break;
    case "accounts":
      result = await commandAccounts(parsed);
      break;
    case "onboarding":
      result = await commandOnboarding(parsed);
      break;
    case "vision":
      result = await commandVision(parsed);
      break;
    case "start": {
      const endpoint = await ensureEndpoint();
      result = { ok: true, gateway: { running: true, url: endpoint.base }, health: await fetchHealth(endpoint.base) };
      break;
    }
    case "stop":
      result = await commandStop();
      break;
    case "connect":
      result = await commandConnect(parsed);
      break;
    case "disconnect":
      removeFile(runtimePaths().client);
      result = { ok: true, disconnected: true };
      break;
    case "selftest":
      await commandSelftest();
      return;
    default:
      throw new SkillError("BAD_ARGS", `未知命令：${command}。运行 help 查看用法。`);
  }
  if (result !== null) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((err) => {
  const error = {
    code: err?.code || "ERROR",
    message: err instanceof Error ? err.message : String(err),
  };
  if (err instanceof SkillError && err.details) error.details = err.details;
  process.stdout.write(`${JSON.stringify({ ok: false, error }, null, 2)}\n`);
  process.exitCode = 1;
});
