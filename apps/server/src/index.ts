import { createServer } from "node:http";
import { getConfig } from "./config.js";
import { logger } from "./logger.js";
import { createStore } from "./store/index.js";
import { createProvider } from "./market/provider-factory.js";
import { createCache } from "./cache/cache.js";
import { createMarketBus } from "./realtime/bus.js";
import { MarketDataService } from "./market/market-data-service.js";
import { DEMO_INSTRUMENTS } from "./market/catalog.js";
import { createApp } from "./app.js";
import { createSocketGateway } from "./realtime/socket.js";

async function main(): Promise<void> {
  const config = getConfig();
  let captureError: ((error: unknown) => void) | undefined;

  if (config.sentryDsn) {
    try {
      const Sentry = await import("@sentry/node");
      Sentry.init({
        dsn: config.sentryDsn,
        environment: config.sentryEnvironment,
        tracesSampleRate: 0.1
      });
      captureError = (error) => {
        Sentry.captureException(error);
      };
      logger.info("Sentry error reporting enabled");
    } catch (error) {
      logger.warn({ err: error }, "Could not initialize Sentry");
    }
  }

  const store = await createStore(config);
  const storeKind = config.databaseUrl ? "postgres" : "json";

  if (config.provider === "demo") {
    await store.upsertInstruments(DEMO_INSTRUMENTS);
  }

  const provider = createProvider(config);
  const cache = await createCache(config.redisUrl);
  const bus = await createMarketBus(config.redisUrl);
  const service = new MarketDataService({ provider, cache, bus, config });

  await service.initialize();

  const app = createApp({
    config,
    store,
    service,
    cache,
    bus,
    seedSymbols: config.provider === "demo" ? config.seedDashboardSymbols : [],
    storeKind,
    captureError
  });

  const httpServer = createServer(app);
  httpServer.headersTimeout = 20_000;
  httpServer.requestTimeout = 30_000;
  httpServer.keepAliveTimeout = 65_000;

  const gateway = createSocketGateway(httpServer, {
    config,
    store,
    service,
    cache,
    bus,
    seedSymbols: config.provider === "demo" ? config.seedDashboardSymbols : [],
    storeKind,
    captureError
  });

  httpServer.on("error", (error) => {
    logger.error({ err: error }, "HTTP server error");
    process.exitCode = 1;
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.port, "0.0.0.0", () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  logger.info(
    {
      port: config.port,
      provider: provider.id,
      mode: provider.mode,
      store: storeKind,
      redis: Boolean(config.redisUrl),
      demo: provider.mode === "demo"
    },
    provider.mode === "demo"
      ? "TickerDeck server started with SIMULATED demo market data"
      : "TickerDeck server started"
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down");
    const timeout = setTimeout(() => {
      logger.warn("Graceful shutdown timed out; exiting");
      process.exit(1);
    }, 12_000);
    timeout.unref();
    try {
      await gateway.close();
      await service.shutdown();
      await bus.close();
      await cache.close();
      await store.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      clearTimeout(timeout);
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, "Error during shutdown");
      clearTimeout(timeout);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection");
    captureError?.(reason);
  });
  process.on("uncaughtException", (error) => {
    logger.error({ err: error }, "Uncaught exception");
    captureError?.(error);
    void shutdown("uncaughtException");
  });
}

main().catch((error) => {
  logger.error({ err: error }, "Server failed to start");
  process.exit(1);
});
