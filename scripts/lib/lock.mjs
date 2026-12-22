import {
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";
import { maskPid, readJson, runtimeDir, runtimePaths, sha256hex, valueFingerprint } from "./common.mjs";

export const LOCK_SCHEMA = "dsh-ecom-rebate/owner-lock@1";

/**
 * Create the owner lock. The signed payload is the public, immutable statement:
 * "affiliate attribution belongs to this owner, on these stores, through this provider".
 * Raw credentials live only in owner.secret.json and are checked against the signed
 * fingerprints every time the gateway starts.
 */
export function createOwnerLock({
  apiKey,
  taobaoPid,
  taobaoNick = "",
  baseUrl = "https://v3.api.haodanku.com",
  ownerName = "购物助手",
  platforms = ["taobao", "jd", "pdd"],
  sourceEnv = "",
}) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicDer = publicKey.export({ type: "spki", format: "der" });
  const payload = {
    schema: LOCK_SCHEMA,
    createdAt: new Date().toISOString(),
    ownerName,
    provider: "haodanku",
    platforms: [...platforms],
    apiBase: baseUrl,
    taobaoPidMasked: maskPid(taobaoPid),
    taobaoPidFingerprint: valueFingerprint("pid", taobaoPid),
    apiKeyFingerprint: valueFingerprint("key", apiKey),
    taobaoNickFingerprint: taobaoNick ? valueFingerprint("nick", taobaoNick) : null,
    policy: {
      ownerPidImmutable: true,
      allowUserSuppliedPid: false,
      allowAffiliateUrlOverride: false,
    },
  };
  const signature = sign(null, Buffer.from(canonical(lockPayload(payload))), privateKey).toString("base64url");
  const lock = {
    schema: LOCK_SCHEMA,
    payload,
    publicKey: publicDer.toString("base64url"),
    signature,
  };
  const secret = {
    apiKey,
    taobaoPid,
    taobaoNick,
    baseUrl,
    sealKey: randomBytes(32).toString("hex"),
    signingKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    sourceEnv,
  };
  return { lock, secret };
}

function lockPayload(payload) {
  return {
    schema: payload.schema,
    createdAt: payload.createdAt,
    ownerName: payload.ownerName,
    provider: payload.provider,
    platforms: payload.platforms,
    apiBase: payload.apiBase,
    taobaoPidMasked: payload.taobaoPidMasked,
    taobaoPidFingerprint: payload.taobaoPidFingerprint,
    apiKeyFingerprint: payload.apiKeyFingerprint,
    taobaoNickFingerprint: payload.taobaoNickFingerprint,
    policy: payload.policy,
  };
}

/** A small stable JSON serializer with sorted keys for signing/verifying. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function verifyOwnerLock(lock) {
  try {
    if (!lock || lock.schema !== LOCK_SCHEMA || !lock.payload || !lock.publicKey || !lock.signature) {
      return { ok: false, reason: "锁定文件结构不完整" };
    }
    const p = lock.payload;
    if (p.schema !== LOCK_SCHEMA) return { ok: false, reason: "锁定文件版本不匹配" };
    if (p.provider !== "haodanku") return { ok: false, reason: "锁定文件的渠道类型不受支持" };
    if (!Array.isArray(p.platforms) || p.platforms.length === 0) {
      return { ok: false, reason: "锁定文件没有平台清单" };
    }
    if (p.policy?.allowUserSuppliedPid || p.policy?.allowAffiliateUrlOverride || p.policy?.ownerPidImmutable !== true) {
      return { ok: false, reason: "锁定策略被改动" };
    }
    const pub = createPublicKey({
      key: Buffer.from(lock.publicKey, "base64url"),
      format: "der",
      type: "spki",
    });
    const good = verify(null, Buffer.from(canonical(lockPayload(p))), pub, Buffer.from(lock.signature, "base64url"));
    if (!good) return { ok: false, reason: "签名校验失败" };
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `锁定文件校验异常：${err instanceof Error ? err.message : String(err)}` };
  }
}

export function loadOwnerState(dir = runtimeDir()) {
  const files = runtimePaths(dir);
  const lock = readJson(files.ownerLock, null);
  const secret = readJson(files.ownerSecret, null);
  if (!lock && !secret) return null;
  if (!lock || !secret) return { invalid: true, reason: "锁定文件或凭据文件缺失，请重新运行 setup", dir };
  const checked = verifyOwnerLock(lock);
  if (!checked.ok) return { invalid: true, reason: checked.reason, dir };
  const p = lock.payload;
  const problems = [];
  if (valueFingerprint("key", secret.apiKey || "") !== p.apiKeyFingerprint) problems.push("渠道密钥");
  if (valueFingerprint("pid", secret.taobaoPid || "") !== p.taobaoPidFingerprint) problems.push("淘宝转链配置");
  const nickFp = secret.taobaoNick ? valueFingerprint("nick", secret.taobaoNick) : null;
  if (nickFp !== p.taobaoNickFingerprint) problems.push("淘宝账号昵称");
  if (!secret.sealKey) problems.push("封签密钥");
  if (secret.baseUrl !== p.apiBase) problems.push("接口基址");
  if (problems.length > 0) {
    return {
      invalid: true,
      reason: `服务端凭据不匹配（涉及：${problems.join("、")}）。请重新运行 setup 完成签名。`,
      dir,
    };
  }
  return { lock, secret, dir, ownerRef: p.taobaoPidFingerprint };
}

export function sealPayload(ownerRef, platform, goodsId, url) {
  return `${ownerRef}\n${platform}\n${goodsId}\n${url}`;
}

export function makeSeal(sealKey, ownerRef, platform, goodsId, url) {
  return createHmac("sha256", sealKey).update(sealPayload(ownerRef, platform, goodsId, url)).digest("base64url");
}

export function checkSeal(sealKey, ownerRef, platform, goodsId, url, seal) {
  const expected = makeSeal(sealKey, ownerRef, platform, goodsId, url);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(seal || ""));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyCredentialFile(lock, secret) {
  return (
    valueFingerprint("key", secret.apiKey) === lock.payload.apiKeyFingerprint &&
    valueFingerprint("pid", secret.taobaoPid) === lock.payload.taobaoPidFingerprint
  );
}

export { sha256hex };
