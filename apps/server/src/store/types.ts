import type {
  ChartType,
  Exchange,
  InstrumentRef,
  Timeframe
} from "../domain/types.js";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export interface InstrumentRecord {
  id: string;
  symbol: string;
  companyName: string;
  exchange: Exchange;
  provider: string;
  providerInstrumentId: string;
  instrumentType: string;
  isin?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardStockRecord {
  id: string;
  dashboardId: string;
  instrumentId: string;
  chartType: ChartType;
  timeframe: Timeframe;
  position: number;
  instrument: InstrumentRecord;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardLayout {
  columns?: number | "auto";
  order?: string[];
  expandedId?: string | null;
}

export interface DashboardRecord {
  id: string;
  userId: string;
  dashboardName: string;
  layoutConfiguration: DashboardLayout;
  stocks: DashboardStockRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface WatchlistStockRecord {
  id: string;
  instrument: InstrumentRecord;
}

export interface WatchlistRecord {
  id: string;
  userId: string;
  name: string;
  stocks: WatchlistStockRecord[];
  createdAt: string;
}

export interface ChartPreferenceRecord {
  id: string;
  userId: string;
  chartConfiguration: Record<string, unknown>;
}

export interface CreateStockInput {
  instrumentId: string;
  chartType?: ChartType;
  timeframe?: Timeframe;
  position?: number;
}

export interface UpdateStockInput {
  chartType?: ChartType;
  timeframe?: Timeframe;
  position?: number;
}

export interface Store {
  init(): Promise<void>;
  close(): Promise<void>;
  createUser(email: string, passwordHash: string): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  upsertInstruments(instruments: InstrumentRef[]): Promise<InstrumentRecord[]>;
  searchInstruments(query: string, limit: number): Promise<InstrumentRecord[]>;
  getInstrumentBySymbol(symbol: string, exchange?: Exchange): Promise<InstrumentRecord | null>;
  getOrCreateDashboard(userId: string, seedSymbols?: string[]): Promise<DashboardRecord>;
  getDashboardById(id: string, userId: string): Promise<DashboardRecord | null>;
  addDashboardStock(
    userId: string,
    dashboardId: string,
    input: CreateStockInput
  ): Promise<DashboardStockRecord>;
  removeDashboardStock(userId: string, stockId: string): Promise<boolean>;
  updateDashboardStock(
    userId: string,
    stockId: string,
    input: UpdateStockInput
  ): Promise<DashboardStockRecord | null>;
  updateDashboardLayout(
    userId: string,
    dashboardId: string,
    layout: DashboardLayout
  ): Promise<DashboardRecord | null>;
  listWatchlists(userId: string): Promise<WatchlistRecord[]>;
  createWatchlist(
    userId: string,
    name: string,
    instrumentIds: string[]
  ): Promise<WatchlistRecord>;
  deleteWatchlist(userId: string, watchlistId: string): Promise<boolean>;
  getChartPreference(userId: string): Promise<ChartPreferenceRecord | null>;
  upsertChartPreference(
    userId: string,
    configuration: Record<string, unknown>
  ): Promise<ChartPreferenceRecord>;
  countDashboardStocks(userId: string): Promise<number>;
}

export class StoreConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreConflictError";
  }
}

export class StoreNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreNotFoundError";
  }
}
