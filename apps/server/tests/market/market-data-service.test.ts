import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryCache } from "../../src/cache/cache.js";
import { LocalEventBus } from "../../src/realtime/bus.js";
import { DemoProvider } from "../../src/market/demo-provider.js";
import { MarketDataService } from "../../src/market/market-data-service.js";
import type { AppConfig } from "../../src/config.js";
import type { InstrumentRef } from "../../src/domain/types.js";

const config = {
  nodeEnv: "development",
  isProduction: false,
  port: 4000,
  frontendOrigins: [],
  logLevel: "info",
  jwtSecret: "test-secret-test-secret-test-secret-32chars",
  provider: "demo",
  allowDemoInProduction: false,
  dhan: { clientId: undefined, accessToken: undefined },
  upstox: { accessToken: undefined },
  marketHolidays: [],
  marketTimezone: "Asia/Kolkata",
  tickBroadcastMs: 1000,
  staleQuoteMs: 45000,
  maxDashboardStocks: 120,
  seedDashboardSymbols: [],
  dataDir: "./data",
  sentryDsn: undefined,
  sentryEnvironment: undefined
} as unknown as AppConfig;

describe("MarketDataService", () => {
  let provider: DemoProvider;
  let cache: MemoryCache;
  let bus: LocalEventBus;
  let service: MarketDataService;
  let instrument: InstrumentRef;

  beforeAll(async () => {
    provider = new DemoProvider();
    cache = new MemoryCache();
    bus = new LocalEventBus();
    service = new MarketDataService({ provider, cache, bus, config });
    await service.initialize();
    instrument = {
      symbol: "RELIANCE",
      companyName: "Reliance Industries Ltd",
      exchange: "NSE",
      provider: "demo",
      providerInstrumentId: "DEMO:NSE:RELIANCE",
      instrumentType: "EQUITY"
    };
  });

  afterAll(async () => {
    await service.shutdown();
  });

  it("initializes with the demo provider and reports connected", async () => {
    expect(provider.connectionState).toBe("connected");
    const status = await service.getMarketStatus();
    expect(status.source).toBe("demo");
    expect(status.phase).toBe("simulated");
  });

  it("returns quotes for instruments", async () => {
    const quote = await service.getQuote(instrument);
    expect(quote).not.toBeNull();
    expect(quote?.price).toBeGreaterThan(0);
    expect(quote?.mode).toBe("demo");
  });

  it("returns historical candles for a timeframe", async () => {
    const result = await service.getHistory(instrument, "1Y", "1d", false);
    expect(result.candles.length).toBeGreaterThan(0);
    expect(result.meta.interval).toBe("1d");
    expect(result.meta.aggregated).toBe(false);
  });

  it("rejects intervals that are not supported by the timeframe", async () => {
    await expect(service.getHistory(instrument, "1W", "1d", false)).rejects.toThrow();
  });

  it("reports metrics for the running service", async () => {
    const metrics = service.getMetrics();
    expect(metrics.provider).toBe("demo");
    expect(metrics.providerMode).toBe("demo");
    expect(typeof metrics.uptimeSeconds).toBe("number");
    expect(typeof metrics.ticksReceived).toBe("number");
  });

  it("subscribes with duplicate prevention and refcounting", async () => {
    const first = await service.subscribe("socket-1", [instrument]);
    expect(first.added.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(first.alreadySubscribed).toHaveLength(0);

    const duplicate = await service.subscribe("socket-1", [instrument]);
    expect(duplicate.added).toHaveLength(0);
    expect(duplicate.alreadySubscribed.map((item) => item.symbol)).toEqual(["RELIANCE"]);

    const secondSocket = await service.subscribe("socket-2", [instrument]);
    expect(secondSocket.added.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(service.subscriptions.getRefCount(instrument.providerInstrumentId)).toBe(2);

    const removedByFirst = await service.unsubscribe("socket-1", [instrument.providerInstrumentId]);
    expect(removedByFirst.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(service.subscriptions.getRefCount(instrument.providerInstrumentId)).toBe(1);

    const removedBySecond = await service.unsubscribe("socket-2", [instrument.providerInstrumentId]);
    expect(removedBySecond.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(service.subscriptions.getRefCount(instrument.providerInstrumentId)).toBe(0);
  });
});
