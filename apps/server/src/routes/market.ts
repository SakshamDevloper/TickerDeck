import { Router, type RequestHandler } from "express";
import type { AppContext } from "../context.js";
import {
  TIMEFRAMES,
  TIMEFRAME_DEFAULT_INTERVAL,
  TIMEFRAME_INTERVALS
} from "../domain/types.js";
import { asyncHandler } from "../utils/async-handler.js";
import { UnauthorizedError } from "../utils/errors.js";

export function createMarketRouter(ctx: AppContext, requireAuth: RequestHandler): Router {
  const router = Router();

  const statusHandler = asyncHandler(async (_req, res) => {
    const status = await ctx.service.getMarketStatus().catch(() => null);
    res.json({ marketStatus: status, serverTime: Date.now() });
  });
  const configHandler = asyncHandler(async (_req, res) => {
      const status = await ctx.service.getMarketStatus().catch(() => null);
      const provider = ctx.service.provider;
      res.json({
        provider: provider.id,
        mode: provider.mode,
        demo: provider.mode === "demo",
        demoWarning:
          provider.mode === "demo"
            ? "Simulated market data. Prices are generated for demonstration and are not real."
            : null,
        timezone: ctx.config.marketTimezone,
        maxDashboardStocks: ctx.config.maxDashboardStocks,
        tickBroadcastMs: ctx.config.tickBroadcastMs,
        staleQuoteMs: ctx.config.staleQuoteMs,
        timeframes: TIMEFRAMES.map((timeframe) => ({
          id: timeframe,
          defaultInterval: TIMEFRAME_DEFAULT_INTERVAL[timeframe],
          intervals: TIMEFRAME_INTERVALS[timeframe]
        })),
        capabilities: provider.capabilities,
        marketStatus: status,
        serverTime: Date.now()
      });
    });

  router.get("/status", statusHandler);
  router.get("/market/status", statusHandler);

  router.get("/config", configHandler);
  router.get("/market/config", configHandler);

  router.get("/health", (_req, res) => {
    const providerState = ctx.service.provider.connectionState;
    res.json({
      status: providerState === "error" ? "degraded" : "ok",
      time: new Date().toISOString(),
      provider: ctx.service.provider.id,
      mode: ctx.service.provider.mode,
      providerState,
      store: ctx.storeKind
    });
  });

  router.get(
    "/metrics",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      res.json(ctx.service.getMetrics());
    })
  );

  return router;
}
