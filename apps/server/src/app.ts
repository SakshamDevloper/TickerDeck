import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { ZodError } from "zod";
import type { AppContext } from "./context.js";
import { createAuthMiddleware } from "./auth/auth.js";
import { logger } from "./logger.js";
import { createRateLimiter } from "./middleware/rate-limit.js";
import { createAuthRouter } from "./routes/auth.js";
import { createDashboardRouter } from "./routes/dashboard.js";
import { createMarketRouter } from "./routes/market.js";
import { createStocksRouter } from "./routes/stocks.js";
import { createWatchlistsRouter } from "./routes/watchlists.js";
import { StoreConflictError, StoreNotFoundError } from "./store/types.js";
import { AppError } from "./utils/errors.js";
import { HttpError } from "./utils/http.js";

export function createApp(ctx: AppContext) {
  const app = express();
  const origins = new Set(ctx.config.frontendOrigins);
  const allowOrigin = (origin: string | undefined): boolean => {
    if (!origin) return true;
    if (origins.has("*")) return true;
    if (origins.has(origin)) return true;
    try {
      const u = new URL(origin);
      if (ctx.config.nodeEnv !== "production" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, allowOrigin(origin));
      },
      credentials: true
    })
  );
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: "64kb" }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: {
        ignore: (req) => req.url === "/api/health"
      },
      customLogLevel: (_req, res, error) => {
        if (error || res.statusCode >= 500) return "error";
        if (res.statusCode >= 400) return "warn";
        return "info";
      }
    })
  );

  const generalLimiter = createRateLimiter(ctx.config, {
    windowMs: 60_000,
    limit: 600,
    message: "Too many requests. Please slow down."
  });
  const authLimiter = createRateLimiter(ctx.config, {
    windowMs: 15 * 60_000,
    limit: 30,
    message: "Too many authentication attempts. Try again later."
  });
  const searchLimiter = createRateLimiter(ctx.config, {
    windowMs: 60_000,
    limit: 90,
    message: "Too many searches. Please wait a moment."
  });
  const historyLimiter = createRateLimiter(ctx.config, {
    windowMs: 60_000,
    limit: 300,
    message: "Too many chart history requests. Please wait a moment."
  });

  const requireAuth = createAuthMiddleware(ctx.store, ctx.config);
  const marketRouter = createMarketRouter(ctx, requireAuth);

  app.use("/api", generalLimiter);
  app.use("/api/auth", createAuthRouter(ctx, authLimiter));
  app.use("/api", marketRouter);

  app.use(
    "/api/stocks",
    createStocksRouter(ctx, { search: searchLimiter, history: historyLimiter })
  );
  app.use("/api/dashboard", requireAuth, createDashboardRouter(ctx));
  app.use("/api/watchlists", requireAuth, createWatchlistsRouter(ctx));

  const webDist = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api(\/|$))/, (_req, res) => {
      res.sendFile(resolve(webDist, "index.html"));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "The request is invalid",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message
          }))
        }
      });
      return;
    }

    if (error instanceof StoreConflictError) {
      res.status(409).json({ error: { code: "CONFLICT", message: error.message } });
      return;
    }

    if (error instanceof StoreNotFoundError) {
      res.status(404).json({ error: { code: "NOT_FOUND", message: error.message } });
      return;
    }

    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        logger.error({ err: error, code: error.code }, "Request failed");
        ctx.captureError?.(error);
      }
      res.status(error.statusCode).json({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {})
        }
      });
      return;
    }

    if (error instanceof HttpError) {
      logger.warn({ status: error.status, url: error.url }, "Upstream market data request failed");
      ctx.captureError?.(error);
      res.status(502).json({
        error: {
          code: "PROVIDER_ERROR",
          message: "The market data provider is unavailable right now"
        }
      });
      return;
    }

    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: { code: "BAD_REQUEST", message: "Invalid JSON body" } });
      return;
    }

    logger.error({ err: error }, "Unhandled request error");
    ctx.captureError?.(error);
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message:
          ctx.config.isProduction || !(error instanceof Error)
            ? "An unexpected error occurred"
            : error.message
      }
    });
  });

  return app;
}
