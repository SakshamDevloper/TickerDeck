export const EXCHANGES = ["NSE", "BSE"] as const;
export type Exchange = (typeof EXCHANGES)[number];

export const CHART_TYPES = ["line", "area", "candle"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export const TIMEFRAMES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "MAX"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const CHART_INTERVALS = ["1m", "5m", "15m", "30m", "1h", "1d", "1w"] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number];

export type DataMode = "live" | "delayed" | "demo";
export type ProviderId = "demo" | "dhan" | "upstox" | "yahoo";
export type ConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

export type MarketPhase = "pre_open" | "open" | "closed" | "holiday" | "simulated" | "unknown";

export interface MarketStatusInfo {
  phase: MarketPhase;
  isOpen: boolean;
  exchange: Exchange;
  asOf: number;
  nextOpen?: number;
  source: "calendar" | "provider" | "demo";
  note?: string;
}

export interface InstrumentRef {
  symbol: string;
  companyName: string;
  exchange: Exchange;
  provider: ProviderId;
  providerInstrumentId: string;
  instrumentType: string;
  isin?: string;
}

export interface Quote {
  instrumentKey: string;
  symbol: string;
  companyName: string;
  exchange: Exchange;
  provider: ProviderId;
  mode: DataMode;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  previousClose?: number;
  change?: number;
  changePercent?: number;
  volume?: number;
  timestamp: number;
  receivedAt: number;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openInterest?: number;
}

export interface ProviderCapabilities {
  directIntervals: ChartInterval[];
  supportsLiveStream: boolean;
  maxQuoteSubscriptions?: number;
  dataDelaySeconds?: number;
  notes: string[];
}

export interface ConnectionStatus {
  provider: ProviderId;
  mode: DataMode;
  state: ConnectionState;
  changedAt: number;
  reconnectAttempt?: number;
  message?: string;
}

export interface HistoryMeta {
  provider: ProviderId;
  mode: DataMode;
  interval: ChartInterval;
  baseInterval: ChartInterval;
  aggregated: boolean;
  cached: boolean;
  from: number;
  to: number;
  timezone: string;
}

export interface HistoryResult {
  candles: Candle[];
  meta: HistoryMeta;
}

export interface ProviderTick {
  instrument: InstrumentRef;
  quote: Quote;
}

export type TickHandler = (tick: ProviderTick) => void;
export type ConnectionHandler = (status: ConnectionStatus) => void;
export type MarketStatusHandler = (status: MarketStatusInfo) => void;

export interface MarketDataProvider {
  readonly id: ProviderId;
  readonly mode: DataMode;
  readonly capabilities: ProviderCapabilities;
  readonly connectionState: ConnectionState;

  connect(): Promise<void>;
  disconnect(): Promise<void>;
  searchInstruments(query: string, limit: number): Promise<InstrumentRef[]>;
  resolveInstrument(symbol: string, exchange?: Exchange): Promise<InstrumentRef | null>;
  getQuotes(instruments: InstrumentRef[]): Promise<Quote[]>;
  getHistoricalCandles(
    instrument: InstrumentRef,
    interval: ChartInterval,
    fromMs: number,
    toMs: number
  ): Promise<Candle[]>;
  subscribe(instruments: InstrumentRef[]): Promise<void>;
  unsubscribe(instruments: InstrumentRef[]): Promise<void>;
  getMarketStatus(): Promise<MarketStatusInfo>;
  onTick(handler: TickHandler): () => void;
  onConnection(handler: ConnectionHandler): () => void;
  onMarketStatus(handler: MarketStatusHandler): () => void;
}

export const INTERVAL_SECONDS: Record<ChartInterval, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "1d": 86400,
  "1w": 604800
};

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  "1D": "1D",
  "1W": "1W",
  "1M": "1M",
  "3M": "3M",
  "6M": "6M",
  "1Y": "1Y",
  "5Y": "5Y",
  MAX: "MAX"
};

export const TIMEFRAME_DEFAULT_INTERVAL: Record<Timeframe, ChartInterval> = {
  "1D": "1m",
  "1W": "15m",
  "1M": "1h",
  "3M": "1d",
  "6M": "1d",
  "1Y": "1d",
  "5Y": "1w",
  MAX: "1w"
};

export const TIMEFRAME_INTERVALS: Record<Timeframe, ChartInterval[]> = {
  "1D": ["1m", "5m", "15m", "30m", "1h"],
  "1W": ["5m", "15m", "30m", "1h"],
  "1M": ["15m", "30m", "1h", "1d"],
  "3M": ["1h", "1d", "1w"],
  "6M": ["1h", "1d", "1w"],
  "1Y": ["1d", "1w"],
  "5Y": ["1d", "1w"],
  MAX: ["1d", "1w"]
};

export function instrumentKey(instrument: Pick<InstrumentRef, "exchange" | "symbol">): string {
  return `${instrument.exchange}:${instrument.symbol}`;
}

export function isChartInterval(value: string): value is ChartInterval {
  return (CHART_INTERVALS as readonly string[]).includes(value);
}

export function isTimeframe(value: string): value is Timeframe {
  return (TIMEFRAMES as readonly string[]).includes(value);
}

export function isChartType(value: string): value is ChartType {
  return (CHART_TYPES as readonly string[]).includes(value);
}

export function isExchange(value: string): value is Exchange {
  return (EXCHANGES as readonly string[]).includes(value);
}

export const DB_TIMEFRAME: Record<Timeframe, "T1D" | "T1W" | "T1M" | "T3M" | "T6M" | "T1Y" | "T5Y" | "MAX"> = {
  "1D": "T1D",
  "1W": "T1W",
  "1M": "T1M",
  "3M": "T3M",
  "6M": "T6M",
  "1Y": "T1Y",
  "5Y": "T5Y",
  MAX: "MAX"
};

export const DB_CHART_TYPE: Record<ChartType, "LINE" | "AREA" | "CANDLE"> = {
  line: "LINE",
  area: "AREA",
  candle: "CANDLE"
};

export function fromDbTimeframe(value: string): Timeframe {
  const map: Record<string, Timeframe> = {
    T1D: "1D",
    T1W: "1W",
    T1M: "1M",
    T3M: "3M",
    T6M: "6M",
    T1Y: "1Y",
    T5Y: "5Y",
    MAX: "MAX"
  };
  return map[value] ?? "1D";
}

export function fromDbChartType(value: string): ChartType {
  const map: Record<string, ChartType> = { LINE: "line", AREA: "area", CANDLE: "candle" };
  return map[value] ?? "candle";
}
