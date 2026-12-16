import type {
  Candle,
  ChartInterval,
  Exchange,
  InstrumentRef,
  MarketStatusInfo,
  ProviderCapabilities,
  Quote
} from "../domain/types.js";
import { BaseProvider } from "./provider-base.js";
import { buildCalendarMarketStatus, createCalendar, type MarketCalendar } from "./calendar.js";
import { fetchJson } from "../utils/http.js";
import { logger } from "../logger.js";

const CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart";
const SEARCH_URL = "https://query1.finance.yahoo.com/v1/finance/search";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const POLL_MS = 5_000;

interface YahooMeta {
  symbol?: string;
  longName?: string;
  shortName?: string;
  instrumentType?: string;
  regularMarketPrice?: number;
  regularMarketChange?: number;
  regularMarketChangePercent?: number;
  regularMarketTime?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  chartPreviousClose?: number;
  previousClose?: number;
  fulldayPrice?: number;
  fulldayChange?: number;
  fulldayChangePercent?: number;
}

interface YahooQuoteBlock {
  open?: Array<number | null>;
  high?: Array<number | null>;
  low?: Array<number | null>;
  close?: Array<number | null>;
  volume?: Array<number | null>;
}

interface YahooChartResult {
  meta: YahooMeta;
  timestamp?: number[];
  indicators?: { quote?: YahooQuoteBlock[] };
}

interface YahooChartResponse {
  chart: {
    result?: YahooChartResult[] | null;
    error?: { code?: string; description?: string } | null;
  };
}

interface YahooSearchResponse {
  quotes?: Array<{ symbol?: string; longname?: string; shortname?: string }>;
}

const RANGE_BY_INTERVAL: Record<ChartInterval, { range: string; interval: string }> = {
  "1m": { range: "1d", interval: "1m" },
  "5m": { range: "5d", interval: "5m" },
  "15m": { range: "1mo", interval: "15m" },
  "30m": { range: "1mo", interval: "30m" },
  "1h": { range: "3mo", interval: "1h" },
  "1d": { range: "1y", interval: "1d" },
  "1w": { range: "5y", interval: "1wk" }
};

const HEADERS = { "User-Agent": UA, Accept: "application/json" };

function yahooSymbol(symbol: string, exchange?: Exchange): string {
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith(".NS") || upper.endsWith(".BO")) return upper;
  const base = upper.replace(/[^A-Z0-9&._-]/g, "");
  return exchange === "BSE" ? `${base}.BO` : `${base}.NS`;
}

function exchangeFor(symbol: string, fallback: Exchange): Exchange {
  if (symbol.endsWith(".BO")) return "BSE";
  if (symbol.endsWith(".NS")) return "NSE";
  return fallback;
}

