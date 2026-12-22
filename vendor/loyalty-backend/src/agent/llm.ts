import type { LlmConfig } from "../config.js";
import { CATEGORIES, detectCategory, extractSpecHints } from "./normalize.js";

export interface Intent {
  text: string;
  category?: string;
  specHints: string[];
  platformFilter: string[];
  isLink: boolean;
  linkUrl?: string;
}

const PLATFORM_KEYWORDS: { key: string; words: string[] }[] = [
  { key: "jd", words: ["京东", "东哥", "自营"] },
  { key: "pdd", words: ["拼多多", "多多", "pdd", "拼单"] },
  { key: "taobao", words: ["淘宝", "天猫", "淘宝天猫", "淘"] },
];

/** 规则引擎：不依赖大模型也能解析用户意图。 */
export function parseIntentRules(text: string): Intent {
  const linkMatch = text.match(/https?:\/\/[^\s]+/);
  const tklMatch = text.match(/[¥￥]\s*([a-zA-Z0-9]{8,})\s*[¥￥]/) ?? text.match(/\[C\$\w{8,}\]/);
  const isLink = Boolean(linkMatch || tklMatch);
  const category = detectCategory(text)?.category;
  const lower = text.toLowerCase();
  const platformFilter = PLATFORM_KEYWORDS.filter((p) =>
    p.words.some((w) => lower.includes(w.toLowerCase())),
  ).map((p) => p.key);
  return {
    text,
    category,
    specHints: extractSpecHints(text),
    platformFilter: Array.from(new Set(platformFilter)),
    isLink,
    linkUrl: linkMatch?.[0],
  };
}

/**
 * 可选 LLM 增强：配置 LLM_* 环境变量后，用大模型解析复杂意图；
 * 任何失败都回落到规则引擎，保证服务可用。
 */
export async function parseIntent(text: string, llm: LlmConfig): Promise<Intent> {
  if (!llm.baseUrl || !llm.apiKey || !llm.model) {
    return parseIntentRules(text);
  }
  try {
    const res = await fetch(`${llm.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${llm.apiKey}`,
      },
      body: JSON.stringify({
        model: llm.model,
        temperature: 0,
        max_tokens: 400,
        thinking: { type: "disabled" },
        messages: [
          {
            role: "system",
            content:
              "你是电商比价意图解析器。只输出 JSON：{\"category\":\"品类或空\",\"specHints\":[\"规格\"],\"platformFilter\":[\"jd/pdd/taobao\"],\"isLink\":false,\"linkUrl\":null}",
          },
          { role: "user", content: text },
        ],
      }),
    });
    if (!res.ok) return parseIntentRules(text);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content ?? "";
    const parsed = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as Partial<Intent>;
    const rules = parseIntentRules(text);
    // 品类白名单：LLM 返回的品类必须是已知品类键/中文名，否则回落规则引擎，避免覆盖规则结果
    const def = CATEGORIES.find((d) => d.category === parsed.category || d.label === parsed.category);
    const category = def ? def.category : rules.category;
    const specHints = Array.isArray(parsed.specHints) && parsed.specHints.length > 0 ? parsed.specHints : rules.specHints;
    return { ...rules, ...parsed, category, specHints };
  } catch {
    return parseIntentRules(text);
  }
}
