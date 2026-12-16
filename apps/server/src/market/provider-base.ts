import type {
  Candle,
  ChartInterval,
  ConnectionHandler,
  ConnectionState,
  ConnectionStatus,
  DataMode,
  InstrumentRef,
  MarketDataProvider,
  MarketStatusHandler,
  MarketStatusInfo,
  ProviderCapabilities,
  ProviderId,
  ProviderTick,
  Quote,
  TickHandler
} from "../domain/types.js";

export abstract class BaseProvider implements MarketDataProvider {
  abstract readonly id: ProviderId;
  abstract readonly mode: DataMode;
  abstract readonly capabilities: ProviderCapabilities;

  protected state: ConnectionState = "disconnected";
  protected readonly tickHandlers = new Set<TickHandler>();
  protected readonly connectionHandlers = new Set<ConnectionHandler>();
  protected readonly marketStatusHandlers = new Set<MarketStatusHandler>();

  get connectionState(): ConnectionState {
    return this.state;
  }

  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract searchInstruments(query: string, limit: number): Promise<InstrumentRef[]>;
  abstract resolveInstrument(symbol: string, exchange?: "NSE" | "BSE"): Promise<InstrumentRef | null>;
  abstract getQuotes(instruments: InstrumentRef[]): Promise<Quote[]>;
  abstract getHistoricalCandles(
    instrument: InstrumentRef,
    interval: ChartInterval,
    fromMs: number,
    toMs: number
  ): Promise<Candle[]>;
  abstract subscribe(instruments: InstrumentRef[]): Promise<void>;
  abstract unsubscribe(instruments: InstrumentRef[]): Promise<void>;
  abstract getMarketStatus(): Promise<MarketStatusInfo>;

  onTick(handler: TickHandler): () => void {
    this.tickHandlers.add(handler);
    return () => this.tickHandlers.delete(handler);
  }

  onConnection(handler: ConnectionHandler): () => void {
    this.connectionHandlers.add(handler);
    return () => this.connectionHandlers.delete(handler);
  }

  onMarketStatus(handler: MarketStatusHandler): () => void {
    this.marketStatusHandlers.add(handler);
    return () => this.marketStatusHandlers.delete(handler);
  }

  protected emitTick(tick: ProviderTick): void {
    for (const handler of this.tickHandlers) {
      try {
        handler(tick);
      } catch {
        // A consumer error must never break the provider feed.
      }
    }
  }

  protected emitMarketStatus(status: MarketStatusInfo): void {
    for (const handler of this.marketStatusHandlers) {
      try {
        handler(status);
      } catch {
        // ignore consumer errors
      }
    }
  }

  protected setConnection(
    state: ConnectionState,
    options: { message?: string; reconnectAttempt?: number } = {}
  ): void {
    if (this.state === state && !options.message) return;
    this.state = state;
    const status: ConnectionStatus = {
      provider: this.id,
      mode: this.mode,
      state,
      changedAt: Date.now(),
      ...(options.reconnectAttempt !== undefined
        ? { reconnectAttempt: options.reconnectAttempt }
        : {}),
      ...(options.message ? { message: options.message } : {})
    };
    for (const handler of this.connectionHandlers) {
      try {
        handler(status);
      } catch {
        // ignore consumer errors
      }
    }
  }
}
