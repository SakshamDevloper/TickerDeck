import { randomUUID } from "node:crypto";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import WebSocket from "ws";
import type {
  Candle,
  ChartInterval,
  Exchange,
  InstrumentRef,
  MarketPhase,
  MarketStatusInfo,
  ProviderCapabilities,
  Quote
} from "../domain/types.js";
import { normalizeCandles } from "./aggregation.js";
import { buildCalendarMarketStatus, createCalendar, type MarketCalendar } from "./calendar.js";
import { scoreInstrument } from "./dhan-instruments.js";
import { BaseProvider } from "./provider-base.js";
import { decodeUpstoxFeed } from "./upstox-proto.js";
import { RequestQueue } from "../utils/rate-limiter.js";
import { readFileCache, safeCacheName, writeFileCache } from "../utils/file-cache.js";
import { fetchJson, fetchWithRetry } from "../utils/http.js";
import {
  addDaysToDateKey,
  istDateKey,
  istMidnightForDateKey
} from "../time/ist.js";
import { logger } from "../logger.js";

const gunzipAsync = promisify(gunzip);

const UPSTOX_INSTRUMENT_URL =
  "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz";
const UPSTOX_API_BASE = "https://api.upstox.com";
const UPSTOX_WS_URL = "wss://api.upstox.com/v3/feed/market-data-feed";
const INSTRUMENT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const INTERVAL_TO_UPSTOX: Record<ChartInterval, { unit: string; interval: string }> = {
  "1m": { unit: "minutes", interval: "1" },
  "5m": { unit: "minutes", interval: "5" },
  "15m": { unit: "minutes", interval: "15" },
  "30m": { unit: "minutes", interval: "30" },
  "1h": { unit: "hours", interval: "1" },
  "1d": { unit: "days", interval: "1" },
  "1w": { unit: "weeks", interval: "1" }
};

interface UpstoxRawInstrument {
  instrument_key?: string;
  trading_symbol?: string;
  name?: string;
  short_name?: string;
  exchange?: string;
  segment?: string;
  instrument_type?: string;
  isin?: string;
}

interface UpstoxQuoteItem {
  last_price?: number;
  ohlc?: { open?: number; high?: number; low?: number; close?: number };
  volume?: number;
  last_trade_time?: string;
  net_change?: number;
  instrument_token?: string;
}

interface UpstoxQuoteResponse {
  status?: string;
  data?: Record<string, UpstoxQuoteItem>;
}

interface UpstoxCandleResponse {
  status?: string;
  data?: { candles?: Array<[string, number, number, number, number, number, number?]> };
}

export interface UpstoxProviderOptions {
  accessToken: string;
  dataDir: string;
  holidays?: string[];
}

export class UpstoxProvider extends BaseProvider {
  readonly id = "upstox" as const;
  readonly mode = "live" as const;
  readonly capabilities: ProviderCapabilities = {
    directIntervals: ["1m", "5m", "15m", "30m", "1h", "1d", "1w"],
    supportsLiveStream: true,
    maxQuoteSubscriptions: 5000,
    notes: [
      "Upstox Market Data Feed V3 (protobuf over authenticated WebSocket).",
      "OAuth access tokens expire on the next trading day and must be rotated.",
      "Intraday minute history has provider range limits; requests are chunked automatically."
    ]
  };

  private readonly accessToken: string;
  private readonly dataDir: string;
  private readonly calendar: MarketCalendar;
  private readonly historyQueue = new RequestQueue(150);
  private readonly quoteQueue = new RequestQueue(150);

  private ws?: WebSocket;
  private shouldReconnect = true;
  private reconnectAttempt = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private instrumentPromise?: Promise<InstrumentRef[]>;
  private instruments: InstrumentRef[] = [];
  private readonly subscriptions = new Map<string, InstrumentRef>();
  private readonly lastQuotes = new Map<string, Quote>();
  private feedMarketStatus?: MarketStatusInfo;

  constructor(options: UpstoxProviderOptions) {
    super();
    this.accessToken = options.accessToken;
    this.dataDir = options.dataDir;
    this.calendar = createCalendar(options.holidays ?? []);
  }

  async connect(): Promise<void> {
    if (this.ws && (this.state === "connected" || this.state === "connecting")) return;
    this.shouldReconnect = true;
    await this.openSocket();
  }

