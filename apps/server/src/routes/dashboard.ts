import { Router } from "express";
import type { AppContext } from "../context.js";
import type { DashboardRecord } from "../store/types.js";
import { asyncHandler } from "../utils/async-handler.js";
import { ConflictError, NotFoundError, UnauthorizedError } from "../utils/errors.js";
import { resolveInstrument, toApiStock } from "./instrument-resolver.js";
import {
  addStockSchema,
  idParamSchema,
  layoutSchema,
  updateStockSchema
} from "./schemas.js";

function serializeDashboard(dashboard: DashboardRecord) {
  return {
    dashboard: {
      id: dashboard.id,
      name: dashboard.dashboardName,
      layout: dashboard.layoutConfiguration,
      createdAt: dashboard.createdAt,
      updatedAt: dashboard.updatedAt
    },
    stocks: dashboard.stocks.map(toApiStock)
  };
}

export function createDashboardRouter(ctx: AppContext): Router {
  const router = Router();

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const dashboard = await ctx.store.getOrCreateDashboard(req.user.id, ctx.seedSymbols);
      res.json(serializeDashboard(dashboard));
    })
  );

  router.post(
    "/stocks",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const body = addStockSchema.parse(req.body);
      const instrument = await resolveInstrument(ctx, body.symbol, body.exchange);
      const dashboard = await ctx.store.getOrCreateDashboard(req.user.id, ctx.seedSymbols);

      if (dashboard.stocks.length >= ctx.config.maxDashboardStocks) {
        throw new ConflictError(
          `This dashboard already has the maximum of ${ctx.config.maxDashboardStocks} charts`
        );
      }
      if (dashboard.stocks.some((stock) => stock.instrument.id === instrument.id)) {
        throw new ConflictError(`${instrument.symbol} is already on your dashboard`);
      }

      const stock = await ctx.store.addDashboardStock(req.user.id, dashboard.id, {
        instrumentId: instrument.id,
        chartType: body.chartType,
        timeframe: body.timeframe,
        position: dashboard.stocks.length
      });
      res.status(201).json({ stock: toApiStock(stock) });
    })
  );

  router.delete(
    "/stocks/:id",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const { id } = idParamSchema.parse(req.params);
      const removed = await ctx.store.removeDashboardStock(req.user.id, id);
      if (!removed) throw new NotFoundError("Chart not found");
      res.status(204).end();
    })
  );

  router.put(
    "/stocks/:id",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const { id } = idParamSchema.parse(req.params);
      const input = updateStockSchema.parse(req.body);
      const stock = await ctx.store.updateDashboardStock(req.user.id, id, input);
      if (!stock) throw new NotFoundError("Chart not found");
      res.json({ stock: toApiStock(stock) });
    })
  );

  router.put(
    "/layout",
    asyncHandler(async (req, res) => {
      if (!req.user) throw new UnauthorizedError();
      const { layout } = layoutSchema.parse(req.body);
      const dashboard = await ctx.store.getOrCreateDashboard(req.user.id, ctx.seedSymbols);
      const stockIds = new Set(dashboard.stocks.map((stock) => stock.id));

      if (layout.order) {
        if (new Set(layout.order).size !== layout.order.length) {
          throw new ConflictError("Layout order contains duplicate chart ids");
        }
        const unknown = layout.order.find((id) => !stockIds.has(id));
        if (unknown) throw new NotFoundError(`Chart ${unknown} was not found`);
      }
      if (layout.expandedId && !stockIds.has(layout.expandedId)) {
        throw new NotFoundError("The expanded chart was not found");
      }

      const updated = await ctx.store.updateDashboardLayout(
        req.user.id,
        dashboard.id,
        layout
      );
      if (!updated) throw new NotFoundError("Dashboard not found");
      res.json(serializeDashboard(updated));
    })
  );

  return router;
}
