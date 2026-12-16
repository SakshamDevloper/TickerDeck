import {
  Prisma,
  PrismaClient,
  type ChartType as PrismaChartType,
  type Exchange as PrismaExchange,
  type Timeframe as PrismaTimeframe
} from "@prisma/client";
import type { Exchange, InstrumentRef } from "../domain/types.js";
import {
  DB_CHART_TYPE,
  DB_TIMEFRAME,
  fromDbChartType,
  fromDbTimeframe
} from "../domain/types.js";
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
  WatchlistRecord
} from "./types.js";
import { StoreConflictError, StoreNotFoundError } from "./types.js";

type DashboardWithStocks = Prisma.DashboardGetPayload<{
  include: { stocks: { include: { instrument: true } } };
}>;
type StockWithInstrument = Prisma.DashboardStockGetPayload<{ include: { instrument: true } }>;
type WatchlistWithStocks = Prisma.WatchlistGetPayload<{
  include: { stocks: { include: { instrument: true } } };
}>;

function mapUser(user: { id: string; email: string; passwordHash: string; createdAt: Date }): UserRecord {
  return {
    id: user.id,
    email: user.email,
    passwordHash: user.passwordHash,
    createdAt: user.createdAt.toISOString()
  };
}

function mapInstrument(instrument: {
  id: string;
  symbol: string;
  companyName: string;
  exchange: PrismaExchange;
  provider: string;
  providerInstrumentId: string;
  instrumentType: string;
  isin: string | null;
  createdAt: Date;
  updatedAt: Date;
}): InstrumentRecord {
  return {
    id: instrument.id,
    symbol: instrument.symbol,
    companyName: instrument.companyName,
    exchange: instrument.exchange as Exchange,
    provider: instrument.provider,
    providerInstrumentId: instrument.providerInstrumentId,
    instrumentType: instrument.instrumentType,
    ...(instrument.isin ? { isin: instrument.isin } : {}),
    createdAt: instrument.createdAt.toISOString(),
    updatedAt: instrument.updatedAt.toISOString()
  };
}

function mapStock(stock: StockWithInstrument): DashboardStockRecord {
  return {
    id: stock.id,
    dashboardId: stock.dashboardId,
    instrumentId: stock.instrumentId,
    chartType: fromDbChartType(stock.chartType),
    timeframe: fromDbTimeframe(stock.timeframe),
    position: stock.position,
    instrument: mapInstrument(stock.instrument),
    createdAt: stock.createdAt.toISOString(),
    updatedAt: stock.updatedAt.toISOString()
  };
}

function mapDashboard(dashboard: DashboardWithStocks): DashboardRecord {
  return {
    id: dashboard.id,
    userId: dashboard.userId,
    dashboardName: dashboard.dashboardName,
    layoutConfiguration: (dashboard.layoutConfiguration ?? {}) as DashboardLayout,
    stocks: dashboard.stocks
      .slice()
      .sort((a, b) => a.position - b.position)
      .map(mapStock),
    createdAt: dashboard.createdAt.toISOString(),
    updatedAt: dashboard.updatedAt.toISOString()
  };
}

function mapWatchlist(watchlist: WatchlistWithStocks): WatchlistRecord {
  return {
    id: watchlist.id,
    userId: watchlist.userId,
    name: watchlist.name,
    createdAt: watchlist.createdAt.toISOString(),
    stocks: watchlist.stocks.map((stock) => ({
      id: stock.id,
      instrument: mapInstrument(stock.instrument)
    }))
  };
}

function handlePrismaError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      throw new StoreConflictError("A conflicting record already exists");
    }
    if (error.code === "P2025") {
      throw new StoreNotFoundError("Record not found");
    }
  }
  throw error;
}

export class PrismaStore implements Store {
  private readonly prisma: PrismaClient;

  constructor(databaseUrl: string) {
    this.prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  }

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async close(): Promise<void> {
    await this.prisma.$disconnect();
  }

