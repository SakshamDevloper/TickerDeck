import { z } from "zod";
import { CHART_TYPES, EXCHANGES, TIMEFRAMES } from "../domain/types.js";

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z.string().min(8).max(128);
export const symbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9&._-]{1,30}$/, "Invalid symbol");

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128)
});

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(60),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

export const quoteQuerySchema = z.object({
  exchange: z.enum(EXCHANGES).optional()
});

export const historyQuerySchema = z.object({
  timeframe: z.enum(TIMEFRAMES).default("1D"),
  interval: z
    .enum(["1m", "5m", "15m", "30m", "1h", "1d", "1w"])
    .optional(),
  extended: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value === "true" || value === "1")
});

export const addStockSchema = z.object({
  symbol: symbolSchema,
  exchange: z.enum(EXCHANGES).optional(),
  chartType: z.enum(CHART_TYPES).default("candle"),
  timeframe: z.enum(TIMEFRAMES).default("1D")
});

export const updateStockSchema = z
  .object({
    chartType: z.enum(CHART_TYPES).optional(),
    timeframe: z.enum(TIMEFRAMES).optional(),
    position: z.number().int().min(0).max(1000).optional()
  })
  .refine((value) => Object.keys(value).length > 0, "At least one field is required");

export const layoutSchema = z.object({
  layout: z.object({
    columns: z.union([z.literal("auto"), z.number().int().min(1).max(6)]).optional(),
    order: z.array(z.string().min(1).max(64)).max(500).optional(),
    expandedId: z.string().min(1).max(64).nullable().optional()
  })
});

export const createWatchlistSchema = z.object({
  name: z.string().trim().min(1).max(60),
  symbols: z
    .array(
      z.object({
        symbol: symbolSchema,
        exchange: z.enum(EXCHANGES).optional()
      })
    )
    .max(100)
    .default([])
});

export const idParamSchema = z.object({
  id: z.string().min(1).max(64)
});

export const symbolParamSchema = z.object({
  symbol: symbolSchema
});
