import type { AppConfig } from "../config.js";
import type { CacheStore } from "../cache/cache.js";
import type {
  Candle,
  ChartInterval,
  HistoryResult,
  InstrumentRef,
  MarketDataProvider,
  MarketStatusInfo,
  Quote,
  Timeframe
} from "../domain/types.js";
import {
  TIMEFRAME_DEFAULT_INTERVAL,
  TIMEFRAME_INTERVALS
} from "../domain/types.js";
import type { MarketEventBus } from "../realtime/bus.js";
import { logger } from "../logger.js";
import { BadRequestError, ProviderError } from "../utils/errors.js";
import { aggregateCandles, chooseBaseInterval, normalizeCandles } from "./aggregation.js";
import {
  buildCalendarMarketStatus,
  createCalendar,
  demoMarketStatus,
  type MarketCalendar
} from "./calendar.js";
import { SubscriptionManager } from "./subscription-manager.js";
import { extendRangeBackwards, getTimeframeRange } from "./timeframes.js";

export interface MarketMetrics {
  uptimeSeconds: number;
  rssBytes: number;
  heapUsedBytes: number;
  cpuPercent: number;
  provider: string;
  providerMode: string;
  providerState: string;
  activeInstruments: number;
  totalReferences: number;
  connectedSockets: number;
  ticksReceived: number;
  ticksDropped: number;
  ticksPublished: number;
  historyRequests: number;
  lastTickAt: number | null;
  averageTicksPerSecond: number;
  staleInstruments: number;
  marketStatus: MarketStatusInfo | null;
}

export interface MarketDataServiceOptions {
  provider: MarketDataProvider;
  cache: CacheStore;
  bus: MarketEventBus;
  config: AppConfig;
}

export class MarketDataService {
  readonly provider: MarketDataProvider;
  readonly subscriptions: SubscriptionManager;

  private readonly cache: CacheStore;
  private readonly bus: MarketEventBus;
  private readonly config: AppConfig;
  private readonly calendar: MarketCalendar;

  private readonly latestQuotes = new Map<string, Quote>();
  private readonly lastAcceptedTimestamp = new Map<string, number>();
  private readonly pendingTicks = new Map<string, { instrument: InstrumentRef; quote: Quote }>();
  private readonly historyInFlight = new Map<string, Promise<HistoryResult>>();
  private readonly quoteInFlight = new Map<string, Promise<void>>();

  private flushTimer?: NodeJS.Timeout;
  private statusTimer?: NodeJS.Timeout;
  private startedAt = Date.now();
  private lastTickAt: number | null = null;
  private socketCount = 0;
  private metrics = {
    ticksReceived: 0,
    ticksDropped: 0,
    ticksPublished: 0,
    historyRequests: 0
  };
  private marketStatus: MarketStatusInfo | null = null;
  private closed = false;

  constructor(options: MarketDataServiceOptions) {
    this.provider = options.provider;
    this.cache = options.cache;
    this.bus = options.bus;
    this.config = options.config;
    this.calendar = createCalendar(options.config.marketHolidays);
    this.subscriptions = new SubscriptionManager(options.provider);
  }