  async disconnect(): Promise<void> {
    this.shouldReconnect = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = undefined;
    }
    this.setConnection("disconnected");
  }

  async searchInstruments(query: string, limit: number): Promise<InstrumentRef[]> {
    const instruments = await this.loadInstruments();
    const scored = instruments
      .map((instrument) => ({ instrument, score: scoreInstrument(instrument, query) }))
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.instrument.symbol.localeCompare(b.instrument.symbol) ||
          a.instrument.exchange.localeCompare(b.instrument.exchange)
      );
    return scored.slice(0, Math.min(limit, 50)).map((item) => item.instrument);
  }

  async resolveInstrument(symbol: string, exchange?: Exchange): Promise<InstrumentRef | null> {
    const upper = symbol.trim().toUpperCase();
    const instruments = await this.loadInstruments();
    return (
      instruments.find(
        (instrument) =>
          instrument.symbol === upper && (exchange ? instrument.exchange === exchange : true)
      ) ??
      instruments.find((instrument) => instrument.symbol === upper) ??
      null
    );
  }

  async getQuotes(instruments: InstrumentRef[]): Promise<Quote[]> {
    const results: Quote[] = [];
    for (let i = 0; i < instruments.length; i += 100) {
      const chunk = instruments.slice(i, i + 100);
      const keys = chunk.map((instrument) => instrument.providerInstrumentId).join(",");
      const response = await this.quoteQueue.enqueue(() =>
        fetchJson<UpstoxQuoteResponse>(
          `${UPSTOX_API_BASE}/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys)}`,
          { headers: this.authHeaders() }
        )
      );
      const now = Date.now();
      const data = response.data ?? {};
      for (const instrument of chunk) {
        const item = this.findQuoteItem(data, instrument);
        if (!item) continue;
        const price = Number(item.last_price);
        if (!Number.isFinite(price) || price <= 0) continue;
        const previousClose = item.ohlc?.close;
        const timestamp = item.last_trade_time ? Date.parse(item.last_trade_time) : now;
        const quote = this.buildQuote(instrument, {
          price,
          open: item.ohlc?.open,
          high: item.ohlc?.high,
          low: item.ohlc?.low,
          previousClose,
          volume: item.volume,
          timestamp: Number.isFinite(timestamp) ? timestamp : now,
          receivedAt: now
        });
        this.lastQuotes.set(instrument.providerInstrumentId, quote);
        results.push(quote);
      }
    }
    return results;
  }

  async getHistoricalCandles(
    instrument: InstrumentRef,
    interval: ChartInterval,
    fromMs: number,
    toMs: number
  ): Promise<Candle[]> {
    const mapping = INTERVAL_TO_UPSTOX[interval];
    const candles: Candle[] = [];
    const now = Date.now();
    const todayKey = istDateKey(now);
    const fromKey = istDateKey(fromMs);
    const toKey = istDateKey(toMs);
    const isIntraday = ["1m", "5m", "15m", "30m", "1h"].includes(interval);

    if (isIntraday) {
      const yesterdayKey = addDaysToDateKey(todayKey, -1);
      const historicalToKey = toKey >= todayKey ? yesterdayKey : toKey;
      if (fromKey <= historicalToKey) {
        candles.push(
          ...(await this.fetchHistoricalRange(
            instrument,
            mapping,
            fromKey,
            historicalToKey,
            interval
          ))
        );
      }
      if (toKey >= todayKey && fromKey <= todayKey) {
        candles.push(...(await this.fetchIntraday(instrument, mapping)));
      }
    } else {
      candles.push(...(await this.fetchHistoricalRange(instrument, mapping, fromKey, toKey, interval)));
    }
    return normalizeCandles(candles);
  }

  async subscribe(instruments: InstrumentRef[]): Promise<void> {
    const added: InstrumentRef[] = [];
    for (const instrument of instruments) {
      if (this.subscriptions.has(instrument.providerInstrumentId)) continue;
      this.subscriptions.set(instrument.providerInstrumentId, instrument);
      added.push(instrument);
    }
    if (added.length > 0) this.sendSubscription(added, "sub");
  }

  async unsubscribe(instruments: InstrumentRef[]): Promise<void> {
    const removed: InstrumentRef[] = [];
    for (const instrument of instruments) {
      if (!this.subscriptions.delete(instrument.providerInstrumentId)) continue;
      removed.push(instrument);
    }
    if (removed.length > 0) this.sendSubscription(removed, "unsub");
  }

  async getMarketStatus(): Promise<MarketStatusInfo> {
    if (this.feedMarketStatus && Date.now() - this.feedMarketStatus.asOf < 120000) {
      return this.feedMarketStatus;
    }
    return buildCalendarMarketStatus(Date.now(), this.calendar);
  }

  getSubscribedInstruments(): InstrumentRef[] {
    return [...this.subscriptions.values()];
  }

  private authHeaders(): Record<string, string> {
    return {
      Accept: "application/json",
      Authorization: `Bearer ${this.accessToken}`
    };
  }

  private async loadInstruments(): Promise<InstrumentRef[]> {
    if (this.instruments.length > 0) return this.instruments;
    this.instrumentPromise ??= (async () => {
      const cacheName = safeCacheName("upstox-instruments-v3.json");
      const cached = await readFileCache<InstrumentRef[]>(
        this.dataDir,
        cacheName,
        INSTRUMENT_CACHE_TTL_MS
      );
      if (cached && !cached.stale) {
        this.instruments = cached.data;
        return this.instruments;
      }
      try {
        const response = await fetchWithRetry(UPSTOX_INSTRUMENT_URL, { timeoutMs: 60000 });
        const buffer = Buffer.from(await response.arrayBuffer());
        const json = buffer[0] === 0x1f && buffer[1] === 0x8b
          ? (await gunzipAsync(buffer)).toString("utf8")
          : buffer.toString("utf8");
        const raw = JSON.parse(json) as UpstoxRawInstrument[];
        const parsed = this.parseInstruments(raw);
        if (parsed.length === 0) throw new Error("Upstox instrument master returned no equities");
        this.instruments = parsed;
        await writeFileCache(this.dataDir, cacheName, parsed);
        return this.instruments;
      } catch (error) {
        if (cached) {
          logger.warn({ err: error }, "Using stale Upstox instrument master cache");
          this.instruments = cached.data;
          return this.instruments;
        }
        throw error;
      }
    })();
    try {
      return await this.instrumentPromise;
    } catch (error) {
      this.instrumentPromise = undefined;
      throw error;
    }
  }

  private parseInstruments(raw: UpstoxRawInstrument[]): InstrumentRef[] {
    const byKey = new Map<string, InstrumentRef>();
    for (const item of raw) {
      if (!item.instrument_key || !item.trading_symbol) continue;
      const segment = item.segment ?? "";
      if (segment !== "NSE_EQ" && segment !== "BSE_EQ") continue;
      const type = (item.instrument_type ?? "").toUpperCase();
      if (type && !["EQ", "EQUITY"].includes(type)) continue;
      const exchange = segment.startsWith("BSE") ? "BSE" : "NSE";
      const key = `${exchange}:${item.trading_symbol}`;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        symbol: item.trading_symbol,
        companyName: item.name ?? item.short_name ?? item.trading_symbol,
        exchange,
        provider: "upstox",
        providerInstrumentId: item.instrument_key,
        instrumentType: "EQUITY",
        ...(item.isin ? { isin: item.isin } : {})
      });
    }
    return [...byKey.values()];
  }

  private findQuoteItem(
    data: Record<string, UpstoxQuoteItem>,
    instrument: InstrumentRef
  ): UpstoxQuoteItem | undefined {
    for (const [key, item] of Object.entries(data)) {
      if (item.instrument_token === instrument.providerInstrumentId) return item;
      if (key === instrument.providerInstrumentId) return item;
      const [exchange, symbol] = key.split(":");
      if (exchange && symbol) {
        const normalizedExchange = exchange.replace("_EQ", "");
        if (
          normalizedExchange === instrument.exchange &&
          symbol === instrument.symbol
        ) {
          return item;
        }
      }
    }
    return undefined;
  }

  private async fetchHistoricalRange(
    instrument: InstrumentRef,
    mapping: { unit: string; interval: string },
    fromKey: string,
    toKey: string,
    interval: ChartInterval
  ): Promise<Candle[]> {
    const chunkDays =
      mapping.unit === "minutes" && Number(mapping.interval) <= 15
        ? 25
        : mapping.unit === "minutes" || mapping.unit === "hours"
          ? 80
          : mapping.unit === "days"
            ? 3000
            : 100000;
    const candles: Candle[] = [];
    let cursorKey = fromKey;
    let guard = 0;
    while (cursorKey <= toKey && guard < 30) {
      const endKey = minDateKey(addDaysToDateKey(cursorKey, chunkDays - 1), toKey);
      const url =
        `${UPSTOX_API_BASE}/v3/historical-candle/` +
        `${encodeURIComponent(instrument.providerInstrumentId)}/` +
        `${mapping.unit}/${mapping.interval}/${endKey}/${cursorKey}`;
      const response = await this.historyQueue.enqueue(() =>
        fetchJson<UpstoxCandleResponse>(url, { headers: this.authHeaders() })
      );
      candles.push(...this.mapCandles(response));
      cursorKey = addDaysToDateKey(endKey, 1);
      guard += 1;
    }
    if (guard >= 30) {
      logger.warn({ interval, fromKey, toKey }, "Upstox historical request truncated by chunk guard");
    }
    return candles;
  }

  private async fetchIntraday(
    instrument: InstrumentRef,
    mapping: { unit: string; interval: string }
  ): Promise<Candle[]> {
    const url =
      `${UPSTOX_API_BASE}/v3/historical-candle/intraday/` +
      `${encodeURIComponent(instrument.providerInstrumentId)}/` +
      `${mapping.unit}/${mapping.interval}`;
    const response = await this.historyQueue.enqueue(() =>
      fetchJson<UpstoxCandleResponse>(url, { headers: this.authHeaders() })
    );
    return this.mapCandles(response);
  }

  private mapCandles(response: UpstoxCandleResponse): Candle[] {
    const candles: Candle[] = [];
    for (const row of response.data?.candles ?? []) {
      const [timestamp, open, high, low, close, volume, oi] = row;
      const time = Date.parse(timestamp);
      if (!Number.isFinite(time)) continue;
      candles.push({
        time: Math.floor(time / 1000),
        open,
        high,
        low,
        close,
        volume,
        ...(oi !== undefined ? { openInterest: oi } : {})
      });
    }
    return candles;
  }

  private async openSocket(): Promise<void> {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.setConnection(this.reconnectAttempt > 0 ? "reconnecting" : "connecting", {
      ...(this.reconnectAttempt > 0 ? { reconnectAttempt: this.reconnectAttempt } : {})
    });
    try {
      const auth = await this.quoteQueue.enqueue(() =>
        fetchJson<{
          data?: { authorizedRedirectUri?: string; authorized_redirect_uri?: string };
        }>(`${UPSTOX_API_BASE}/v3/feed/market-data-feed/authorize`, {
          headers: this.authHeaders()
        })
      );
      const redirect =
        auth.data?.authorizedRedirectUri ?? auth.data?.authorized_redirect_uri;
      if (!redirect) throw new Error("Upstox did not return an authorized feed URL");
      if (!this.shouldReconnect) return;

      const ws = new WebSocket(redirect);
      this.ws = ws;
      ws.on("open", () => {
        this.reconnectAttempt = 0;
        this.setConnection("connected");
        const instruments = [...this.subscriptions.values()];
        if (instruments.length > 0) this.sendSubscription(instruments, "sub");
      });
      ws.on("message", (data) => {
        try {
          const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
          this.handleFeed(buffer);
        } catch (error) {
          logger.warn({ err: error }, "Failed to parse Upstox feed message");
        }
      });
      ws.on("error", (error) => {
        logger.warn({ message: error.message }, "Upstox market feed socket error");
      });
      ws.on("close", () => {
        if (this.ws === ws) this.ws = undefined;
        this.scheduleReconnect();
      });
    } catch (error) {
      this.setConnection("error", {
        message: error instanceof Error ? error.message : "Failed to authorize Upstox feed"
      });
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(1000 * 2 ** Math.min(this.reconnectAttempt, 5), 30000);
    this.setConnection("reconnecting", {
      reconnectAttempt: this.reconnectAttempt,
      message: "Market feed disconnected. Reconnecting..."
    });
    this.reconnectTimer = setTimeout(() => {
      void this.openSocket();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private sendSubscription(instruments: InstrumentRef[], method: "sub" | "unsub"): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    for (let i = 0; i < instruments.length; i += 100) {
      const batch = instruments.slice(i, i + 100);
      const payload = {
        guid: randomUUID(),
        method,
        data: {
          mode: "full",
          instrumentKeys: batch.map((instrument) => instrument.providerInstrumentId)
        }
      };
      this.ws.send(Buffer.from(JSON.stringify(payload), "utf8"));
    }
  }

  private handleFeed(buffer: Buffer): void {
    const decoded = decodeUpstoxFeed(buffer);
    const feeds = decoded.feeds ?? {};
    const now = Date.now();
    for (const [instrumentKey, feed] of Object.entries(feeds)) {
      const instrument = this.subscriptions.get(instrumentKey);
      if (!instrument) continue;
      const ltpc =
        feed.ltpc ?? feed.fullFeed?.marketFF?.ltpc ?? feed.fullFeed?.indexFF?.ltpc;
      if (!ltpc || !ltpc.ltp) continue;
      const dayOhlc = feed.fullFeed?.marketFF?.marketOHLC?.ohlc?.find(
        (entry) => entry.interval === "1d"
      );
      const quote = this.buildQuote(instrument, {
        price: ltpc.ltp,
        open: dayOhlc?.open,
        high: dayOhlc?.high,
        low: dayOhlc?.low,
        previousClose: ltpc.cp,
        volume: feed.fullFeed?.marketFF?.vtt,
        timestamp: ltpc.ltt && ltpc.ltt > 0 ? ltpc.ltt : now,
        receivedAt: now
      });
      this.lastQuotes.set(instrumentKey, quote);
      this.emitTick({ instrument, quote });
    }

    const segmentStatus = decoded.marketInfo?.segmentStatus;
    if (segmentStatus && "NSE_EQ" in segmentStatus) {
      const status = mapUpstoxMarketStatus(Number(segmentStatus.NSE_EQ), now);
      const changed =
        !this.feedMarketStatus || this.feedMarketStatus.phase !== status.phase;
      this.feedMarketStatus = status;
      if (changed) this.emitMarketStatus(status);
    }
  }

  private buildQuote(
    instrument: InstrumentRef,
    fields: {
      price: number;
      open?: number;
      high?: number;
      low?: number;
      previousClose?: number;
      volume?: number;
      timestamp: number;
      receivedAt: number;
    }
  ): Quote {
    const previousClose =
      fields.previousClose !== undefined && fields.previousClose > 0
        ? fields.previousClose
        : undefined;
    const change = previousClose !== undefined ? fields.price - previousClose : undefined;
    const changePercent =
      previousClose !== undefined && previousClose > 0
        ? ((fields.price - previousClose) / previousClose) * 100
        : undefined;
    return {
      instrumentKey: instrument.providerInstrumentId,
      symbol: instrument.symbol,
      companyName: instrument.companyName,
      exchange: instrument.exchange,
      provider: this.id,
      mode: this.mode,
      price: round2(fields.price),
      ...(fields.open !== undefined ? { open: round2(fields.open) } : {}),
      ...(fields.high !== undefined ? { high: round2(fields.high) } : {}),
      ...(fields.low !== undefined ? { low: round2(fields.low) } : {}),
      ...(previousClose !== undefined ? { previousClose: round2(previousClose) } : {}),
      ...(change !== undefined ? { change: round2(change) } : {}),
      ...(changePercent !== undefined ? { changePercent: round2(changePercent) } : {}),
      ...(fields.volume !== undefined ? { volume: fields.volume } : {}),
      timestamp: fields.timestamp,
      receivedAt: fields.receivedAt
    };
  }
}

function minDateKey(a: string, b: string): string {
  return a <= b ? a : b;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function mapUpstoxMarketStatus(value: number, now: number): MarketStatusInfo {
  const phases: Record<number, MarketPhase> = {
    0: "pre_open",
    1: "pre_open",
    2: "open",
    3: "closed",
    4: "closed",
    5: "closed"
  };
  const phase = phases[value] ?? "unknown";
  return {
    phase,
    isOpen: phase === "open",
    exchange: "NSE",
    asOf: now,
    source: "provider",
    ...(phase === "open" ? {} : { note: "Market status reported by Upstox feed." })
  };
}
