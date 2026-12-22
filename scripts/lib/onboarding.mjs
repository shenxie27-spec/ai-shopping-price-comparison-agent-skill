import { readJson, runtimeDir, runtimePaths } from "./common.mjs";
import { visionStatus } from "./vision.mjs";

export const OPTIONAL_ACCOUNT_PLATFORMS = ["taobao", "pdd"];

function hasBinding(account) {
  return Boolean(account && account.enabled !== false && (account.login || account.browserProfile || account.cookieFile));
}

/**
 * Optional enhanced setup for the CLI skill (accounts + vision API).
 * Search itself never requires these. They are local and never sent to the gateway.
 */
export function onboardingStatus(dir = runtimeDir()) {
  const accounts = readJson(runtimePaths(dir).accounts, { accounts: [] }).accounts || [];
  const byPlatform = {};
  for (const platform of OPTIONAL_ACCOUNT_PLATFORMS) {
    const list = accounts.filter((a) => a.platform === platform && hasBinding(a));
    const def = list.find((a) => a.default) || list[0] || null;
    byPlatform[platform] = {
      bound: list.length > 0,
      count: list.length,
      defaultId: def ? def.id : null,
      defaultName: def ? def.name : null,
      hasLoginState: list.some((a) => a.browserProfile || a.cookieFile),
    };
  }
  const vision = visionStatus(dir);
  const missing = [];
  if (!byPlatform.taobao.bound) missing.push("淘宝/天猫账号");
  if (!byPlatform.pdd.bound) missing.push("拼多多账号");
  if (!vision.bound) missing.push("具有视觉能力的 AI API");
  return {
    ok: true,
    required: false,
    optional: true,
    completed: missing.length === 0,
    optionalPlatforms: OPTIONAL_ACCOUNT_PLATFORMS,
    accounts: byPlatform,
    vision,
    missing,
    note: "以上都是可选增强；搜索不需要绑定账号或视觉 API。手机用户直接打开 https://api.solzero.top/ecom-rebate-app/ 即可使用。",
  };
}