function numberOr(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

async function fetchChart(symbol: string, range: string, interval: string): Promise<YahooChartResult | null> {
  const url = `${CHART_URL}/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
  try {
    const data = await fetchJson<YahooChartResponse>(url, { headers: HEADERS, timeoutMs: 15000, retries: 1 });
    const result = data.chart?.result?.[0];
    if (!result) return null;
    return result;
  } catch (error) {
    logger.warn({ err: error, symbol }, "Yahoo chart request failed");
    return null;
  }
}

function quoteFromResult(ref: InstrumentRef, result: YahooChartResult): Quote {
  const meta = result.meta;
  const price = numberOr(meta.regularMarketPrice ?? meta.fulldayPrice, 0);
  const prevClose = numberOr(meta.chartPreviousClose ?? meta.previousClose, price);
  const change = numberOr(meta.regularMarketChange ?? meta.fulldayChange, price - prevClose);
  const changePercent = numberOr(
    meta.regularMarketChangePercent ?? meta.fulldayChangePercent,
    prevClose ? (change / prevClose) * 100 : 0
  );
  const block = result.indicators?.quote?.[0];
  const firstIndex = block?.open?.findIndex((v) => typeof v === "number" && Number.isFinite(v)) ?? -1;
  const open = firstIndex >= 0 ? numberOr(block?.open?.[firstIndex], prevClose) : prevClose;
  const high = numberOr(meta.regularMarketDayHigh, Math.max(price, open));
  const low = numberOr(meta.regularMarketDayLow, Math.min(price, open));
  const timestamp = numberOr(meta.regularMarketTime, Date.now() / 1000) * 1000;
  let cumulativeVolume: number | undefined;
  if (typeof meta.regularMarketVolume === "number" && Number.isFinite(meta.regularMarketVolume) && meta.regularMarketVolume > 0) {
    cumulativeVolume = Math.floor(meta.regularMarketVolume);
  } else {
    const vols = block?.volume ?? [];
    let sum = 0;
    for (const v of vols) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) sum += v;
    }
    cumulativeVolume = sum > 0 ? Math.floor(sum) : undefined;
  }
  return {
    instrumentKey: ref.providerInstrumentId,
    symbol: ref.symbol,
    companyName: ref.companyName,
    exchange: ref.exchange,
    provider: "yahoo",
    mode: "delayed",
    price,
    open,
    high,
    low,
    previousClose: prevClose,
    change,
    changePercent,
    volume: cumulativeVolume,
    timestamp,
    receivedAt: Date.now()
  };
}

function candlesFromResult(result: YahooChartResult): Candle[] {
  const timestamps = result.timestamp ?? [];
  const block = result.indicators?.quote?.[0];
  const opens = block?.open ?? [];
  const highs = block?.high ?? [];
  const lows = block?.low ?? [];
  const closes = block?.close ?? [];
  const volumes = block?.volume ?? [];
  const candles: Candle[] = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    if (
      typeof open !== "number" ||
      !Number.isFinite(open) ||
      typeof high !== "number" ||
      !Number.isFinite(high) ||
      typeof low !== "number" ||
      !Number.isFinite(low) ||
      typeof close !== "number" ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    const volRaw = volumes[i];
    const volume =
      typeof volRaw === "number" && Number.isFinite(volRaw) && volRaw > 0 ? Math.floor(volRaw) : 0;
    const ts = timestamps[i];
    if (typeof ts !== "number" || !Number.isFinite(ts)) continue;
    candles.push({
      time: ts,
      open,
      high,
      low,
      close,
      volume
    });
  }
  return candles;
}

export interface YahooProviderOptions {
  holidays?: string[];
}

export class YahooProvider extends BaseProvider {
  readonly id = "yahoo" as const;
  readonly mode = "live" as const;
  readonly capabilities: ProviderCapabilities = {
    directIntervals: ["1m", "5m", "15m", "30m", "1h", "1d", "1w"],
    supportsLiveStream: false,
    dataDelaySeconds: 0,
    notes: [
      "Quotes are polled from Yahoo Finance (public) during market hours; treat as near real-time where available.",
      "Simulated data is never used in this mode."
    ]
  };

  private readonly calendar: MarketCalendar;
  private readonly subscriptions = new Map<string, InstrumentRef>();
  private readonly lastQuotes = new Map<string, Quote>();
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(private readonly options: YahooProviderOptions) {
    super();
    this.calendar = createCalendar(options.holidays ?? []);
  }

  async connect(): Promise<void> {
    if (this.state === "connected") return;
    this.setConnection("connecting");
    this.setConnection("connected");
    logger.info("Yahoo Finance provider connected (public quotes polling)");
  }

  async disconnect(): Promise<void> {
    this.stopPolling();
    this.subscriptions.clear();
    this.lastQuotes.clear();
    this.setConnection("disconnected");
  }

  async searchInstruments(query: string, limit: number): Promise<InstrumentRef[]> {
    const q = query.trim();
    if (!q) return [];
    const url = `${SEARCH_URL}?q=${encodeURIComponent(q)}&quotesCount=${Math.min(limit, 20)}`;
    try {
      const data = await fetchJson<YahooSearchResponse>(url, { headers: HEADERS, timeoutMs: 12000, retries: 1 });
      const results: InstrumentRef[] = [];
      for (const item of data.quotes ?? []) {
        if (!item.symbol) continue;
        const exchange = exchangeFor(item.symbol, "NSE");
        results.push({
          symbol: item.symbol.replace(/\.(NS|BO)$/, ""),
          companyName: item.longname ?? item.shortname ?? item.symbol,
          exchange,
          provider: "yahoo",
          providerInstrumentId: item.symbol,
          instrumentType: "EQUITY"
        });
        if (results.length >= limit) break;
      }
      return results;
    } catch (error) {
      logger.warn({ err: error, query }, "Yahoo search failed");
      return [];
    }
  }

  async resolveInstrument(symbol: string, exchange?: Exchange): Promise<InstrumentRef | null> {
    const ySymbol = yahooSymbol(symbol, exchange);
    const result = await fetchChart(ySymbol, "1d", "1d");
    if (!result) return null;
    return {
      symbol: ySymbol.replace(/\.(NS|BO)$/, ""),
      companyName: result.meta.longName ?? result.meta.shortName ?? ySymbol,
      exchange: exchangeFor(ySymbol, exchange ?? "NSE"),
      provider: "yahoo",
      providerInstrumentId: ySymbol,
      instrumentType: result.meta.instrumentType ?? "EQUITY"
    };
  }

  async getQuotes(instruments: InstrumentRef[]): Promise<Quote[]> {
    const quotes = await Promise.all(
      instruments.map(async (instrument) => {
        const result = await fetchChart(instrument.providerInstrumentId, "1d", "5m");
        return result ? quoteFromResult(instrument, result) : null;
      })
    );
    return quotes.filter((quote): quote is Quote => quote !== null);
  }

  async getHistoricalCandles(
    instrument: InstrumentRef,
    interval: ChartInterval,
    _fromMs: number,
    _toMs: number
  ): Promise<Candle[]> {
    const mapping = RANGE_BY_INTERVAL[interval] ?? RANGE_BY_INTERVAL["5m"]!;
    const result = await fetchChart(instrument.providerInstrumentId, mapping.range, mapping.interval);
    return result ? candlesFromResult(result) : [];
  }

  async subscribe(instruments: InstrumentRef[]): Promise<void> {
    for (const instrument of instruments) {
      this.subscriptions.set(instrument.providerInstrumentId, instrument);
    }
    const quotes = await this.getQuotes(instruments);
    for (const quote of quotes) {
      const instrument = this.subscriptions.get(quote.instrumentKey);
      if (!instrument) continue;
      this.lastQuotes.set(quote.instrumentKey, quote);
      this.emitTick({ instrument, quote });
    }
    this.startPolling();
  }

  async unsubscribe(instruments: InstrumentRef[]): Promise<void> {
    for (const instrument of instruments) {
      this.subscriptions.delete(instrument.providerInstrumentId);
      this.lastQuotes.delete(instrument.providerInstrumentId);
    }
    if (this.subscriptions.size === 0) this.stopPolling();
  }

  async getMarketStatus(): Promise<MarketStatusInfo> {
    return buildCalendarMarketStatus(Date.now(), this.calendar);
  }

  private startPolling(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref?.();
  }

  private stopPolling(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async poll(): Promise<void> {
    if (this.polling || this.subscriptions.size === 0) return;
    this.polling = true;
    try {
      const instruments = Array.from(this.subscriptions.values());
      const quotes = await this.getQuotes(instruments);
      for (const quote of quotes) {
        const previous = this.lastQuotes.get(quote.instrumentKey);
        if (previous && previous.price === quote.price && previous.timestamp === quote.timestamp) continue;
        const instrument = this.subscriptions.get(quote.instrumentKey);
        if (!instrument) continue;
        this.lastQuotes.set(quote.instrumentKey, quote);
        this.emitTick({ instrument, quote });
      }
    } finally {
      this.polling = false;
    }
  }
}
