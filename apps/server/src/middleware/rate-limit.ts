import rateLimit from "express-rate-limit";
import type { RequestHandler } from "express";
import type { AppConfig } from "../config.js";

export function createRateLimiter(
  config: AppConfig,
  options: { windowMs: number; limit: number; message: string }
): RequestHandler {
  if (config.nodeEnv === "test") {
    return (_req, _res, next) => next();
  }
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: options.message
        }
      });
    }
  });
}
