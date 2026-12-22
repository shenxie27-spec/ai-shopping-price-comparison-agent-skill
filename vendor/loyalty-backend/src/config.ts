import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, "..");

export interface DataokeConfig {
  baseUrl: string;
  appKey: string;
  appSecret: string;
  taobaoPid: string;
  paths: Record<string, string>;
}

export interface HaodankuConfig {
  baseUrl: string;
  apiKey: string;
  taobaoPid: string;
  taobaoNick: string;
}

export interface SolanaConfig {
  enabled: boolean;
  cluster: string;
  rpc: string;
  authorityKey: string;
  programId: string;
  idlPath: string;
}

export interface LlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AppConfig {
  port: number;
  dbPath: string;
  sessionSecret: string;
  usdcRecipient: string;
  solana: SolanaConfig;
  pointsPerRmb: number;
  pointsDecimals: number;
  inviteL1Bps: number;
  inviteL2Bps: number;
  platformFeeBps: number;
  queryFeeUsdc: number;
  platforms: string[];
  cpsProvider: "dataoke" | "haodanku";
  dataoke: DataokeConfig;
  haodanku: HaodankuConfig;
  llm: LlmConfig;
}

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function csv(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const platforms = csv(env.PLATFORMS, ["taobao", "jd", "pdd"]);
  const cpsProvider = (env.CPS_PROVIDER ?? "dataoke").toLowerCase() === "haodanku" ? "haodanku" : "dataoke";
  return {
    port: num(env.PORT, 8787),
    dbPath: env.DB_PATH ?? path.join(BACKEND_ROOT, "data", "app.db"),
    sessionSecret: env.SESSION_SECRET ?? "dev-secret-change-me",
    usdcRecipient: env.USDC_RECIPIENT ?? "B5FhC46zHEcurfhy7mn88jyq7GvTS73qpZ2R9aUVcKJe",
    solana: {
      enabled: (env.SOLANA_ENABLED ?? "false").toLowerCase() === "true",
      cluster: env.SOLANA_CLUSTER ?? "devnet",
      rpc: env.SOLANA_RPC ?? "https://api.devnet.solana.com",
      authorityKey: env.SOLANA_AUTHORITY_KEY ?? "",
      programId:
        env.SOLANA_PROGRAM_ID ?? "DLo6hJtoA72MYF18ifDifrqpCFJHVyvrti15xsUj2yVN",
      idlPath:
        env.LOYALTY_IDL_PATH ??
        path.join(
          BACKEND_ROOT,
          "..",
          "contracts",
          "loyalty-dapp",
          "target",
          "idl",
          "loyalty_dapp.json",
        ),
    },
    pointsPerRmb: num(env.POINTS_PER_RMB, 1),
    pointsDecimals: num(env.POINTS_DECIMALS, 2),
    inviteL1Bps: num(env.INVITE_L1_BPS, 1000),
    inviteL2Bps: num(env.INVITE_L2_BPS, 200),
    platformFeeBps: num(env.PLATFORM_FEE_BPS, 5000),
    queryFeeUsdc: num(env.QUERY_FEE_USDC, 1_000_000),
    platforms,
    cpsProvider,
    dataoke: {
      baseUrl: env.DATAOKE_BASE_URL ?? "https://openapi.dataoke.com/api",
      appKey: env.DATAOKE_APP_KEY ?? "",
      appSecret: env.DATAOKE_APP_SECRET ?? "",
      taobaoPid: env.TAOBAO_PID ?? "",
      paths: {
        taobaoSearch: env.TAOBAO_SEARCH_PATH ?? "/goods/get-dtk-search-goods",
        taobaoParse: env.TAOBAO_PARSE_PATH ?? "/tb-service/parse-content",
        taobaoConvert: env.TAOBAO_CONVERT_PATH ?? "/tb-service/get-privilege-link",
        taobaoOrders: env.TAOBAO_ORDERS_PATH ?? "/tb-service/get-order-details",
        pddSearch: env.PDD_SEARCH_PATH ?? "/dels/pdd/goods/search",
        jdSearch: env.JD_SEARCH_PATH ?? "/dels/jd/goods/search",
      },
    },
    haodanku: {
      baseUrl: env.HAODANKU_BASE_URL ?? "https://v3.api.haodanku.com",
      apiKey: env.HAODANKU_API_KEY ?? "",
      taobaoPid: env.TAOBAO_PID ?? "",
      taobaoNick: env.TAOBAO_NICK ?? "",
    },
    llm: {
      provider: env.LLM_PROVIDER ?? "openai-compatible",
      baseUrl: env.LLM_BASE_URL ?? "",
      apiKey: env.LLM_API_KEY ?? "",
      model: env.LLM_MODEL ?? "",
    },
  };
}

