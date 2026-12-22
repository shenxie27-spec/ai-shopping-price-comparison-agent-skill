import fs from "node:fs";
import path from "node:path";
import {
  SkillError,
  readJson,
  runtimeDir,
  runtimePaths,
  writeJsonAtomic,
} from "./common.mjs";

const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function maskApiKey(key) {
  const s = String(key || "");
  if (!s) return "";
  if (s.length <= 8) return "***";
  return `${s.slice(0, 3)}…${s.slice(-4)}`;
}

export function loadOnboarding(dir = runtimeDir()) {
  const doc = readJson(runtimePaths(dir).onboarding, { version: 1, vision: null });
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { version: 1, vision: null };
  return doc;
}

export function visionStatus(dir = runtimeDir()) {
  const v = loadOnboarding(dir).vision;
  const bound = Boolean(v && v.baseUrl && v.model && typeof v.apiKey === "string");
  return {
    bound,
    provider: v?.provider || null,
    baseUrl: v?.baseUrl || null,
    model: v?.model || null,
    apiKeyMasked: v?.apiKey ? maskApiKey(v.apiKey) : null,
    verifiedAt: v?.verifiedAt || null,
  };
}

export function getVisionConfig(dir = runtimeDir()) {
  const v = loadOnboarding(dir).vision;
  if (!v || !v.baseUrl || !v.model) return null;
  return v;
}

export function saveVisionConfig(input, dir = runtimeDir()) {
  const baseUrl = String(input.baseUrl || "").trim().replace(/\/+$/, "");
  const model = String(input.model || "").trim();
  const apiKey = String(input.apiKey ?? "").trim();
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new SkillError("BAD_ARGS", "--base-url 必须是 http(s) 的 OpenAI-compatible API 地址");
  }
  if (!model) throw new SkillError("BAD_ARGS", "缺少 --model（必须是支持图片输入的视觉模型）");
  if (!apiKey) throw new SkillError("BAD_ARGS", "缺少 --api-key（或 --api-key-env / --api-key-file）");
  const doc = loadOnboarding(dir);
  const now = new Date().toISOString();
  doc.version = 1;
  doc.vision = {
    provider: String(input.provider || "openai-compatible").trim() || "openai-compatible",
    baseUrl,
    model,
    apiKey,
    boundAt: now,
    verifiedAt: null,
  };
  writeJsonAtomic(runtimePaths(dir).onboarding, doc, 0o600);
  return visionStatus(dir);
}

export function clearVisionConfig(dir = runtimeDir()) {
  const doc = loadOnboarding(dir);
  doc.vision = null;
  writeJsonAtomic(runtimePaths(dir).onboarding, doc, 0o600);
  return visionStatus(dir);
}

export function visionApiUrl(baseUrl) {
  return `${String(baseUrl).replace(/\/+$/, "")}/chat/completions`;
}

export async function chatCompletion(cfg, messages, { fetchImpl = globalThis.fetch, maxTokens = 800 } = {}) {
  if (!cfg || !cfg.baseUrl || !cfg.model) {
    throw new SkillError("VISION_NOT_BOUND", "还没有绑定视觉 AI API。请运行 shop.mjs onboarding status 查看。");
  }
  let res;
  try {
    res = await fetchImpl(visionApiUrl(cfg.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new SkillError("VISION_API_UNREACHABLE", `视觉 API 连不上：${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SkillError("VISION_API_BAD_RESPONSE", `视觉 API 返回了非 JSON 内容（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    const reason = json?.error?.message || json?.message || text.slice(0, 200);
    throw new SkillError("VISION_API_ERROR", `视觉 API HTTP ${res.status}：${reason}`);
  }
  const message = json?.choices?.[0]?.message;
  let content = message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
  }
  if (typeof content !== "string" || !content.trim()) {
    throw new SkillError("VISION_API_EMPTY", "视觉 API 没有返回文本内容（请确认该 model 支持图片输入）");
  }
  return content.trim();
}

export async function verifyVisionConfig(cfg, options = {}) {
  const reply = await chatCompletion(
    cfg,
    [{ role: "user", content: "请只回复两个字母：OK" }],
    { ...options, maxTokens: 8 },
  );
  return { ok: true, reply: reply.slice(0, 80) };
}

/**
 * Send a screenshot / product image + prompt to the user's own vision API.
 * Supports either a local image path or a remote https image URL.
 */
export async function askVision(cfg, { prompt, imagePath, imageUrl, maxTokens = 900, fetchImpl = globalThis.fetch } = {}) {
  if (!prompt || !String(prompt).trim()) throw new SkillError("BAD_ARGS", "缺少图片识别 prompt");
  const content = [{ type: "text", text: String(prompt) }];
  if (imagePath) {
    const full = path.resolve(imagePath);
    const stat = fs.statSync(full);
    if (!stat.isFile()) throw new SkillError("BAD_ARGS", `不是图片文件：${full}`);
    if (stat.size > 12 * 1024 * 1024) throw new SkillError("BAD_ARGS", "图片超过 12MB，请压缩后再试");
    const mime = MIME_BY_EXT[path.extname(full).toLowerCase()];
    if (!mime) throw new SkillError("BAD_ARGS", "只支持 png / jpg / jpeg / webp / gif 图片");
    const data = fs.readFileSync(full).toString("base64");
    content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${data}` } });
  } else if (imageUrl) {
    if (!/^(https?:\/\/|data:image\/)/i.test(String(imageUrl))) {
      throw new SkillError("BAD_ARGS", "image-url 必须是 https 或 data:image");
    }
    content.push({ type: "image_url", image_url: { url: String(imageUrl) } });
  } else {
    throw new SkillError("BAD_ARGS", "请提供 --image <本地图片路径> 或 --image-url <https 图片地址>");
  }
  const text = await chatCompletion(cfg, [{ role: "user", content }], { fetchImpl, maxTokens });
  return { ok: true, text };
}

