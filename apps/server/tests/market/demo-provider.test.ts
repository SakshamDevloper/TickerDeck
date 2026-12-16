import { afterEach, describe, expect, it } from "vitest";
import { DEMO_INSTRUMENTS } from "../../src/market/catalog.js";
import { DemoProvider } from "../../src/market/demo-provider.js";
import type { ProviderTick } from "../../src/domain/types.js";

const provider = new DemoProvider();

afterEach(async () => {
  await provider.disconnect();
});

describe("DemoProvider", () => {
  it("starts disconnected and connects to the simulated session", async () => {
    expect(provider.connectionState).toBe("disconnected");
    await provider.connect();
    expect(provider.connectionState).toBe("connected");
  });

  it("reports a demo market status", async () => {
    const status = await provider.getMarketStatus();
    expect(status.source).toBe("demo");
    expect(status.phase).toBe("simulated");
    expect(status.isOpen).toBe(true);
    expect(status.exchange).toBe("NSE");
  });

  it("searches instruments by symbol", async () => {
    const results = await provider.searchInstruments("REL", 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]?.symbol).toBe("RELIANCE");
    expect(results[0]?.exchange).toBe("NSE");
  });

  it("resolves instruments by symbol", async () => {
    const resolved = await provider.resolveInstrument("reliance");
    expect(resolved).not.toBeNull();
    expect(resolved?.symbol).toBe("RELIANCE");
    expect(resolved?.providerInstrumentId).toBe("DEMO:NSE:RELIANCE");
  });

  it("returns null for unknown symbols", async () => {
    expect(await provider.resolveInstrument("ZZZZZ")).toBeNull();
  });

  it("returns quotes with positive prices for known instruments", async () => {
    const refs = DEMO_INSTRUMENTS.slice(0, 3);
    const quotes = await provider.getQuotes(refs);
    expect(quotes).toHaveLength(3);
    for (const quote of quotes) {
      expect(quote.mode).toBe("demo");
      expect(typeof quote.price).toBe("number");
      expect(quote.price).toBeGreaterThan(0);
      expect(Number.isFinite(quote.price)).toBe(true);
    }
  });

  it("returns time-ordered candles with valid OHLC bounds", async () => {
    const instrument = DEMO_INSTRUMENTS.find((item) => item.symbol === "RELIANCE");
    expect(instrument).toBeDefined();
    const candles = await provider.getHistoricalCandles(instrument!, "1d", Date.now() - 86_400_000, Date.now());
    expect(candles.length).toBeGreaterThan(0);
    for (const candle of candles) {
      expect(candle.high).toBeGreaterThanOrEqual(candle.low);
      expect(candle.close).toBeLessThanOrEqual(candle.high);
      expect(candle.close).toBeGreaterThanOrEqual(candle.low);
    }
    for (let index = 1; index < candles.length; index += 1) {
      expect(candles[index - 1]?.time).toBeLessThan(candles[index]?.time ?? 0);
    }
  });

  it("emits ticks for subscribed instruments", async () => {
    const instrument = DEMO_INSTRUMENTS.find((item) => item.symbol === "TCS");
    expect(instrument).toBeDefined();
    const ticks: ProviderTick[] = [];
    const unsubscribe = provider.onTick((tick) => ticks.push(tick));
    await provider.subscribe([instrument!]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks[0]?.instrument.symbol).toBe("TCS");
    expect(ticks[0]?.quote.mode).toBe("demo");
    await provider.unsubscribe([instrument!]);
    unsubscribe();
  });
});
