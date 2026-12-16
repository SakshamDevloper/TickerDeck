import WebSocket from "ws";
import type {
  Candle,
  ChartInterval,
  Exchange,
  InstrumentRef,
  MarketStatusInfo,
  ProviderCapabilities,
  Quote
} from "../domain/types.js";
import { normalizeCandles } from "./aggregation.js";
import { buildCalendarMarketStatus, createCalendar, type MarketCalendar } from "./calendar.js";
import { parseDhanInstrumentCsv, scoreInstrument } from "./dhan-instruments.js";
import { BaseProvider } from "./provider-base.js";
import { RequestQueue } from "../utils/rate-limiter.js";
import { readFileCache, safeCacheName, writeFileCache } from "../utils/file-cache.js";
import { fetchJson, fetchWithRetry } from "../utils/http.js";
import {
  addDaysToDateKey,
  formatIstDateTimeForApi,
  istDateKey
} from "../time/ist.js";
import { logger } from "../logger.js";

const DHAN_INSTRUMENT_URL = "https://images.dhan.co/api-data/api-scrip-master-detailed.csv";
const DHAN_API_BASE = "https://api.dhan.co/v2";
const DHAN_WS_URL = "wss://api-feed.dhan.co";
const INSTRUMENT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_INTRADAY_RANGE_MS = 89 * 24 * 60 * 60 * 1000;

const SEGMENT_BY_EXCHANGE: Record<Exchange, "NSE_EQ" | "BSE_EQ"> = {
  NSE: "NSE_EQ",
  BSE: "BSE_EQ"
};

const SEGMENT_CODE_BY_EXCHANGE: Record<Exchange, number> = {
  NSE: 1,
  BSE: 4
};

const INTERVAL_TO_DHAN: Partial<Record<ChartInterval, "1" | "5" | "15" | "60">> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "1h": "60"
};

interface DhanQuoteItem {
  last_price?: number;
  ltp?: number;
  ohlc?: { open?: number; high?: number; low?: number; close?: number };
  volume?: number;
  last_trade_time?: string;
  last_trade_quantity?: number;
}

interface DhanHistoryResponse {
  open?: number[];
  high?: number[];
  low?: number[];
  close?: number[];
  volume?: number[];
  timestamp?: number[];
  open_interest?: number[];
}

export interface DhanProviderOptions {
  clientId: string;
  accessToken: string;
  dataDir: string;
  holidays?: string[];
}

export class DhanProvider extends BaseProvider {
  readonly id = "dhan" as const;
  readonly mode = "live" as const;
  readonly capabilities: ProviderCapabilities = {
    directIntervals: ["1m", "5m", "15m", "1h", "1d"],
    supportsLiveStream: true,
    maxQuoteSubscriptions: 5000,
    notes: [
      "DhanHQ v2 Market Feed. Requires a Data API subscription and a valid access token.",
      "30m candles are aggregated from 15m candles; weekly candles are aggregated from daily candles.",
      "Intraday history is limited to 90-day windows per request."
    ]
  };

  private readonly clientId: string;
  private readonly accessToken: string;
  private readonly dataDir: string;
  private readonly calendar: MarketCalendar;
  private readonly historicalQueue = new RequestQueue(500);
  private readonly quoteQueue = new RequestQueue(200);

  private ws?: WebSocket;
  private shouldReconnect = true;
  private reconnectAttempt = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private instrumentPromise?: Promise<InstrumentRef[]>;
  private instruments: InstrumentRef[] = [];
  private readonly subscriptions = new Map<string, InstrumentRef>();
  private readonly subscribedBySecurityId = new Map<string, InstrumentRef>();
  private readonly lastQuotes = new Map<string, Quote>();
  private readonly previousClose = new Map<string, number>();

  constructor(options: DhanProviderOptions) {
    super();
    this.clientId = options.clientId;
    this.accessToken = options.accessToken;
    this.dataDir = options.dataDir;
    this.calendar = createCalendar(options.holidays ?? []);
  }

