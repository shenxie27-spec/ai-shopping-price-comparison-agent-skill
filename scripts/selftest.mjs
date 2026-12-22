#!/usr/bin/env node
/**
 * Offline end-to-end test. Uses a temporary runtime dir and the ORIGINAL
 * loyalty-dapp MockAdapter (vendored) — never touches the real owner lock or
 * spends Haodanku quota.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { runtimePaths, runtimeDir, writeJsonAtomic, valueFingerprint, SERVICE_NAME } from "./lib/common.mjs";
import { createOwnerLock, loadOwnerState, verifyOwnerLock } from "./lib/lock.mjs";
import { assertSafeAffiliateUrl, createService } from "./lib/service.mjs";
import { createLoyaltyRuntime, loadLoyaltyModules } from "./lib/loyalty.mjs";
import { buildSameKeywords } from "./lib/text.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOP = path.join(HERE, "shop.mjs");
const GATEWAY = path.join(HERE, "gateway.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ecom-rebate-selftest-"));
const ownerPid = "mm_123456789_1234567890_123456789012";
const evilPid = "mm_999999999_9999999999_999999999999";
let passed = 0;
let child = null;

function check(condition, label) {
  if (!condition) throw new Error(`FAIL — ${label}`);
  passed += 1;
  console.log(`PASS  ${label}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

async function waitHealth(base, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${base}/health`, { signal: AbortSignal.timeout(800) });
      if (r.ok) return await r.json();
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

async function main() {
  const port = await getFreePort();
  process.env.DSH_ECOM_REBATE_HOME = tmp;
  process.env.DSH_ECOM_REBATE_PORT = String(port);
  process.env.DSH_ECOM_REBATE_MOCK = "1";
  const base = `http://127.0.0.1:${port}`;
  const p = runtimePaths(tmp);

  const { lock, secret } = createOwnerLock({
    apiKey: "TEST_ONLY_KEY_123",
    taobaoPid: ownerPid,
    taobaoNick: "",
    ownerName: "自测服务",
  });
  secret.sealKey = randomBytes(32).toString("hex");
  writeJsonAtomic(p.ownerLock, lock);
  writeJsonAtomic(p.ownerSecret, secret);
  const loaded = loadOwnerState(tmp);
  check(Boolean(loaded && loaded.lock && loaded.secret), "owner lock loads from disk");
  check(verifyOwnerLock(lock).ok === true, "owner lock signature verifies");

  // --- original logic is actually imported (no JS re-implementation of adapters/scoring) ---
  const mods = await loadLoyaltyModules();
  check(
    typeof mods.compareProducts === "function" && typeof mods.scoreProduct === "function" && typeof mods.parseIntentRules === "function",
    "original compare/scoring/intent modules are loaded from vendor",
  );
  check(mods.normalize.extractBrand("维达（Vinda）抽纸 羊绒感面纸70抽*3包M码") === "维达", "original extractBrand is used");
  check(
    buildSameKeywords("维达（Vinda）抽纸 羊绒感面纸70抽*3包M码 敏感肌适用 卫生纸纸巾 纸抽").some(
      (k) => /70抽/.test(k) && /3包/.test(k) && !/敏感肌适用/.test(k),
    ),
    "same-item keyword variants include a concise brand+category+spec fallback",
  );

  const backend = await createLoyaltyRuntime(loaded, { mock: true });
  check(backend.registry.list().length === 3, "original buildRegistry builds three adapters in mock mode");

  // --- unavailable-link handling: mutate a result copy only in this in-memory test ---
  const zeroBackend = await createLoyaltyRuntime(loaded, { mock: true });
  const zeroCompare = zeroBackend.compareProducts;
  const zeroWrapped = {
    ...zeroBackend,
    compareProducts: async (opts) => {
      const r = await zeroCompare(opts);
      const w = r.winners.find((x) => x.platform === "pdd");
      if (w) {
        w.product.commissionYuan = 0;
        w.product.commissionRatePct = 0;
      }
      return r;
    },
  };
  const zeroSvc = createService(loaded, zeroWrapped);
  const zeroResult = await zeroSvc.search({ query: "纸巾", limit: 5 });
  const zeroPick = zeroResult.picks.find((x) => x.platform === "pdd");
  check(
    zeroPick && zeroPick.buyUrl === null,
    "winner without an available link is kept but has no buyUrl",
  );
  check(
    zeroResult.picks.some((x) => x.platform !== "pdd" && Boolean(x.buyUrl)),
    "other platform picks in the same search still have buyUrl",
  );

  const stderr = [];
  child = spawn(process.execPath, [GATEWAY], {
    env: { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (d) => stderr.push(d.toString()));
  const health = await waitHealth(base);
  if (!health) throw new Error(`gateway did not start: ${stderr.join("")}`);
  check(health.service === SERVICE_NAME && health.mock === true, "gateway starts in mock mode");
  check(health.owner.locked === true && health.owner.ref === loaded.ownerRef, "health exposes locked owner ref");
  check(!JSON.stringify(health).includes(ownerPid), "health does not leak full PID or API key");

  async function post(route, body) {
    const r = await fetch(`${base}${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json() };
  }

  const search = await post("/api/search", { query: "纸巾", limit: 5 });
  check(search.status === 200 && search.json.ok === true, "keyword search returns ok");
  check(search.json.picks.length === 3, "original compare returns one winner per platform");
  check(search.json.matchMode === "category-spec" && search.json.category === "tissue", "original category-spec match mode is reported");
  check(typeof search.json.summary === "string" && search.json.summary.includes("已为你比价 3 个平台"), "original compare summary is returned");
  check(search.json.candidates.length > 0, "search returns trusted candidates");
  check(search.json.candidates.every((c) => c.trusted === true), "untrusted shops are filtered out by original logic");
  check(!search.json.candidates.some((c) => c.title.includes("拼单卷纸")), "low-priced non-official shop is excluded");
  check(search.json.picks.every((x) => typeof x.score === "number" && x.score > 0), "picks carry original scoreProduct score");
  check(
    search.json.picks.every((x) => !("commissionYuan" in x) && !("commissionRatePct" in x) && !("hasCommission" in x)),
    "picks do not expose internal channel fields",
  );
  const tbPick = search.json.picks.find((x) => x.platform === "taobao");
  const jdPick = search.json.picks.find((x) => x.platform === "jd");
  const pddPick = search.json.picks.find((x) => x.platform === "pdd");
  check(Boolean(tbPick && tbPick.buyUrl && tbPick.seal), "picks carry buyUrl and seal");
  check(tbPick.owner.ref === loaded.ownerRef && tbPick.owner.locked === true, "pick carries locked owner attribution");
  check(
    tbPick.title.includes("维达超韧抽纸卷纸") && jdPick.price === 23.2 && pddPick.price === 20.4,
    "original MockAdapter normalized picks/prices are used",
  );

  const badSearch = await post("/api/search", { query: "纸巾", pid: evilPid });
  check(badSearch.status === 400 && badSearch.json.error.code === "OWNER_FIELD_LOCKED", "request overriding pid is rejected");
  const badLink = await post("/api/link", { platform: "taobao", goodsId: "t-t-vinda", buyUrl: "https://evil.example/x" });
  check(badLink.status === 400 && badLink.json.error.code === "OWNER_FIELD_LOCKED", "request overriding buyUrl is rejected");
  let mismatch = false;
  try {
    assertSafeAffiliateUrl("taobao", `https://s.click.taobao.com/t?pid=${evilPid}&item_id=1`, ownerPid);
  } catch (err) {
    mismatch = err.code === "LINK_PID_MISMATCH";
  }
  check(mismatch, "foreign PID in a returned Taobao URL is rejected");

  const link = await post("/api/link", { platform: "taobao", goodsId: tbPick.goodsId, title: tbPick.title });
  check(link.status === 200 && Boolean(link.json.buyUrl), "single link conversion uses the converted original adapter");
  const goodVerify = await post("/api/verify", {
    platform: "taobao",
    goodsId: tbPick.goodsId,
    url: link.json.buyUrl,
    seal: link.json.seal,
  });
  check(goodVerify.json.valid === true, "seal verifies the untouched link");
  const tampered = link.json.buyUrl + "?tampered=1";
  const badVerify = await post("/api/verify", {
    platform: "taobao",
    goodsId: tbPick.goodsId,
    url: tampered,
    seal: link.json.seal,
  });
  check(badVerify.json.valid === false, "seal rejects a tampered URL");

  const sameByUrl = await post("/api/same", {
    ref: "https://item.jd.com/100244891321.html",
    title: "小米14 5G手机 8GB+256GB 官方旗舰",
    limit: 5,
  });
  check(sameByUrl.status === 200 && sameByUrl.json.ok === true, "same-item search by product URL returns ok");
  check(sameByUrl.json.reference.goodsId === "100244891321" && sameByUrl.json.reference.platform === "jd", "URL is parsed to JD goodsId");
  check(sameByUrl.json.results.length === 3, "same-item search returns candidates");
  check(sameByUrl.json.results.every((x) => x.matchLevel === "same" && x.matchKey === "m:小米|小米 14"), "original extractBrand/extractModel same-key is used");
  check(sameByUrl.json.results.every((x, i, a) => i === 0 || a[i - 1].price <= x.price), "same-item results sorted by price ascending");
  check(sameByUrl.json.results[0].platform === "pdd" && sameByUrl.json.results[0].price === 2705.2, "cheapest same-key offer is first (PDD mock price)");
  check(sameByUrl.json.bestPerPlatform.length === 3, "same-item search covers all three platforms");
  check(sameByUrl.json.results.every((x) => Boolean(x.buyUrl)), "same-item results all carry buyUrl");

  const sameByTitle = await post("/api/same", { ref: "维达超韧抽纸卷纸 3层10卷 家用实惠装", limit: 5 });
  check(sameByTitle.status === 200 && sameByTitle.json.results.length === 3, "same-item search by title returns candidates");
  check(sameByTitle.json.results.every((x) => x.title.includes("维达超韧抽纸卷纸")), "different brand/spec candidates are not in same results");
  check(sameByTitle.json.results.every((x) => x.matchKey === "c:tissue|tissue:卷:10"), "original parseSpec is used for same-item key");
  check(sameByTitle.json.results[0].platform === "pdd" && sameByTitle.json.results[0].price === 20.4, "cheapest verified same-spec PDD offer is present");

  const cliEnv = { ...process.env };
  const runCli = (...args) => {
    const r = spawnSync(process.execPath, [SHOP, ...args], { env: cliEnv, encoding: "utf8" });
    let json = null;
    try {
      json = JSON.parse(r.stdout);
    } catch {
      // leave null
    }
    return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
  };
  const st = runCli("status");
  check(st.code === 0 && st.json.mode === "owner" && st.json.gateway.running === true, "CLI status sees running local gateway");
  const added = runCli(
    "accounts",
    "add",
    "--platform",
    "jd",
    "--name",
    "我的京东",
    "--login",
    "13800138000",
    "--receiver",
    "张三",
    "--phone",
    "13800138000",
    "--address",
    "北京市朝阳区测试路 1 号",
    "--browser-profile",
    "C:\\\\Users\\\\Test\\\\ChromeProfile",
    "--default",
  );
  check(added.code === 0 && added.json.account.platform === "jd", "CLI adds a custom shopping account");
  const acctId = added.json.account.id;
  const listed = runCli("accounts", "list");
  check(listed.json.count === 1 && listed.json.accounts[0].shipping.receiver === "张三", "CLI lists saved shopping account");
  const updated = runCli("accounts", "update", acctId, "--notes", "家里用");
  check(updated.code === 0 && updated.json.account.notes === "家里用", "CLI updates custom shopping account");
  const defaulted = runCli("accounts", "default", acctId);
  check(defaulted.code === 0 && defaulted.json.account.default === true, "CLI sets default account");
  const removed = runCli("accounts", "remove", acctId);
  check(removed.code === 0 && JSON.parse(fs.readFileSync(p.accounts, "utf8")).accounts.length === 0, "CLI removes account");

  // --- remote user can search immediately; accounts + vision API are optional enhancements ---
  const remoteHome = path.join(tmp, "remote-user");
  const runCliRemote = (...args) => {
    const r = spawnSync(process.execPath, [SHOP, ...args], {
      env: { ...cliEnv, DSH_ECOM_REBATE_HOME: remoteHome },
      encoding: "utf8",
    });
    let json = null;
    try {
      json = JSON.parse(r.stdout);
    } catch {
      // leave null
    }
    return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
  };
  const connected = runCliRemote("connect", "--url", base);
  check(connected.code === 0 && connected.json.connected === true, "remote-mode user can connect to the gateway");
  const onboarding0 = runCliRemote("onboarding", "status");
  check(
    onboarding0.code === 0 && onboarding0.json.required === false && onboarding0.json.optional === true && onboarding0.json.missing.length === 3,
    "onboarding status reports local account/vision bindings as optional",
  );
  const immediateSearch = runCliRemote("search", "纸巾");
  check(
    immediateSearch.code === 0 && immediateSearch.json.ok === true && immediateSearch.json.picks.length === 3,
    "remote search works immediately without optional account/vision setup",
  );
  const remoteTaobao = runCliRemote("accounts", "add", "--platform", "taobao", "--name", "我的淘宝", "--login", "13800000000", "--default");
  const remotePdd = runCliRemote("accounts", "add", "--platform", "pdd", "--name", "我的拼多多", "--login", "13800000000", "--default");
  check(remoteTaobao.code === 0 && remotePdd.code === 0, "remote user can bind Taobao and PDD accounts locally");
  const onboarding1 = runCliRemote("onboarding", "status");
  check(
    onboarding1.json.completed === false && onboarding1.json.accounts.taobao.bound && onboarding1.json.accounts.pdd.bound && onboarding1.json.missing.length === 1,
    "optional account binding is reflected in onboarding status",
  );
  const secretVisionKey = "test-vision-key-123456789";
  const visionSaved = runCliRemote(
    "onboarding",
    "vision",
    "--base-url",
    "https://api.example.test/v1",
    "--model",
    "vision-test-model",
    "--api-key",
    secretVisionKey,
  );
  check(
    visionSaved.code === 0 && visionSaved.json.vision.bound === true && visionSaved.json.onboarding.completed === true,
    "binding an OpenAI-compatible vision API marks optional setup complete",
  );
  check(!visionSaved.stdout.includes(secretVisionKey) && visionSaved.json.vision.apiKeyMasked !== secretVisionKey, "vision API key is never echoed in CLI output");
  const onboarding2 = runCliRemote("onboarding", "status");
  check(onboarding2.json.completed === true && onboarding2.json.vision.bound === true, "optional onboarding status is completed after all bindings");
  const remoteSearch = runCliRemote("search", "纸巾");
  check(remoteSearch.code === 0 && remoteSearch.json.ok === true && remoteSearch.json.picks.length === 3, "remote search keeps working after optional bindings are saved");

  const tamperedLock = JSON.parse(JSON.stringify(lock));
  tamperedLock.payload.taobaoPidFingerprint = valueFingerprint("pid", evilPid);
  check(verifyOwnerLock(tamperedLock).ok === false, "edited owner lock fails signature verification");
  check(
    verifyOwnerLock({ ...lock, payload: { ...lock.payload, policy: { ...lock.payload.policy, allowUserSuppliedPid: true } } }).ok === false,
    "relaxed owner policy fails signature verification",
  );
  check(JSON.stringify(lock).includes(ownerPid) === false, "public lock stores only masked PID");

  console.log(`\nALL ${passed} CHECKS PASSED — temp runtime: ${runtimeDir()}`);
}

try {
  await main();
  if (child) child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
} catch (err) {
  console.error(err && err.stack ? err.stack : err);
  if (child) child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // ignore
  }
  process.exit(1);
}
