import type { AppContext } from "../context.js";
import type { Exchange, InstrumentRef, ProviderId } from "../domain/types.js";
import type { InstrumentRecord } from "../store/types.js";
import { NotFoundError, ProviderError } from "../utils/errors.js";

export async function resolveInstrument(
  ctx: AppContext,
  symbol: string,
  exchange?: Exchange
): Promise<InstrumentRecord> {
  const effectiveExchange: Exchange = exchange ?? "NSE";
  const stored = await ctx.store.getInstrumentBySymbol(symbol, effectiveExchange);
  if (stored && stored.provider === ctx.config.provider) return stored;

  try {
    const ref = await ctx.service.provider.resolveInstrument(symbol, effectiveExchange);
    if (!ref) throw new NotFoundError(`Instrument ${symbol} was not found`);
    const records = await ctx.store.upsertInstruments([ref]);
    const record = records[0];
    if (!record) throw new NotFoundError(`Instrument ${symbol} could not be saved`);
    return record;
  } catch (error) {
    if (stored) return stored;
    if (error instanceof NotFoundError) throw error;
    throw new ProviderError(
      `Could not resolve ${symbol} with the ${ctx.config.provider} market data provider`
    );
  }
}

export function toInstrumentRef(record: InstrumentRecord): InstrumentRef {
  return {
    symbol: record.symbol,
    companyName: record.companyName,
    exchange: record.exchange,
    provider: record.provider as ProviderId,
    providerInstrumentId: record.providerInstrumentId,
    instrumentType: record.instrumentType,
    ...(record.isin ? { isin: record.isin } : {})
  };
}

export function toApiInstrument(record: InstrumentRecord) {
  return {
    id: record.id,
    symbol: record.symbol,
    companyName: record.companyName,
    exchange: record.exchange,
    provider: record.provider,
    providerInstrumentId: record.providerInstrumentId,
    instrumentType: record.instrumentType,
    ...(record.isin ? { isin: record.isin } : {})
  };
}

export function toApiStock(stock: {
  id: string;
  dashboardId: string;
  chartType: string;
  timeframe: string;
  position: number;
  instrument: InstrumentRecord;
}) {
  return {
    id: stock.id,
    chartType: stock.chartType,
    timeframe: stock.timeframe,
    position: stock.position,
    instrument: toApiInstrument(stock.instrument)
  };
}

export function toApiUser(user: { id: string; email: string; createdAt: string }) {
  return { id: user.id, email: user.email, createdAt: user.createdAt };
}
