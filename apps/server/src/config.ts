import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

function loadDotEnv(): void {
  let dir = process.cwd();
  const candidates: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    candidates.push(resolve(dir, ".env"));
    candidates.push(resolve(dir, ".env.local"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const file of candidates.reverse()) {
    if (existsSync(file)) dotenv.config({ path: file, override: false });
  }
}

loadDotEnv();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000"),
  LOG_LEVEL: z.string().default("info"),
  JWT_SECRET: z.string().default("dev-only-change-me-please-32-chars-minimum"),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  MARKET_DATA_PROVIDER: z.enum(["demo", "dhan", "upstox", "yahoo"]).default("demo"),
  ALLOW_DEMO_IN_PRODUCTION: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  DHAN_CLIENT_ID: z.string().optional(),
  DHAN_ACCESS_TOKEN: z.string().optional(),
  UPSTOX_ACCESS_TOKEN: z.string().optional(),
  MARKET_HOLIDAYS: z.string().default(""),
  MARKET_TIMEZONE: z.string().default("Asia/Kolkata"),
  TICK_BROADCAST_MS: z.coerce.number().int().min(100).max(10000).default(1000),
  STALE_QUOTE_MS: z.coerce.number().int().min(5000).default(45000),
  MAX_DASHBOARD_STOCKS: z.coerce.number().int().min(1).max(500).default(120),
  SEED_DASHBOARD_SYMBOLS: z.string().default("RELIANCE,TCS,INFY"),
  DATA_DIR: z.string().default("./data"),
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional()
});

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  port: number;
  frontendOrigins: string[];
  logLevel: string;
  jwtSecret: string;
  databaseUrl?: string;
  redisUrl?: string;
  provider: "demo" | "dhan" | "upstox" | "yahoo";
  allowDemoInProduction: boolean;
  dhan: { clientId?: string; accessToken?: string };
  upstox: { accessToken?: string };
  marketHolidays: string[];
  marketTimezone: string;
  tickBroadcastMs: number;
  staleQuoteMs: number;
  maxDashboardStocks: number;
  seedDashboardSymbols: string[];
  dataDir: string;
  sentryDsn?: string;
  sentryEnvironment: string;
};

function parseEnv(): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${message}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === "production";

  if (isProduction && env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters in production");
  }
  if (isProduction && env.MARKET_DATA_PROVIDER === "demo" && !env.ALLOW_DEMO_IN_PRODUCTION) {
    throw new Error(
      "Refusing to run demo market data in production. Set MARKET_DATA_PROVIDER to a live provider or ALLOW_DEMO_IN_PRODUCTION=true for an explicitly labelled demo deployment."
    );
  }
  if (env.MARKET_DATA_PROVIDER === "dhan" && (!env.DHAN_CLIENT_ID || !env.DHAN_ACCESS_TOKEN)) {
    throw new Error("DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN are required when MARKET_DATA_PROVIDER=dhan");
  }
  if (env.MARKET_DATA_PROVIDER === "upstox" && !env.UPSTOX_ACCESS_TOKEN) {
    throw new Error("UPSTOX_ACCESS_TOKEN is required when MARKET_DATA_PROVIDER=upstox");
  }

  const dataDir = isAbsolute(env.DATA_DIR) ? env.DATA_DIR : resolve(process.cwd(), env.DATA_DIR);

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    frontendOrigins: env.FRONTEND_ORIGIN.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    logLevel: env.LOG_LEVEL,
    jwtSecret: env.JWT_SECRET,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    provider: env.MARKET_DATA_PROVIDER,
    allowDemoInProduction: env.ALLOW_DEMO_IN_PRODUCTION,
    dhan: { clientId: env.DHAN_CLIENT_ID, accessToken: env.DHAN_ACCESS_TOKEN },
    upstox: { accessToken: env.UPSTOX_ACCESS_TOKEN },
    marketHolidays: env.MARKET_HOLIDAYS.split(",")
      .map((day) => day.trim())
      .filter(Boolean),
    marketTimezone: env.MARKET_TIMEZONE,
    tickBroadcastMs: env.TICK_BROADCAST_MS,
    staleQuoteMs: env.STALE_QUOTE_MS,
    maxDashboardStocks: env.MAX_DASHBOARD_STOCKS,
    seedDashboardSymbols: env.SEED_DASHBOARD_SYMBOLS.split(",")
      .map((symbol) => symbol.trim().toUpperCase())
      .filter(Boolean),
    dataDir,
    sentryDsn: env.SENTRY_DSN || undefined,
    sentryEnvironment: env.SENTRY_ENVIRONMENT || env.NODE_ENV
  };
}

let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= parseEnv();
  return cached;
}

export function resetConfigForTests(): void {
  cached = undefined;
}
