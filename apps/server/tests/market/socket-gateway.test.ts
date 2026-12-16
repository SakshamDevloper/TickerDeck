import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { AddressInfo } from "node:net";
import { io } from "socket.io-client";
import { createApp } from "../../src/app.js";
import { MemoryStore } from "../../src/store/memory-store.js";
import { DemoProvider } from "../../src/market/demo-provider.js";
import { MarketDataService } from "../../src/market/market-data-service.js";
import { MemoryCache } from "../../src/cache/cache.js";
import { LocalEventBus } from "../../src/realtime/bus.js";
import { createSocketGateway } from "../../src/realtime/socket.js";
import { hashPassword, signAuthToken } from "../../src/auth/auth.js";
import type { AppConfig } from "../../src/config.js";
import type { Socket } from "socket.io-client";

const config = {
  nodeEnv: "development",
  isProduction: false,
  port: 0,
  frontendOrigins: [],
  logLevel: "info",
  jwtSecret: "test-secret-test-secret-test-secret-32chars",
  provider: "demo",
  allowDemoInProduction: false,
  dhan: { clientId: undefined, accessToken: undefined },
  upstox: { accessToken: undefined },
  marketHolidays: [],
  marketTimezone: "Asia/Kolkata",
  tickBroadcastMs: 1000,
  staleQuoteMs: 45000,
  maxDashboardStocks: 120,
  seedDashboardSymbols: [],
  dataDir: "./data",
  sentryDsn: undefined,
  sentryEnvironment: undefined
} as unknown as AppConfig;

describe("SocketGateway", () => {
  let store: MemoryStore;
  let service: MarketDataService;
  let cache: MemoryCache;
  let bus: LocalEventBus;
  let app: ReturnType<typeof createApp>;
  let httpServer: http.Server;
  let gateway: ReturnType<typeof createSocketGateway>;
  let client: Socket;
  let token: string;

  beforeAll(async () => {
    store = new MemoryStore();
    await store.init();
    const provider = new DemoProvider();
    cache = new MemoryCache();
    bus = new LocalEventBus();
    service = new MarketDataService({ provider, cache, bus, config });
    await service.initialize();
    app = createApp({ config, store, service, cache, bus, seedSymbols: [], storeKind: "json" });
    httpServer = http.createServer(app);
    gateway = createSocketGateway(httpServer, {
      config,
      store,
      service,
      cache,
      bus,
      seedSymbols: [],
      storeKind: "json"
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const address = httpServer.address() as AddressInfo;
    const passwordHash = await hashPassword("demo1234");
    let user = await store.findUserByEmail("demo@tickerdeck.local");
    if (!user) user = await store.createUser("demo@tickerdeck.local", passwordHash);
    token = signAuthToken(user, config);
    client = io(`http://127.0.0.1:${address.port}`, {
      auth: { token },
      transports: ["websocket"]
    });
    await new Promise<void>((resolve, reject) => {
      client.once("connect", () => resolve());
      client.once("connect_error", (error: Error) => reject(error));
    });
  });

  afterAll(async () => {
    client.disconnect();
    await Promise.race([
      gateway.close(),
      new Promise<void>((resolve) => setTimeout(() => resolve(), 4000))
    ]);
    await service.shutdown();
    await bus.close();
    await cache.close();
    await store.close();
  });

  it("rejects sockets without a valid auth token", async () => {
    const unauthenticated = io(`http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`, {
      transports: ["websocket"]
    });
    const failure = new Promise<void>((resolve) => {
      unauthenticated.once("connect_error", (error: Error) => resolve());
      setTimeout(() => {
        unauthenticated.disconnect();
        resolve();
      }, 3000);
    });
    await failure;
    unauthenticated.disconnect();
  });

  it("subscribes to an instrument and streams live quote updates", async () => {
    const subscribedPromise = new Promise<Record<string, unknown>>((resolve) => {
      client.once("stock:subscribed", (payload: Record<string, unknown>) => resolve(payload));
    });
    const updatePromise = new Promise<Record<string, unknown>>((resolve) => {
      client.once("stock:update", (quote: Record<string, unknown>) => resolve(quote));
    });
    const ack = await new Promise<Record<string, unknown>>((resolve) => {
      client.emit("stock:subscribe", { instruments: [{ symbol: "RELIANCE" }] }, resolve);
    });

    const payload = await subscribedPromise;
    const quote = await updatePromise;

    expect(ack["ok"]).toBe(true);
    expect((payload["instruments"] as Array<Record<string, unknown>>).length).toBe(1);
    expect((payload["quotes"] as Array<Record<string, unknown>>).length).toBe(1);
    expect(quote["symbol"]).toBe("RELIANCE");
    expect(quote["mode"]).toBe("demo");
  });

  it("unsubscribes from an instrument", async () => {
    const ack = await new Promise<Record<string, unknown>>((resolve) => {
      client.emit("stock:unsubscribe", { keys: ["DEMO:NSE:RELIANCE"] }, resolve);
    });
    expect(ack["ok"]).toBe(true);
    expect((ack["removed"] as string[]).length).toBe(1);
  });
});