  async initialize(): Promise<void> {
    this.startedAt = Date.now();
    this.provider.onTick(({ instrument, quote }) => this.handleTick(instrument, quote));
    this.provider.onConnection((status) => {
      this.bus.publish({ type: "connection", data: status });
      if (status.state === "connected") {
        void this.primeQuotes(this.subscriptions.getActiveInstruments());
      }
    });
    this.provider.onMarketStatus((status) => this.updateMarketStatus(status, true));

    this.flushTimer = setInterval(() => this.flushTicks(), this.config.tickBroadcastMs);
    this.flushTimer.unref?.();
    this.statusTimer = setInterval(() => {
      void this.refreshMarketStatus();
    }, 30000);
    this.statusTimer.unref?.();

    try {
      await this.provider.connect();
    } catch (error) {
      logger.error(
        { err: error, provider: this.provider.id },
        "Market data provider failed to connect; API will continue and report connection errors"
      );
    }

    try {
      const status =
        this.provider.mode === "demo"
          ? demoMarketStatus(Date.now())
          : await this.provider.getMarketStatus();
      this.updateMarketStatus(status, true);
    } catch (error) {
      logger.warn({ err: error }, "Could not read initial market status");
      this.updateMarketStatus(
        this.provider.mode === "demo"
          ? demoMarketStatus(Date.now())
          : buildCalendarMarketStatus(Date.now(), this.calendar),
        true
      );
    }
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.statusTimer) clearInterval(this.statusTimer);
    this.flushTimer = undefined;
    this.statusTimer = undefined;
    await this.subscriptions.close();
    await this.provider.disconnect().catch(() => undefined);
  }

  setSocketCount(count: number): void {
    this.socketCount = count;
  }

  async subscribe(
    socketId: string,
    instruments: InstrumentRef[]
  ): Promise<{ added: InstrumentRef[]; alreadySubscribed: InstrumentRef[] }> {
    const result = await this.subscriptions.subscribe(socketId, instruments);
    return { added: result.added, alreadySubscribed: result.alreadySubscribed };
  }

  async unsubscribe(socketId: string, providerKeys: string[]): Promise<InstrumentRef[]> {
    return this.subscriptions.unsubscribe(socketId, providerKeys);
  }

  async removeSocket(socketId: string): Promise<InstrumentRef[]> {
    return this.subscriptions.removeSocket(socketId);
  }

  async getSnapshots(instruments: InstrumentRef[]): Promise<Quote[]> {
    const missing = instruments.filter((instrument) => !this.latestQuotes.has(instrument.providerInstrumentId));
    if (missing.length > 0) {
      await this.primeQuotes(missing);
    }
    return instruments
      .map((instrument) => this.latestQuotes.get(instrument.providerInstrumentId))
      .filter((quote): quote is Quote => Boolean(quote));
  }

  async getQuote(instrument: InstrumentRef): Promise<Quote | null> {
    const cached = this.latestQuotes.get(instrument.providerInstrumentId);
    if (cached) return cached;
    try {
      const quotes = await this.provider.getQuotes([instrument]);
      const quote = quotes[0];
      if (quote) {
        this.acceptQuote(instrument, quote, false);
        return this.latestQuotes.get(instrument.providerInstrumentId) ?? quote;
      }
      return null;
    } catch (error) {
      logger.warn({ err: error, symbol: instrument.symbol }, "Quote request failed");
      return this.latestQuotes.get(instrument.providerInstrumentId) ?? null;
    }
  }

  async getHistory(
    instrument: InstrumentRef,
    timeframe: Timeframe,
    interval: ChartInterval | undefined,
    extended: boolean
  ): Promise<HistoryResult> {
    const allowed = TIMEFRAME_INTERVALS[timeframe];
    const requested = interval ?? TIMEFRAME_DEFAULT_INTERVAL[timeframe];
    if (!allowed.includes(requested)) {
      throw new BadRequestError(
        `Interval ${requested} is not available for timeframe ${timeframe}. Choose one of: ${allowed.join(", ")}`
      );
    }

    const now = Date.now();
    let range = getTimeframeRange(timeframe, now, this.calendar, {
      simulated: this.provider.mode === "demo"
    });
    if (extended) range = extendRangeBackwards(timeframe, range);

    let base: ChartInterval;
    try {
      base = chooseBaseInterval(requested, this.provider.capabilities.directIntervals);
    } catch (error) {
      throw new BadRequestError(
        error instanceof Error ? error.message : "Interval not supported by provider"
      );
    }

    const cacheKey =
      `history:${this.provider.id}:${instrument.providerInstrumentId}:${requested}:${base}:` +
      `${extended ? "ext" : "base"}:${Math.floor(range.fromMs / 60000)}:${Math.floor(range.toMs / 60000)}`;
    const cached = await this.cache.get<Candle[]>(cacheKey);
    if (cached) {
      this.metrics.historyRequests += 1;
      return {
        candles: cached,
        meta: {
          provider: this.provider.id,
          mode: this.provider.mode,
          interval: requested,
          baseInterval: base,
          aggregated: base !== requested,
          cached: true,
          from: range.fromMs,
          to: range.toMs,
          timezone: this.config.marketTimezone
        }
      };
    }

    const existing = this.historyInFlight.get(cacheKey);
    if (existing) return existing;

    const task = (async (): Promise<HistoryResult> => {
      this.metrics.historyRequests += 1;
      try {
        const raw = await this.provider.getHistoricalCandles(
          instrument,
          base,
          range.fromMs,
          range.toMs
        );
        const candles =
          base === requested
            ? normalizeCandles(raw)
            : aggregateCandles(raw, base, requested);
        const ttl = range.toMs > now - 5 * 60 * 1000 ? 15 : 300;
        await this.cache.set(cacheKey, candles, ttl);
        return {
          candles,
          meta: {
            provider: this.provider.id,
            mode: this.provider.mode,
            interval: requested,
            baseInterval: base,
            aggregated: base !== requested,
            cached: false,
            from: range.fromMs,
            to: range.toMs,
            timezone: this.config.marketTimezone
          }
        };
      } catch (error) {
        if (error instanceof BadRequestError) throw error;
        logger.warn(
          { err: error, symbol: instrument.symbol, timeframe, interval: requested },
          "Historical data request failed"
        );
        throw new ProviderError(
          `Unable to load historical data for ${instrument.symbol} right now`
        );
      }
    })();

    this.historyInFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      this.historyInFlight.delete(cacheKey);
    }
  }

  async getMarketStatus(): Promise<MarketStatusInfo> {
    return this.marketStatus ?? (await this.provider.getMarketStatus());
  }

  getSnapshotQuotes(): Quote[] {
    return [...this.latestQuotes.values()];
  }

  getMetrics(): MarketMetrics {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    const uptimeSeconds = Math.max(1, (Date.now() - this.startedAt) / 1000);
    const stale = this.countStaleInstruments();
    return {
      uptimeSeconds,
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      cpuPercent:
        Math.round(((cpu.user + cpu.system) / 1000 / uptimeSeconds) * 100 * 100) / 100,
      provider: this.provider.id,
      providerMode: this.provider.mode,
      providerState: this.provider.connectionState,
      activeInstruments: this.subscriptions.getActiveInstruments().length,
      totalReferences: this.subscriptions.totalReferences,
      connectedSockets: this.socketCount,
      ticksReceived: this.metrics.ticksReceived,
      ticksDropped: this.metrics.ticksDropped,
      ticksPublished: this.metrics.ticksPublished,
      historyRequests: this.metrics.historyRequests,
      lastTickAt: this.lastTickAt,
      averageTicksPerSecond:
        Math.round((this.metrics.ticksPublished / uptimeSeconds) * 100) / 100,
      staleInstruments: stale,
      marketStatus: this.marketStatus
    };
  }

  private handleTick(instrument: InstrumentRef, quote: Quote): void {
    if (this.closed) return;
    this.metrics.ticksReceived += 1;
    if (!this.acceptQuote(instrument, quote, true)) {
      this.metrics.ticksDropped += 1;
    }
  }

  private acceptQuote(instrument: InstrumentRef, quote: Quote, queueBroadcast: boolean): boolean {
    if (
      !Number.isFinite(quote.price) ||
      quote.price <= 0 ||
      !Number.isFinite(quote.timestamp)
    ) {
      return false;
    }
    const now = Date.now();
    if (quote.timestamp > now + 120000 || quote.timestamp < now - 7 * 24 * 60 * 60 * 1000) {
      return false;
    }
    if (
      quote.instrumentKey !== instrument.providerInstrumentId ||
      quote.symbol !== instrument.symbol ||
      quote.exchange !== instrument.exchange
    ) {
      return false;
    }
    const previousTimestamp = this.lastAcceptedTimestamp.get(quote.instrumentKey);
    if (previousTimestamp !== undefined && quote.timestamp <= previousTimestamp) {
      return false;
    }
    this.lastAcceptedTimestamp.set(quote.instrumentKey, quote.timestamp);
    this.latestQuotes.set(quote.instrumentKey, quote);
    this.lastTickAt = Math.max(this.lastTickAt ?? 0, quote.receivedAt);
    if (queueBroadcast) {
      this.pendingTicks.set(quote.instrumentKey, { instrument, quote });
    }
    return true;
  }

  private flushTicks(): void {
    if (this.closed || this.pendingTicks.size === 0) return;
    const ticks = [...this.pendingTicks.values()];
    this.pendingTicks.clear();
    for (const tick of ticks) {
      this.bus.publish({ type: "tick", data: tick });
      this.metrics.ticksPublished += 1;
    }
  }

  private async primeQuotes(instruments: InstrumentRef[]): Promise<void> {
    const missing = instruments.filter((instrument) => {
      const cached = this.latestQuotes.get(instrument.providerInstrumentId);
      return !cached || Date.now() - cached.receivedAt > 60000;
    });
    if (missing.length === 0) return;
    const key = missing
      .map((instrument) => instrument.providerInstrumentId)
      .sort()
      .join(",");
    if (this.quoteInFlight.has(key)) return this.quoteInFlight.get(key);
    const task = (async () => {
      try {
        const quotes = await this.provider.getQuotes(missing);
        const byKey = new Map(missing.map((instrument) => [instrument.providerInstrumentId, instrument]));
        for (const quote of quotes) {
          const instrument = byKey.get(quote.instrumentKey);
          if (instrument) this.acceptQuote(instrument, quote, false);
        }
      } catch (error) {
        logger.debug({ err: error }, "Quote priming failed");
      }
    })();
    this.quoteInFlight.set(key, task);
    try {
      await task;
    } finally {
      this.quoteInFlight.delete(key);
    }
  }

  private async refreshMarketStatus(): Promise<void> {
    if (this.closed) return;
    try {
      const status =
        this.provider.mode === "demo"
          ? demoMarketStatus(Date.now())
          : await this.provider.getMarketStatus();
      this.updateMarketStatus(status, true);
    } catch (error) {
      logger.debug({ err: error }, "Market status refresh failed");
    }
  }

  private updateMarketStatus(status: MarketStatusInfo, broadcast: boolean): void {
    const changed =
      !this.marketStatus ||
      this.marketStatus.phase !== status.phase ||
      this.marketStatus.isOpen !== status.isOpen ||
      this.marketStatus.source !== status.source ||
      this.marketStatus.nextOpen !== status.nextOpen;
    this.marketStatus = status;
    if (broadcast && changed) {
      this.bus.publish({ type: "marketStatus", data: status });
    }
  }

  private countStaleInstruments(): number {
    if (!this.marketStatus?.isOpen || this.provider.mode === "demo") return 0;
    const now = Date.now();
    let count = 0;
    for (const instrument of this.subscriptions.getActiveInstruments()) {
      const quote = this.latestQuotes.get(instrument.providerInstrumentId);
      if (!quote || now - quote.receivedAt > this.config.staleQuoteMs) count += 1;
    }
    return count;
  }
}