  async connect(): Promise<void> {
    if (this.ws && (this.state === "connected" || this.state === "connecting")) return;
    this.shouldReconnect = true;
    this.openSocket();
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
    const chunks: InstrumentRef[][] = [];
    for (let i = 0; i < instruments.length; i += 500) {
      chunks.push(instruments.slice(i, i + 500));
    }
    for (const chunk of chunks) {
      const body: Record<string, string[]> = {};
      for (const instrument of chunk) {
        const segment = SEGMENT_BY_EXCHANGE[instrument.exchange];
        (body[segment] ??= []).push(instrument.providerInstrumentId);
      }
      const response = await this.quoteQueue.enqueue(() =>
        fetchJson<{ data?: Record<string, Record<string, DhanQuoteItem>> }>(
          `${DHAN_API_BASE}/marketfeed/quote`,
          {
            method: "POST",
            headers: this.authHeaders(),
            body: JSON.stringify(body)
          }
        )
      );
      const now = Date.now();
      for (const instrument of chunk) {
        const segment = SEGMENT_BY_EXCHANGE[instrument.exchange];
        const item = response.data?.[segment]?.[instrument.providerInstrumentId];
        if (!item) continue;
        const price = Number(item.last_price ?? item.ltp);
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
    if (interval === "1d") {
      return this.fetchDailyHistory(instrument, fromMs, toMs);
    }
    const dhanInterval = INTERVAL_TO_DHAN[interval];
    if (!dhanInterval) {
      throw new Error(`Dhan does not provide ${interval} candles directly`);
    }
    const candles: Candle[] = [];
    let cursor = fromMs;
    let guard = 0;
    while (cursor < toMs && guard < 20) {
      const end = Math.min(cursor + MAX_INTRADAY_RANGE_MS, toMs);
      const body = {
        securityId: instrument.providerInstrumentId,
        exchangeSegment: SEGMENT_BY_EXCHANGE[instrument.exchange],
        instrument: "EQUITY",
        interval: dhanInterval,
        oi: false,
        fromDate: formatIstDateTimeForApi(cursor),
        toDate: formatIstDateTimeForApi(end)
      };
      const response = await this.historicalQueue.enqueue(() =>
        fetchJson<DhanHistoryResponse>(`${DHAN_API_BASE}/charts/intraday`, {
          method: "POST",
          headers: this.authHeaders(),
          body: JSON.stringify(body)
        })
      );
      candles.push(...this.mapHistory(response));
      cursor = end + 1000;
      guard += 1;
    }
    return normalizeCandles(candles);
  }

  async subscribe(instruments: InstrumentRef[]): Promise<void> {
    const added: InstrumentRef[] = [];
    for (const instrument of instruments) {
      const key = instrument.providerInstrumentId;
      if (this.subscriptions.has(key)) continue;
      this.subscriptions.set(key, instrument);
      this.subscribedBySecurityId.set(
        `${SEGMENT_CODE_BY_EXCHANGE[instrument.exchange]}:${instrument.providerInstrumentId}`,
        instrument
      );
      added.push(instrument);
    }
    if (added.length > 0) this.sendSubscriptions(added, 17);
  }

  async unsubscribe(instruments: InstrumentRef[]): Promise<void> {
    const removed: InstrumentRef[] = [];
    for (const instrument of instruments) {
      const key = instrument.providerInstrumentId;
      if (!this.subscriptions.delete(key)) continue;
      this.subscribedBySecurityId.delete(
        `${SEGMENT_CODE_BY_EXCHANGE[instrument.exchange]}:${instrument.providerInstrumentId}`
      );
      removed.push(instrument);
    }
    if (removed.length > 0) this.sendSubscriptions(removed, 18);
  }

  async getMarketStatus(): Promise<MarketStatusInfo> {
    return buildCalendarMarketStatus(Date.now(), this.calendar);
  }

  getSubscribedInstruments(): InstrumentRef[] {
    return [...this.subscriptions.values()];
  }

  private authHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Accept: "application/json",
      "access-token": this.accessToken,
      "client-id": this.clientId
    };
  }

