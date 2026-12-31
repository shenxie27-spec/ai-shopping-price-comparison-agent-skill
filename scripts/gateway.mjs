#!/usr/bin/env node
import http from "node:http";
import crypto from "node:crypto";
import { readJson, runtimeDir, runtimePaths, SERVICE_NAME, SkillError, VERSION, writeJsonAtomic } from "./lib/common.mjs";
import { loadOwnerState } from "./lib/lock.mjs";
import { createService } from "./lib/service.mjs";
import { createLoyaltyRuntime } from "./lib/loyalty.mjs";

const MAX_BODY = 256 * 1024;
const state = runtimePaths(runtimeDir());
const startedAt = new Date().toISOString();

function failStart(message) {
  console.error(`[ecom-rebate gateway] ${message}`);
  process.exit(2);
}

let ownerState;
try {
  ownerState = loadOwnerState(state.dir);
} catch (err) {
  failStart(err instanceof Error ? err.message : String(err));
}
if (!ownerState) failStart("尚未完成服务端配置。请先运行：shop.mjs setup --from-env <原软件.env路径>");
if (ownerState.invalid) failStart(`服务端配置校验失败：${ownerState.reason}`);

const mock = process.env.DSH_ECOM_REBATE_MOCK === "1";
let backend;
try {
  backend = await createLoyaltyRuntime(ownerState, { mock });
} catch (err) {
  failStart(err instanceof Error ? err.message : String(err));
}
const service = createService(ownerState, backend);
const accessToken = process.env.DSH_ECOM_REBATE_TOKEN || "";
const sessionSecret = process.env.DSH_ECOM_REBATE_SESSION_SECRET || accessToken;
const sessionTtlMinutes = Number(process.env.DSH_ECOM_REBATE_SESSION_TTL_MINUTES || 15);
const host = process.env.DSH_ECOM_REBATE_HOST || "127.0.0.1";
const port = Number(process.env.DSH_ECOM_REBATE_PORT || 8793);
// Optional simple protection for a publicly shared token (0 = disabled for local owner use).
const rateLimitPerMinute = Number(process.env.DSH_ECOM_REBATE_RATE_LIMIT || 0);
const rateBuckets = new Map();

function checkRateLimit(req) {
  if (!(rateLimitPerMinute > 0)) return null;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now >= bucket.reset) {
    bucket = { count: 0, reset: now + 60_000 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > rateLimitPerMinute) {
    return Math.max(1, Math.ceil((bucket.reset - now) / 1000));
  }
  if (rateBuckets.size > 2000) {
    for (const [key, value] of rateBuckets) if (now >= value.reset) rateBuckets.delete(key);
  }
  return null;
}

/** HMAC-SHA256 session tokens so the public mobile page never ships the long-term token. */
function createSessionToken(ip) {
  const expiresAt = Date.now() + sessionTtlMinutes * 60_000;
  const payload = `${expiresAt}.${ip}`;
  const signature = crypto.createHmac("sha256", sessionSecret).update(payload).digest("hex");
  return { token: `${expiresAt}.${signature}`, expiresAt };
}

