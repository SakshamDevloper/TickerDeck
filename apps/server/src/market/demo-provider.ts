import type {
  Candle,
  ChartInterval,
  Exchange,
  InstrumentRef,
  MarketStatusInfo,
  ProviderCapabilities,
  Quote
} from "../domain/types.js";
import { INTERVAL_SECONDS } from "../domain/types.js";
import { demoMarketStatus } from "./calendar.js";
import {
  DEMO_CATALOG,
  type DemoCatalogEntry,
  demoBasePrice,
  demoInstrumentKey,
  DEMO_INSTRUMENTS,
  toInstrumentRef
} from "./catalog.js";
import { BaseProvider } from "./provider-base.js";
import {
  istMidnightMs,
  istSessionStartMs,
  istWeekStartMs,
  IST_OFFSET_MS
} from "../time/ist.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_GENERATED_CANDLES = 6000;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unitHash(value: string): number {
  return hashString(value) / 0xffffffff;
}

function entryFor(instrument: InstrumentRef): DemoCatalogEntry {
  return (
    DEMO_CATALOG.find(
      (entry) => entry.symbol === instrument.symbol && entry.exchange === instrument.exchange
    ) ?? {
      symbol: instrument.symbol,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      basePrice: demoBasePrice(instrument.symbol, instrument.exchange)
    }
  );
}

export function demoPriceAt(entry: DemoCatalogEntry, ms: number): number {
  const days = ms / DAY_MS;
  const seed = hashString(`${entry.symbol}:${entry.exchange}`);
  const phase1 = ((seed % 997) / 997) * Math.PI * 2;
  const phase2 = (((seed >>> 8) % 991) / 991) * Math.PI * 2;
  const phase3 = (((seed >>> 16) % 983) / 983) * Math.PI * 2;
  const macro = Math.sin(days / 180 + phase1) * 0.1;
  const swing = Math.sin(days / 21 + phase2) * 0.045;
  const intraday = Math.sin(days * 2.7 + phase3) * 0.012;
  const micro = (unitHash(`${entry.symbol}:${Math.floor(ms / 60000)}`) - 0.5) * 0.0016;
  return entry.basePrice * (1 + macro + swing + intraday + micro);
}

function bucketStartMs(ms: number, interval: ChartInterval): number {
  if (interval === "1d") return istMidnightMs(ms);
  if (interval === "1w") return istWeekStartMs(ms);
  const step = INTERVAL_SECONDS[interval] * 1000;
  return Math.floor((ms + IST_OFFSET_MS) / step) * step - IST_OFFSET_MS;
}

function nextBucketStart(startMs: number, interval: ChartInterval): number {
  if (interval === "1d") return istMidnightMs(startMs + DAY_MS + 60 * 60 * 1000);
  if (interval === "1w") return istWeekStartMs(startMs + 8 * DAY_MS);
  return startMs + INTERVAL_SECONDS[interval] * 1000;
}

export class DemoProvider extends BaseProvider {
  readonly id = "demo" as const;
  readonly mode = "demo" as const;
  readonly capabilities: ProviderCapabilities = {
    directIntervals: ["1m", "5m", "15m", "30m", "1h", "1d", "1w"],
    supportsLiveStream: true,
    notes: [
      "Simulated feed for development and evaluation.",
      "Generated prices are never presented as exchange data."
    ]
  };

  private timer?: NodeJS.Timeout;
  private readonly subscriptions = new Map<string, InstrumentRef>();

  async connect(): Promise<void> {
    if (this.state === "connected") return;
    this.setConnection("connecting");
    this.setConnection("connected");
    this.emitMarketStatus(await this.getMarketStatus());
    this.timer = setInterval(() => this.emitTicks(), 1000);
    this.timer.unref?.();
  }

  async disconnect(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.subscriptions.clear();
    this.setConnection("disconnected");
  }

