import { randomUUID } from "node:crypto";
import type { Exchange, InstrumentRef } from "../domain/types.js";
import { scoreInstrument } from "../market/dhan-instruments.js";
import type {
  ChartPreferenceRecord,
  CreateStockInput,
  DashboardLayout,
  DashboardRecord,
  DashboardStockRecord,
  InstrumentRecord,
  Store,
  UpdateStockInput,
  UserRecord,
  WatchlistRecord,
  WatchlistStockRecord
} from "./types.js";
import { StoreConflictError, StoreNotFoundError } from "./types.js";

interface MemoryState {
  users: Map<string, UserRecord>;
  instruments: Map<string, InstrumentRecord>;
  dashboards: Map<string, Omit<DashboardRecord, "stocks"> & { stockIds: string[] }>;
  stocks: Map<string, Omit<DashboardStockRecord, "instrument">>;
  watchlists: Map<string, Omit<WatchlistRecord, "stocks"> & { stockIds: string[] }>;
  watchlistStocks: Map<string, WatchlistStockRecord & { watchlistId: string; instrumentId: string }>;
  preferences: Map<string, ChartPreferenceRecord>;
}

function emptyState(): MemoryState {
  return {
    users: new Map(),
    instruments: new Map(),
    dashboards: new Map(),
    stocks: new Map(),
    watchlists: new Map(),
    watchlistStocks: new Map(),
    preferences: new Map()
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

export class MemoryStore implements Store {
  protected state: MemoryState = emptyState();

  async init(): Promise<void> {}

  async close(): Promise<void> {}

  protected changed(): void {}

  protected hydrate(state: MemoryState): void {
    this.state = state;
  }

  protected snapshot(): MemoryState {
    return this.state;
  }

  async createUser(email: string, passwordHash: string): Promise<UserRecord> {
    const normalized = email.trim().toLowerCase();
    if ([...this.state.users.values()].some((user) => user.email === normalized)) {
      throw new StoreConflictError("An account with this email already exists");
    }
    const user: UserRecord = {
      id: randomUUID(),
      email: normalized,
      passwordHash,
      createdAt: nowIso()
    };
    this.state.users.set(user.id, user);
    this.changed();
    return user;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const normalized = email.trim().toLowerCase();
    return [...this.state.users.values()].find((user) => user.email === normalized) ?? null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    return this.state.users.get(id) ?? null;
  }

  async upsertInstruments(instruments: InstrumentRef[]): Promise<InstrumentRecord[]> {
    const results: InstrumentRecord[] = [];
    for (const ref of instruments) {
      const existing = [...this.state.instruments.values()].find(
        (item) =>
          (item.symbol === ref.symbol && item.exchange === ref.exchange) ||
          (item.provider === ref.provider &&
            item.providerInstrumentId === ref.providerInstrumentId)
      );
      if (existing) {
        existing.symbol = ref.symbol;
        existing.companyName = ref.companyName;
        existing.exchange = ref.exchange;
        existing.provider = ref.provider;
        existing.providerInstrumentId = ref.providerInstrumentId;
        existing.instrumentType = ref.instrumentType;
        if (ref.isin) existing.isin = ref.isin;
        existing.updatedAt = nowIso();
        results.push({ ...existing });
      } else {
        const record: InstrumentRecord = {
          id: randomUUID(),
          symbol: ref.symbol,
          companyName: ref.companyName,
          exchange: ref.exchange,
          provider: ref.provider,
          providerInstrumentId: ref.providerInstrumentId,
          instrumentType: ref.instrumentType,
          ...(ref.isin ? { isin: ref.isin } : {}),
          createdAt: nowIso(),
          updatedAt: nowIso()
        };
        this.state.instruments.set(record.id, record);
        results.push({ ...record });
      }
    }
    this.changed();
    return results;
  }

  async searchInstruments(query: string, limit: number): Promise<InstrumentRecord[]> {
    return [...this.state.instruments.values()]
      .map((instrument) => ({
        instrument,
        score: scoreInstrument(
          {
            symbol: instrument.symbol,
            companyName: instrument.companyName,
            exchange: instrument.exchange,
            provider: instrument.provider as InstrumentRef["provider"],
            providerInstrumentId: instrument.providerInstrumentId,
            instrumentType: instrument.instrumentType
          },
          query
        )
      }))
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.instrument.symbol.localeCompare(b.instrument.symbol) ||
          a.instrument.exchange.localeCompare(b.instrument.exchange)
      )
      .slice(0, limit)
      .map((item) => ({ ...item.instrument }));
  }

  async getInstrumentBySymbol(
    symbol: string,
    exchange?: Exchange
  ): Promise<InstrumentRecord | null> {
    const upper = symbol.trim().toUpperCase();
    return (
      [...this.state.instruments.values()].find(
        (instrument) =>
          instrument.symbol === upper && (exchange ? instrument.exchange === exchange : true)
      ) ??
      [...this.state.instruments.values()].find((instrument) => instrument.symbol === upper) ??
      null
    );
  }

  async getOrCreateDashboard(userId: string, seedSymbols?: string[]): Promise<DashboardRecord> {
    const existing = [...this.state.dashboards.values()].find(
      (dashboard) => dashboard.userId === userId
    );
    if (existing) return this.hydrateDashboard(existing);

    const dashboard = {
      id: randomUUID(),
      userId,
      dashboardName: "My Dashboard",
      layoutConfiguration: {} as DashboardLayout,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      stockIds: [] as string[]
    };
    this.state.dashboards.set(dashboard.id, dashboard);

    if (seedSymbols && seedSymbols.length > 0) {
      let position = 0;
      for (const symbol of seedSymbols) {
        const instrument = await this.getInstrumentBySymbol(symbol, "NSE");
        if (!instrument) continue;
        const stock = this.createStockRecord(dashboard.id, {
          instrumentId: instrument.id,
          position
        });
        dashboard.stockIds.push(stock.id);
        position += 1;
      }
    }
    this.changed();
    return this.hydrateDashboard(dashboard);
  }

  async getDashboardById(id: string, userId: string): Promise<DashboardRecord | null> {
    const dashboard = this.state.dashboards.get(id);
    if (!dashboard || dashboard.userId !== userId) return null;
    return this.hydrateDashboard(dashboard);
  }

  async addDashboardStock(
    userId: string,
    dashboardId: string,
    input: CreateStockInput
  ): Promise<DashboardStockRecord> {
    const dashboard = this.state.dashboards.get(dashboardId);
    if (!dashboard || dashboard.userId !== userId) {
      throw new StoreNotFoundError("Dashboard not found");
    }
    const instrument = this.state.instruments.get(input.instrumentId);
    if (!instrument) throw new StoreNotFoundError("Instrument not found");
    const duplicate = dashboard.stockIds
      .map((id) => this.state.stocks.get(id))
      .find((stock) => stock?.instrumentId === input.instrumentId);
    if (duplicate) throw new StoreConflictError("This stock is already on the dashboard");

    const position =
      input.position ??
      dashboard.stockIds.reduce((max, id) => {
        const stock = this.state.stocks.get(id);
        return Math.max(max, stock?.position ?? -1);
      }, -1) + 1;
    const stock = this.createStockRecord(dashboardId, { ...input, position });
    dashboard.stockIds.push(stock.id);
    dashboard.updatedAt = nowIso();
    this.changed();
    return { ...stock, instrument: { ...instrument } };
  }

  async removeDashboardStock(userId: string, stockId: string): Promise<boolean> {
    const stock = this.state.stocks.get(stockId);
    if (!stock) return false;
    const dashboard = this.state.dashboards.get(stock.dashboardId);
    if (!dashboard || dashboard.userId !== userId) return false;
    this.state.stocks.delete(stockId);
    dashboard.stockIds = dashboard.stockIds.filter((id) => id !== stockId);
    dashboard.updatedAt = nowIso();
    this.reindexPositions(dashboard);
    this.changed();
    return true;
  }

  async updateDashboardStock(
    userId: string,
    stockId: string,
    input: UpdateStockInput
  ): Promise<DashboardStockRecord | null> {
    const stock = this.state.stocks.get(stockId);
    if (!stock) return null;
    const dashboard = this.state.dashboards.get(stock.dashboardId);
    if (!dashboard || dashboard.userId !== userId) return null;
    if (input.chartType !== undefined) stock.chartType = input.chartType;
    if (input.timeframe !== undefined) stock.timeframe = input.timeframe;
    if (input.position !== undefined) stock.position = input.position;
    stock.updatedAt = nowIso();
    dashboard.updatedAt = nowIso();
    this.changed();
    const instrument = this.state.instruments.get(stock.instrumentId);
    if (!instrument) return null;
    return { ...stock, instrument: { ...instrument } };
  }

  async updateDashboardLayout(
    userId: string,
    dashboardId: string,
    layout: DashboardLayout
  ): Promise<DashboardRecord | null> {
    const dashboard = this.state.dashboards.get(dashboardId);
    if (!dashboard || dashboard.userId !== userId) return null;
    const validIds = new Set(dashboard.stockIds);
    if (layout.order) {
      const filtered = layout.order.filter((id) => validIds.has(id));
      for (const id of validIds) {
        if (!filtered.includes(id)) filtered.push(id);
      }
      filtered.forEach((id, index) => {
        const stock = this.state.stocks.get(id);
        if (stock) stock.position = index;
      });
      layout = { ...layout, order: filtered };
    }
    dashboard.layoutConfiguration = layout;
    dashboard.updatedAt = nowIso();
    this.changed();
    return this.hydrateDashboard(dashboard);
  }

  async listWatchlists(userId: string): Promise<WatchlistRecord[]> {
    return [...this.state.watchlists.values()]
      .filter((watchlist) => watchlist.userId === userId)
      .map((watchlist) => this.hydrateWatchlist(watchlist));
  }

  async createWatchlist(
    userId: string,
    name: string,
    instrumentIds: string[]
  ): Promise<WatchlistRecord> {
    const trimmed = name.trim();
    if (
      [...this.state.watchlists.values()].some(
        (watchlist) => watchlist.userId === userId && watchlist.name === trimmed
      )
    ) {
      throw new StoreConflictError("A watchlist with this name already exists");
    }
    const watchlist = {
      id: randomUUID(),
      userId,
      name: trimmed,
      createdAt: nowIso(),
      stockIds: [] as string[]
    };
    this.state.watchlists.set(watchlist.id, watchlist);
    for (const instrumentId of instrumentIds) {
      const instrument = this.state.instruments.get(instrumentId);
      if (!instrument) continue;
      const stock = {
        id: randomUUID(),
        watchlistId: watchlist.id,
        instrumentId,
        instrument: { ...instrument }
      };
      this.state.watchlistStocks.set(stock.id, stock);
      watchlist.stockIds.push(stock.id);
    }
    this.changed();
    return this.hydrateWatchlist(watchlist);
  }

  async deleteWatchlist(userId: string, watchlistId: string): Promise<boolean> {
    const watchlist = this.state.watchlists.get(watchlistId);
    if (!watchlist || watchlist.userId !== userId) return false;
    for (const stockId of watchlist.stockIds) this.state.watchlistStocks.delete(stockId);
    this.state.watchlists.delete(watchlistId);
    this.changed();
    return true;
  }

  async getChartPreference(userId: string): Promise<ChartPreferenceRecord | null> {
    return this.state.preferences.get(userId) ?? null;
  }

  async upsertChartPreference(
    userId: string,
    configuration: Record<string, unknown>
  ): Promise<ChartPreferenceRecord> {
    const existing = this.state.preferences.get(userId);
    const record: ChartPreferenceRecord = existing
      ? { ...existing, chartConfiguration: configuration }
      : { id: randomUUID(), userId, chartConfiguration: configuration };
    this.state.preferences.set(userId, record);
    this.changed();
    return record;
  }

  async countDashboardStocks(userId: string): Promise<number> {
    const dashboard = [...this.state.dashboards.values()].find(
      (item) => item.userId === userId
    );
    return dashboard?.stockIds.length ?? 0;
  }

  protected seedInstruments(instruments: InstrumentRef[]): void {
    for (const ref of instruments) {
      if (
        [...this.state.instruments.values()].some(
          (item) => item.symbol === ref.symbol && item.exchange === ref.exchange
        )
      ) {
        continue;
      }
      const record: InstrumentRecord = {
        id: randomUUID(),
        symbol: ref.symbol,
        companyName: ref.companyName,
        exchange: ref.exchange,
        provider: ref.provider,
        providerInstrumentId: ref.providerInstrumentId,
        instrumentType: ref.instrumentType,
        ...(ref.isin ? { isin: ref.isin } : {}),
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      this.state.instruments.set(record.id, record);
    }
  }

  private createStockRecord(
    dashboardId: string,
    input: CreateStockInput
  ): Omit<DashboardStockRecord, "instrument"> {
    const stock = {
      id: randomUUID(),
      dashboardId,
      instrumentId: input.instrumentId,
      chartType: input.chartType ?? "candle",
      timeframe: input.timeframe ?? "1D",
      position: input.position ?? 0,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    this.state.stocks.set(stock.id, stock);
    return stock;
  }

  private hydrateDashboard(
    dashboard: Omit<DashboardRecord, "stocks"> & { stockIds: string[] }
  ): DashboardRecord {
    const stocks = dashboard.stockIds
      .map((id) => this.state.stocks.get(id))
      .filter((stock): stock is Omit<DashboardStockRecord, "instrument"> => Boolean(stock))
      .map((stock) => {
        const instrument = this.state.instruments.get(stock.instrumentId);
        return instrument ? { ...stock, instrument: { ...instrument } } : null;
      })
      .filter((stock): stock is DashboardStockRecord => Boolean(stock))
      .sort((a, b) => a.position - b.position);
    return {
      id: dashboard.id,
      userId: dashboard.userId,
      dashboardName: dashboard.dashboardName,
      layoutConfiguration: dashboard.layoutConfiguration,
      stocks,
      createdAt: dashboard.createdAt,
      updatedAt: dashboard.updatedAt
    };
  }

  private hydrateWatchlist(
    watchlist: Omit<WatchlistRecord, "stocks"> & { stockIds: string[] }
  ): WatchlistRecord {
    const stocks = watchlist.stockIds
      .map((id) => this.state.watchlistStocks.get(id))
      .filter((stock): stock is WatchlistStockRecord & { watchlistId: string; instrumentId: string } =>
        Boolean(stock)
      )
      .map((stock) => ({ id: stock.id, instrument: { ...stock.instrument } }));
    return {
      id: watchlist.id,
      userId: watchlist.userId,
      name: watchlist.name,
      createdAt: watchlist.createdAt,
      stocks
    };
  }

  private reindexPositions(
    dashboard: Omit<DashboardRecord, "stocks"> & { stockIds: string[] }
  ): void {
    dashboard.stockIds
      .map((id) => this.state.stocks.get(id))
      .filter((stock): stock is Omit<DashboardStockRecord, "instrument"> => Boolean(stock))
      .sort((a, b) => a.position - b.position)
      .forEach((stock, index) => {
        stock.position = index;
      });
  }
}