function verifySessionToken(token, ip) {
  const [expiresAt, signature] = String(token || "").split(".");
  const expires = Number(expiresAt);
  if (!Number.isFinite(expires) || Date.now() > expires) return false;
  const expected = crypto.createHmac("sha256", sessionSecret).update(`${expiresAt}.${ip}`).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(signature, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

const ROUTES = {
  "/api/search": { allowed: ["query", "platforms", "limit"], run: (body) => service.search(body) },
  "/api/same": { allowed: ["ref", "title", "platforms", "limit"], run: (body) => service.same(body) },
  "/api/link": { allowed: ["platform", "goodsId", "title"], run: (body) => service.link(body.platform, body.goodsId, body.title || "") },
  "/api/verify": { allowed: ["platform", "goodsId", "url", "seal"], run: (body) => service.verify(body) },
};

const BAD_REQUEST_CODES = new Set([
  "BAD_QUERY",
  "BAD_PLATFORM",
  "BAD_GOODS_ID",
  "BAD_VERIFY_ARGS",
  "BAD_BODY",
  "UNKNOWN_FIELD",
  "OWNER_FIELD_LOCKED",
  "REQUEST_TOO_LARGE",
  "UNSUPPORTED_URL",
  "REFERENCE_UNRESOLVED",
]);

function statusFor(code) {
  if (BAD_REQUEST_CODES.has(code)) return 400;
  if (code === "NOT_CONFIGURED") return 503;
  return 502;
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new SkillError("REQUEST_TOO_LARGE", "请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text.trim() ? JSON.parse(text) : {});
      } catch {
        reject(new SkillError("BAD_BODY", "请求体不是有效 JSON"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function assertFields(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new SkillError("BAD_BODY", "请求体必须是 JSON 对象");
  }
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length > 0) {
    const locked = extra.filter((key) =>
      /pid|apikey|api_key|secret|token|affiliate|owner|url|link|callback|site/i.test(key),
    );
    if (locked.length > 0) {
      throw new SkillError(
        "OWNER_FIELD_LOCKED",
        `请求里包含受保护的链接配置字段（${locked.join("、")}）。链接配置由服务端签名固定，任何请求都不能覆盖。`,
      );
    }
    throw new SkillError("UNKNOWN_FIELD", `未知请求字段：${extra.join("、")}`);
  }
}

function health() {
  return {
    ok: true,
    service: SERVICE_NAME,
    version: VERSION,
    pid: process.pid,
    startedAt,
    mock,
    provider: ownerState.lock.payload.provider,
    platforms: ownerState.lock.payload.platforms,
    owner: service.ownerPublic,
  };
}

let lastHealth = null;
function clientIp(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      lastHealth = health();
      sendJson(res, 200, lastHealth);
      return;
    }
    // Session bootstrap: the mobile page exchanges an origin-only handshake for a
    // short-lived HMAC session token, so the long-term access token is never
    // shipped in front-end code.
    if (req.method === "GET" && url.pathname === "/session") {
      const retryAfter = checkRateLimit(req);
      if (retryAfter !== null) {
        res.setHeader("retry-after", String(retryAfter));
        sendJson(res, 429, { ok: false, error: { code: "RATE_LIMITED", message: `请求过于频繁，请 ${retryAfter} 秒后再试` } });
        return;
      }
      const session = createSessionToken(clientIp(req));
      sendJson(res, 200, { ok: true, sessionToken: session.token, expiresAt: new Date(session.expiresAt).toISOString(), ttlMinutes: sessionTtlMinutes });
      return;
    }
    if (accessToken) {
      const header = req.headers.authorization || "";
      if (header === `Bearer ${accessToken}`) {
        // Long-term token (CLI / trusted clients).
      } else if (header.startsWith("Bearer ") && verifySessionToken(header.slice("Bearer ".length), clientIp(req))) {
        // Short-lived session token minted by GET /session for the mobile page.
      } else {
        sendJson(res, 401, { ok: false, error: { code: "UNAUTHORIZED", message: "缺少或错误的访问令牌" } });
        return;
      }
    }
    const retryAfter = checkRateLimit(req);
    if (retryAfter !== null) {
      res.setHeader("retry-after", String(retryAfter));
      sendJson(res, 429, {
        ok: false,
        error: { code: "RATE_LIMITED", message: `请求过于频繁，请 ${retryAfter} 秒后再试` },
      });
      return;
    }
    const route = ROUTES[url.pathname];
    if (!route) {
      sendJson(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "接口不存在" } });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "请使用 POST" } });
      return;
    }
    const body = await readBody(req);
    assertFields(body, route.allowed);
    if (body.platforms !== undefined && !Array.isArray(body.platforms)) {
      throw new SkillError("BAD_PLATFORM", "platforms 必须是数组，例如 [\"taobao\",\"jd\",\"pdd\"]");
    }
    const result = await route.run(body);
    sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    const code = err instanceof SkillError ? err.code : "INTERNAL_ERROR";
    const message = err instanceof Error ? err.message : String(err);
    const status = err instanceof SkillError ? statusFor(code) : 500;
    const payload = { ok: false, error: { code, message } };
    if (err instanceof SkillError && err.details) payload.error.details = err.details;
    if (status >= 500) console.error(`[ecom-rebate gateway] ${code}: ${message}`);
    if (!res.headersSent) sendJson(res, status, payload);
    else res.end();
  }
});

server.on("error", (err) => {
  console.error(`[ecom-rebate gateway] 监听失败：${err.message}`);
  process.exit(3);
});

server.listen(port, host, () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  if (!mock) {
    writeJsonAtomic(
      state.gatewayState,
      { pid: process.pid, host, port: actualPort, startedAt, version: VERSION },
      0o600,
    );
  }
  console.log(`[ecom-rebate gateway] ${SERVICE_NAME} v${VERSION} listening on http://${host}:${actualPort}${mock ? " [mock]" : ""}`);
});

function shutdown() {
  try {
    const prev = readJson(state.gatewayState, null);
    if (prev && prev.pid === process.pid) {
      // best-effort cleanup
      try {
        process.getBuiltinModule("node:fs").unlinkSync(state.gatewayState);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

export { server };