  async createUser(email: string, passwordHash: string): Promise<UserRecord> {
    try {
      const user = await this.prisma.user.create({
        data: { email: email.trim().toLowerCase(), passwordHash }
      });
      return mapUser(user);
    } catch (error) {
      handlePrismaError(error);
    }
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() }
    });
    return user ? mapUser(user) : null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    return user ? mapUser(user) : null;
  }

  async upsertInstruments(instruments: InstrumentRef[]): Promise<InstrumentRecord[]> {
    const results: InstrumentRecord[] = [];
    for (const ref of instruments) {
      const record = await this.prisma.instrument.upsert({
        where: { symbol_exchange: { symbol: ref.symbol, exchange: ref.exchange } },
        create: {
          symbol: ref.symbol,
          companyName: ref.companyName,
          exchange: ref.exchange,
          provider: ref.provider,
          providerInstrumentId: ref.providerInstrumentId,
          instrumentType: ref.instrumentType,
          isin: ref.isin
        },
        update: {
          companyName: ref.companyName,
          provider: ref.provider,
          providerInstrumentId: ref.providerInstrumentId,
          instrumentType: ref.instrumentType,
          isin: ref.isin
        }
      });
      results.push(mapInstrument(record));
    }
    return results;
  }

  async searchInstruments(query: string, limit: number): Promise<InstrumentRecord[]> {
    const records = await this.prisma.instrument.findMany({
      where: {
        OR: [
          { symbol: { contains: query, mode: "insensitive" } },
          { companyName: { contains: query, mode: "insensitive" } }
        ]
      },
      take: Math.min(limit * 3, 150),
      orderBy: [{ symbol: "asc" }, { exchange: "asc" }]
    });
    return records.slice(0, limit).map(mapInstrument);
  }

  async getInstrumentBySymbol(
    symbol: string,
    exchange?: Exchange
  ): Promise<InstrumentRecord | null> {
    const record = await this.prisma.instrument.findFirst({
      where: { symbol: symbol.trim().toUpperCase(), ...(exchange ? { exchange } : {}) },
      orderBy: { exchange: "asc" }
    });
    return record ? mapInstrument(record) : null;
  }

  async getOrCreateDashboard(userId: string, seedSymbols?: string[]): Promise<DashboardRecord> {
    const existing = await this.prisma.dashboard.findFirst({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { stocks: { include: { instrument: true } } }
    });
    if (existing) return mapDashboard(existing);

    const dashboard = await this.prisma.dashboard.create({
      data: {
        userId,
        dashboardName: "My Dashboard",
        layoutConfiguration: {}
      }
    });
    if (seedSymbols && seedSymbols.length > 0) {
      let position = 0;
      for (const symbol of seedSymbols) {
        const instrument = await this.getInstrumentBySymbol(symbol, "NSE");
        if (!instrument) continue;
        await this.prisma.dashboardStock
          .create({
            data: {
              dashboardId: dashboard.id,
              instrumentId: instrument.id,
              position,
              chartType: "CANDLE",
              timeframe: "T1D"
            }
          })
          .catch(() => undefined);
        position += 1;
      }
    }
    const created = await this.prisma.dashboard.findUniqueOrThrow({
      where: { id: dashboard.id },
      include: { stocks: { include: { instrument: true } } }
    });
    return mapDashboard(created);
  }

  async getDashboardById(id: string, userId: string): Promise<DashboardRecord | null> {
    const dashboard = await this.prisma.dashboard.findFirst({
      where: { id, userId },
      include: { stocks: { include: { instrument: true } } }
    });
    return dashboard ? mapDashboard(dashboard) : null;
  }

  async addDashboardStock(
    userId: string,
    dashboardId: string,
    input: CreateStockInput
  ): Promise<DashboardStockRecord> {
    const dashboard = await this.prisma.dashboard.findFirst({
      where: { id: dashboardId, userId }
    });
    if (!dashboard) throw new StoreNotFoundError("Dashboard not found");
    const instrument = await this.prisma.instrument.findUnique({
      where: { id: input.instrumentId }
    });
    if (!instrument) throw new StoreNotFoundError("Instrument not found");
    const last = await this.prisma.dashboardStock.findFirst({
      where: { dashboardId },
      orderBy: { position: "desc" }
    });
    try {
      const stock = await this.prisma.dashboardStock.create({
        data: {
          dashboardId,
          instrumentId: input.instrumentId,
          chartType: DB_CHART_TYPE[input.chartType ?? "candle"] as PrismaChartType,
          timeframe: DB_TIMEFRAME[input.timeframe ?? "1D"] as PrismaTimeframe,
          position: input.position ?? (last?.position ?? -1) + 1
        },
        include: { instrument: true }
      });
      await this.prisma.dashboard.update({
        where: { id: dashboardId },
        data: { updatedAt: new Date() }
      });
      return mapStock(stock);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new StoreConflictError("This stock is already on the dashboard");
      }
      handlePrismaError(error);
    }
  }

  async removeDashboardStock(userId: string, stockId: string): Promise<boolean> {
    const stock = await this.prisma.dashboardStock.findFirst({
      where: { id: stockId, dashboard: { userId } }
    });
    if (!stock) return false;
    await this.prisma.$transaction(async (tx) => {
      await tx.dashboardStock.delete({ where: { id: stockId } });
      const remaining = await tx.dashboardStock.findMany({
        where: { dashboardId: stock.dashboardId },
        orderBy: { position: "asc" }
      });
      for (let index = 0; index < remaining.length; index += 1) {
        const item = remaining[index];
        if (item && item.position !== index) {
          await tx.dashboardStock.update({
            where: { id: item.id },
            data: { position: index }
          });
        }
      }
      await tx.dashboard.update({
        where: { id: stock.dashboardId },
        data: { updatedAt: new Date() }
      });
    });
    return true;
  }

  async updateDashboardStock(
    userId: string,
    stockId: string,
    input: UpdateStockInput
  ): Promise<DashboardStockRecord | null> {
    const stock = await this.prisma.dashboardStock.findFirst({
      where: { id: stockId, dashboard: { userId } }
    });
    if (!stock) return null;
    const updated = await this.prisma.dashboardStock.update({
      where: { id: stockId },
      data: {
        ...(input.chartType !== undefined
          ? { chartType: DB_CHART_TYPE[input.chartType] as PrismaChartType }
          : {}),
        ...(input.timeframe !== undefined
          ? { timeframe: DB_TIMEFRAME[input.timeframe] as PrismaTimeframe }
          : {}),
        ...(input.position !== undefined ? { position: input.position } : {})
      },
      include: { instrument: true }
    });
    return mapStock(updated);
  }

  async updateDashboardLayout(
    userId: string,
    dashboardId: string,
    layout: DashboardLayout
  ): Promise<DashboardRecord | null> {
    const dashboard = await this.prisma.dashboard.findFirst({
      where: { id: dashboardId, userId },
      include: { stocks: true }
    });
    if (!dashboard) return null;
    const validIds = new Set(dashboard.stocks.map((stock) => stock.id));
    let order = layout.order?.filter((id) => validIds.has(id));
    if (order) {
      for (const id of validIds) {
        if (!order.includes(id)) order.push(id);
      }
      await this.prisma.$transaction(
        order.map((id, index) =>
          this.prisma.dashboardStock.update({
            where: { id },
            data: { position: index }
          })
        )
      );
    }
    await this.prisma.dashboard.update({
      where: { id: dashboardId },
      data: { layoutConfiguration: { ...layout, ...(order ? { order } : {}) } }
    });
    return this.getDashboardById(dashboardId, userId);
  }

  async listWatchlists(userId: string): Promise<WatchlistRecord[]> {
    const watchlists = await this.prisma.watchlist.findMany({
      where: { userId },
      include: { stocks: { include: { instrument: true } } },
      orderBy: { createdAt: "asc" }
    });
    return watchlists.map(mapWatchlist);
  }

  async createWatchlist(
    userId: string,
    name: string,
    instrumentIds: string[]
  ): Promise<WatchlistRecord> {
    try {
      const watchlist = await this.prisma.watchlist.create({
        data: {
          userId,
          name: name.trim(),
          stocks: {
            create: [...new Set(instrumentIds)].map((instrumentId) => ({ instrumentId }))
          }
        },
        include: { stocks: { include: { instrument: true } } }
      });
      return mapWatchlist(watchlist);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new StoreConflictError("A watchlist with this name already exists");
      }
      handlePrismaError(error);
    }
  }

  async deleteWatchlist(userId: string, watchlistId: string): Promise<boolean> {
    const result = await this.prisma.watchlist.deleteMany({
      where: { id: watchlistId, userId }
    });
    return result.count > 0;
  }

  async getChartPreference(userId: string): Promise<ChartPreferenceRecord | null> {
    const preference = await this.prisma.chartPreference.findUnique({ where: { userId } });
    return preference
      ? {
          id: preference.id,
          userId: preference.userId,
          chartConfiguration: (preference.chartConfiguration ?? {}) as Record<string, unknown>
        }
      : null;
  }

  async upsertChartPreference(
    userId: string,
    configuration: Record<string, unknown>
  ): Promise<ChartPreferenceRecord> {
    const preference = await this.prisma.chartPreference.upsert({
      where: { userId },
      create: { userId, chartConfiguration: configuration as Prisma.InputJsonValue },
      update: { chartConfiguration: configuration as Prisma.InputJsonValue }
    });
    return {
      id: preference.id,
      userId: preference.userId,
      chartConfiguration: (preference.chartConfiguration ?? {}) as Record<string, unknown>
    };
  }

  async countDashboardStocks(userId: string): Promise<number> {
    return this.prisma.dashboardStock.count({ where: { dashboard: { userId } } });
  }
}
