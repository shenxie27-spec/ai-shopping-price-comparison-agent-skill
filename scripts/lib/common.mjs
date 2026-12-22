import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
export const VERSION = "1.0.0";
export const SERVICE_NAME = "dsh-ecom-rebate";
export const DEFAULT_PORT = 8793;
export const PLATFORM_NAMES = {
  taobao: "淘宝 / 天猫",
  jd: "京东",
  pdd: "拼多多",
};
export const ALL_PLATFORMS = ["taobao", "jd", "pdd"];

export class SkillError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "SkillError";
    this.code = code;
    this.details = details;
  }
}

/** Runtime state (owner lock, accounts, gateway pid). Kept outside the skill folder. */
export function runtimeDir() {
  const fromEnv = process.env.DSH_ECOM_REBATE_HOME;
  return path.resolve(fromEnv && fromEnv.trim() ? fromEnv : path.join(os.homedir(), ".dsh-ecom-rebate"));
}

export function runtimePaths(dir = runtimeDir()) {
  return {
    dir,
    ownerLock: path.join(dir, "owner.lock.json"),
    ownerSecret: path.join(dir, "owner.secret.json"),
    setupReport: path.join(dir, "setup-report.json"),
    accounts: path.join(dir, "accounts.json"),
    gatewayState: path.join(dir, "gateway.json"),
    gatewayLog: path.join(dir, "gateway.log"),
    client: path.join(dir, "client.json"),
    onboarding: path.join(dir, "onboarding.json"),
  };
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err && err.code === "ENOENT") return fallback;
    throw new SkillError("BAD_JSON", `读取失败（JSON 损坏）：${file}`, { cause: String(err) });
  }
}

export function writeJsonAtomic(file, value, mode = 0o600) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, mode);
  } catch {
    // Windows 上 chmod 只影响只读位；访问控制由当前用户目录承担。
  }
}

export function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if (!err || err.code !== "ENOENT") throw err;
  }
}

export function canonicalize(value) {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v)).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256hex(input) {
  return createHash("sha256").update(String(input), "utf8").digest("hex");
}

/** Stable, non-reversible fingerprint used to name the owner lock. */
export function valueFingerprint(kind, value) {
  return sha256hex(`dsh-ecom-rebate/${kind}:${value}`).slice(0, 20);
}

export function maskPid(pid) {
  const s = String(pid || "");
  if (s.length <= 12) return s.replace(/(.{4}).+(.{4})/, "$1…$2");
  return `${s.slice(0, 9)}…${s.slice(-4)}`;
}

export function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getPlatforms(value, allowed = ALL_PLATFORMS) {
  if (value === undefined || value === null || value === "") return [...allowed];
  const list = Array.isArray(value) ? value : String(value).split(/[,\s]+/);
  const normalized = [...new Set(list.map((p) => String(p).trim().toLowerCase()).filter(Boolean))];
  if (normalized.length === 0) return [...allowed];
  const bad = normalized.filter((p) => !allowed.includes(p));
  if (bad.length > 0) {
    throw new SkillError(
      "BAD_PLATFORM",
      `不支持的平台：${bad.join("、")}。只支持 ${allowed.join(" / ")}。`,
    );
  }
  return normalized;
}

/** Prefer an exact set of platforms but keep their order deterministic. */
export function orderPlatforms(platforms, allowed = ALL_PLATFORMS) {
  const set = new Set(platforms);
  return allowed.filter((p) => set.has(p));
}

export function normalizeText(value) {
  return String(value ?? "").normalize("NFKC").trim();
}