  async searchInstruments(query: string, limit: number): Promise<InstrumentRef[]> {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    const scored = DEMO_CATALOG.map((entry) => {
      const symbol = entry.symbol.toUpperCase();
      const name = entry.companyName.toUpperCase();
      let score = 0;
      if (symbol === q) score = 100;
      else if (symbol.startsWith(q)) score = 80;
      else if (name.startsWith(q)) score = 70;
      else if (symbol.includes(q)) score = 60;
      else if (name.includes(q)) score = 40;
      if (entry.exchange === "NSE") score += 2;
      return { entry, score };
    })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.entry.symbol.localeCompare(b.entry.symbol));
    return scored.slice(0, Math.min(limit, 50)).map((item) => toInstrumentRef(item.entry));
  }

  async resolveInstrument(symbol: string, exchange?: Exchange): Promise<InstrumentRef | null> {
    const upper = symbol.trim().toUpperCase();
    const entry =
      DEMO_CATALOG.find(
        (item) => item.symbol === upper && (exchange ? item.exchange === exchange : item.exchange === "NSE")
      ) ?? DEMO_CATALOG.find((item) => item.symbol === upper);
    return entry ? toInstrumentRef(entry) : null;
  }

  async getQuotes(instruments: InstrumentRef[]): Promise<Quote[]> {
    return instruments.map((instrument) => this.quoteFor(instrument));
  }

  async getHistoricalCandles(
    instrument: InstrumentRef,
    interval: ChartInterval,
    fromMs: number,
    toMs: number
  ): Promise<Candle[]> {
    const entry = entryFor(instrument);
    const now = Math.min(Date.now(), toMs);
    let cursor = bucketStartMs(Math.max(fromMs, 0), interval);
    const candles: Candle[] = [];
    while (cursor <= now && candles.length < MAX_GENERATED_CANDLES) {
      const end = Math.min(nextBucketStart(cursor, interval), now + 1);
      const samples = interval === "1d" || interval === "1w" ? 9 : 5;
      const prices: number[] = [];
      for (let i = 0; i < samples; i += 1) {
        const fraction = i / (samples - 1);
        prices.push(demoPriceAt(entry, cursor + Math.max(0, end - cursor - 1) * fraction));
      }
      const open = prices[0] ?? demoPriceAt(entry, cursor);
      const close = prices[prices.length - 1] ?? open;
      const high = Math.max(...prices, open, close);
      const low = Math.min(...prices, open, close);
      const stepSeconds = Math.max(60, Math.round((end - cursor) / 1000));
      const volumeBase = 1500 + Math.floor(unitHash(`${entry.symbol}:${cursor}`) * 45000);
      candles.push({
        time: Math.floor(cursor / 1000),
        open: round2(open),
        high: round2(high),
        low: round2(low),
        close: round2(close),
        volume: Math.round((volumeBase * stepSeconds) / 60)
      });
      cursor = nextBucketStart(cursor, interval);
    }
    return candles;
  }

  async subscribe(instruments: InstrumentRef[]): Promise<void> {
    const added: InstrumentRef[] = [];
    for (const instrument of instruments) {
      const key = demoInstrumentKey(entryFor(instrument));
      if (this.subscriptions.has(key)) continue;
      this.subscriptions.set(key, instrument);
      added.push(instrument);
    }
    if (added.length > 0) {
      setTimeout(() => {
        for (const instrument of added) {
          this.emitQuote(instrument);
        }
      }, 50).unref?.();
    }
  }

  async unsubscribe(instruments: InstrumentRef[]): Promise<void> {
    for (const instrument of instruments) {
      this.subscriptions.delete(instrument.providerInstrumentId);
    }
  }

  async getMarketStatus(): Promise<MarketStatusInfo> {
    return demoMarketStatus(Date.now());
  }

  getSubscribedInstruments(): InstrumentRef[] {
    return [...this.subscriptions.values()];
  }

  private emitTicks(): void {
    if (this.state !== "connected") return;
    for (const instrument of this.subscriptions.values()) {
      this.emitQuote(instrument);
    }
  }

  private emitQuote(instrument: InstrumentRef): void {
    this.emitTick({ instrument, quote: this.quoteFor(instrument) });
  }

  private quoteFor(instrument: InstrumentRef): Quote {
    const entry = entryFor(instrument);
    const now = Date.now();
    const price = demoPriceAt(entry, now);
    const sessionStart = istSessionStartMs(now);
    const dayStart = istMidnightMs(now);
    const open = demoPriceAt(entry, sessionStart);
    const previousClose = demoPriceAt(entry, dayStart);
    const samples = [open, price, demoPriceAt(entry, now - 3 * 60 * 60 * 1000)];
    const high = Math.max(...samples);
    const low = Math.min(...samples);
    const change = price - previousClose;
    return {
      instrumentKey: instrument.providerInstrumentId,
      symbol: instrument.symbol,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      provider: this.id,
      mode: this.mode,
      price: round2(price),
      open: round2(open),
      high: round2(high),
      low: round2(low),
      previousClose: round2(previousClose),
      change: round2(change),
      changePercent: round2((change / previousClose) * 100),
      volume: Math.round(100000 + unitHash(`${entry.symbol}:${Math.floor(now / 60000)}`) * 500000),
      timestamp: now,
      receivedAt: now
    };
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export const demoInstruments = DEMO_INSTRUMENTS;
