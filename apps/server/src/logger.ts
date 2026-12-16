import pino from "pino";
import { getConfig } from "./config.js";

const config = getConfig();

export const logger = pino({
  level: config.logLevel,
  base: { service: "tickerdeck-server", env: config.nodeEnv },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers['set-cookie']",
      "*.accessToken",
      "*.access_token",
      "*.token",
      "*.password",
      "*.passwordHash",
      "*.clientSecret",
      "*.JWT_SECRET",
      "config.dhan.accessToken",
      "config.upstox.accessToken"
    ],
    censor: "[REDACTED]"
  }
});

export type Logger = typeof logger;
