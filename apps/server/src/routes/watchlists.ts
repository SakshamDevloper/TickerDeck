import { Router } from "express";
import type { AppContext } from "../context.js";
import type { WatchlistRecord } from "../store/types.js";
import { asyncHandler } from "../utils/async-handler.js";
import { NotFoundError, UnauthorizedError } from "../utils/errors.js";
import { resolveInstrument, toApiInstrument } from "./instrument-resolver.js";
import { createWatchlistSchema, idParamSchema } from "./schemas.js";

function serializeWatchlist(watchlist: WatchlistRecord) {
  return {
    id: watchlist.id,
    name: watchlist.name,
    createdAt: watchlist.createdAt,
    stocks: watchlist.stocks.map((stock) => ({
      id: stock.id,
      instrument: toApiInstrument(stock.instrument)
    }))
  };
}

export function createWatchlistsRouter(ctx: AppContext): Router {
  const router = Router();

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const watchlists = await ctx.store.listWatchlists(req.user.id);
      res.json({ watchlists: watchlists.map(serializeWatchlist) });
    })
  );

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const body = createWatchlistSchema.parse(req.body);
      const instrumentIds: string[] = [];
      const seen = new Set<string>();
      for (const item of body.symbols) {
        const instrument = await resolveInstrument(ctx, item.symbol, item.exchange);
        if (!seen.has(instrument.id)) {
          seen.add(instrument.id);
          instrumentIds.push(instrument.id);
        }
      }
      const watchlist = await ctx.store.createWatchlist(req.user.id, body.name, instrumentIds);
      res.status(201).json({ watchlist: serializeWatchlist(watchlist) });
    })
  );

  router.delete(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const { id } = idParamSchema.parse(req.params);
      const removed = await ctx.store.deleteWatchlist(req.user.id, id);
      if (!removed) throw new NotFoundError("Watchlist not found");
      res.status(204).end();
    })
  );

  return router;
}
