import { Router, type RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { asyncHandler } from "../utils/async-handler.js";
import { NotFoundError } from "../utils/errors.js";
import { resolveInstrument, toApiInstrument, toInstrumentRef } from "./instrument-resolver.js";
import {
  historyQuerySchema,
  quoteQuerySchema,
  searchQuerySchema,
  symbolParamSchema
} from "./schemas.js";

export function createStocksRouter(
  ctx: AppContext,
  limiters: { search: RequestHandler; history: RequestHandler }
): Router {
  const router = Router();

  router.get(
    "/search",
    limiters.search,
    asyncHandler(async (req, res) => {
      const { q, limit } = searchQuerySchema.parse(req.query);
      let results: ReturnType<typeof toApiInstrument>[] = [];
      try {
        const refs = await ctx.service.provider.searchInstruments(q, limit);
        if (refs.length > 0) {
          const records = await ctx.store.upsertInstruments(refs);
          results = records.map(toApiInstrument);
        }
      } catch {
        // Fall back to instruments already stored locally below.
      }
      if (results.length === 0) {
        const stored = await ctx.store.searchInstruments(q, limit);
        results = stored.map(toApiInstrument);
      }
      res.json({ query: q, results });
    })
  );

  router.get(
    "/:symbol/quote",
    asyncHandler(async (req, res) => {
      const { symbol } = symbolParamSchema.parse(req.params);
      const { exchange } = quoteQuerySchema.parse(req.query);
      const instrument = await resolveInstrument(ctx, symbol, exchange);
      const quote = await ctx.service.getQuote(toInstrumentRef(instrument));
      if (!quote) throw new NotFoundError(`No quote is available for ${symbol}`);
      const marketStatus = await ctx.service.getMarketStatus().catch(() => null);
      const stale =
        ctx.config.provider !== "demo" &&
        Boolean(marketStatus?.isOpen) &&
        Date.now() - quote.receivedAt > ctx.config.staleQuoteMs;
      res.json({
        quote,
        stale,
        marketStatus,
        instrument: toApiInstrument(instrument)
      });
    })
  );

  router.get(
    "/:symbol/history",
    limiters.history,
    asyncHandler(async (req, res) => {
      const { symbol } = symbolParamSchema.parse(req.params);
      const query = historyQuerySchema.parse(req.query);
      const exchange = quoteQuerySchema.parse(req.query).exchange;
      const instrument = await resolveInstrument(ctx, symbol, exchange);
      const result = await ctx.service.getHistory(
        toInstrumentRef(instrument),
        query.timeframe,
        query.interval,
        query.extended
      );
      res.json({
        symbol: instrument.symbol,
        exchange: instrument.exchange,
        timeframe: query.timeframe,
        interval: result.meta.interval,
        candles: result.candles,
        meta: result.meta
      });
    })
  );

  return router;
}
