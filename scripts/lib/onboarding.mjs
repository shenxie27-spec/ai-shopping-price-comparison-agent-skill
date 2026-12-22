import { readJson, runtimeDir, runtimePaths } from "./common.mjs";
import { visionStatus } from "./vision.mjs";

export const REQUIRED_ACCOUNT_PLATFORMS = ["taobao", "pdd"];

function hasBinding(account) {
  return Boolean(account && account.enabled !== false && (account.login || account.browserProfile || account.cookieFile));
}

/** Computed from the user's own local accounts.json + onboarding.json. Never sent to the gateway. */
export function onboardingStatus(dir = runtimeDir()) {
  const accounts = readJson(runtimePaths(dir).accounts, { accounts: [] }).accounts || [];
  const byPlatform = {};
  for (const platform of REQUIRED_ACCOUNT_PLATFORMS) {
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
    completed: missing.length === 0,
    requiredPlatforms: REQUIRED_ACCOUNT_PLATFORMS,
    accounts: byPlatform,
    vision,
    missing,
  };
}