  private async loadInstruments(): Promise<InstrumentRef[]> {
    if (this.instruments.length > 0) return this.instruments;
    this.instrumentPromise ??= (async () => {
      const cacheName = safeCacheName("dhan-instruments-v2.json");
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
        const response = await fetchWithRetry(DHAN_INSTRUMENT_URL, { timeoutMs: 60000 });
        const csv = await response.text();
        const parsed = parseDhanInstrumentCsv(csv);
        if (parsed.length === 0) throw new Error("Dhan instrument master returned no equities");
        this.instruments = parsed;
        await writeFileCache(this.dataDir, cacheName, parsed);
        return this.instruments;
      } catch (error) {
        if (cached) {
          logger.warn({ err: error }, "Using stale Dhan instrument master cache");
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

  private async fetchDailyHistory(
    instrument: InstrumentRef,
    fromMs: number,
    toMs: number
  ): Promise<Candle[]> {
    const body = {
      securityId: instrument.providerInstrumentId,
      exchangeSegment: SEGMENT_BY_EXCHANGE[instrument.exchange],
      instrument: "EQUITY",
      expiryCode: 0,
      oi: false,
      fromDate: istDateKey(fromMs),
      toDate: addDaysToDateKey(istDateKey(toMs), 1)
    };
    const response = await this.historicalQueue.enqueue(() =>
      fetchJson<DhanHistoryResponse>(`${DHAN_API_BASE}/charts/historical`, {
        method: "POST",
        headers: this.authHeaders(),
        body: JSON.stringify(body)
      })
    );
    return normalizeCandles(this.mapHistory(response));
  }

  private mapHistory(response: DhanHistoryResponse): Candle[] {
    const length = Math.min(
      response.open?.length ?? 0,
      response.high?.length ?? 0,
      response.low?.length ?? 0,
      response.close?.length ?? 0,
      response.timestamp?.length ?? 0
    );
    const candles: Candle[] = [];
    for (let i = 0; i < length; i += 1) {
      const time = response.timestamp?.[i];
      const open = response.open?.[i];
      const high = response.high?.[i];
      const low = response.low?.[i];
      const close = response.close?.[i];
      if (
        time === undefined ||
        open === undefined ||
        high === undefined ||
        low === undefined ||
        close === undefined
      ) {
        continue;
      }
      candles.push({
        time: Math.floor(time),
        open,
        high,
        low,
        close,
        volume: response.volume?.[i] ?? 0,
        ...(response.open_interest?.[i] !== undefined
          ? { openInterest: response.open_interest[i] }
          : {})
      });
    }
    return candles;
  }

  private openSocket(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.setConnection(this.reconnectAttempt > 0 ? "reconnecting" : "connecting", {
      ...(this.reconnectAttempt > 0 ? { reconnectAttempt: this.reconnectAttempt } : {})
    });
    const url =
      `${DHAN_WS_URL}?version=2&token=${encodeURIComponent(this.accessToken)}` +
      `&clientId=${encodeURIComponent(this.clientId)}&authType=2`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      this.reconnectAttempt = 0;
      this.setConnection("connected");
      const instruments = [...this.subscriptions.values()];
      if (instruments.length > 0) this.sendSubscriptions(instruments, 17);
    });

    ws.on("message", (data) => {
      try {
        const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        this.handlePacket(buffer);
      } catch (error) {
        logger.warn({ err: error }, "Failed to parse Dhan feed packet");
      }
    });

    ws.on("error", (error) => {
      logger.warn({ message: error.message }, "Dhan market feed socket error");
    });

    ws.on("close", () => {
      if (this.ws === ws) this.ws = undefined;
      if (!this.shouldReconnect) return;
      this.reconnectAttempt += 1;
      const delay = Math.min(1000 * 2 ** Math.min(this.reconnectAttempt, 5), 30000);
      this.setConnection("reconnecting", {
        reconnectAttempt: this.reconnectAttempt,
        message: "Market feed disconnected. Reconnecting..."
      });
      this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
      this.reconnectTimer.unref?.();
    });
  }

  private sendSubscriptions(instruments: InstrumentRef[], requestCode: 17 | 18): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    for (let i = 0; i < instruments.length; i += 100) {
      const batch = instruments.slice(i, i + 100);
      const payload = {
        RequestCode: requestCode,
        InstrumentCount: batch.length,
        InstrumentList: batch.map((instrument) => ({
          ExchangeSegment: SEGMENT_BY_EXCHANGE[instrument.exchange],
          SecurityId: instrument.providerInstrumentId
        }))
      };
      this.ws.send(JSON.stringify(payload));
    }
  }

  private handlePacket(data: Buffer): void {
    if (data.length < 8) return;
    const responseCode = data.readUInt8(0);
    if (responseCode === 50) {
      this.ws?.close();
      return;
    }
    const messageLength = data.readUInt16LE(1);
    if (messageLength > data.length || messageLength < 8) return;
    const segment = data.readUInt8(3);
    const securityId = data.readUInt32LE(4);
    const instrument = this.subscribedBySecurityId.get(`${segment}:${securityId}`);
    if (!instrument) return;

    if (responseCode === 2 && data.length >= 16) {
      const price = data.readFloatLE(8);
      const ltt = data.readUInt32LE(12);
      this.emitLiveQuote(instrument, {
        price,
        timestamp: ltt > 0 ? ltt * 1000 : Date.now()
      });
      return;
    }

    if (responseCode === 4 && data.length >= 50) {
      const price = data.readFloatLE(8);
      const ltt = data.readUInt32LE(14);
      this.emitLiveQuote(instrument, {
        price,
        volume: data.readUInt32LE(22),
        open: data.readFloatLE(34),
        previousClose: data.readFloatLE(38),
        high: data.readFloatLE(42),
        low: data.readFloatLE(46),
        timestamp: ltt > 0 ? ltt * 1000 : Date.now()
      });
      return;
    }

    if (responseCode === 6 && data.length >= 16) {
      const close = data.readFloatLE(8);
      if (Number.isFinite(close) && close > 0) {
        this.previousClose.set(instrument.providerInstrumentId, close);
      }
    }
  }

  private emitLiveQuote(
    instrument: InstrumentRef,
    fields: {
      price: number;
      open?: number;
      high?: number;
      low?: number;
      previousClose?: number;
      volume?: number;
      timestamp: number;
    }
  ): void {
    if (!Number.isFinite(fields.price) || fields.price <= 0) return;
    const now = Date.now();
    const timestamp = Number.isFinite(fields.timestamp) ? fields.timestamp : now;
    if (timestamp > now + 120000 || timestamp < now - 7 * 24 * 60 * 60 * 1000) return;
    const previous =
      fields.previousClose ??
      this.previousClose.get(instrument.providerInstrumentId) ??
      this.lastQuotes.get(instrument.providerInstrumentId)?.previousClose;
    const quote = this.buildQuote(instrument, {
      price: fields.price,
      open: fields.open,
      high: fields.high,
      low: fields.low,
      previousClose: previous,
      volume: fields.volume,
      timestamp,
      receivedAt: now
    });
    this.lastQuotes.set(instrument.providerInstrumentId, quote);
    this.emitTick({ instrument, quote });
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
