import { EventEmitter } from "node:events";
import Redis from "ioredis";
import type {
  ConnectionStatus,
  MarketStatusInfo,
  ProviderTick
} from "../domain/types.js";
import { logger } from "../logger.js";

export type MarketBusEvent =
  | { type: "tick"; data: ProviderTick }
  | { type: "connection"; data: ConnectionStatus }
  | { type: "marketStatus"; data: MarketStatusInfo };

export type MarketBusHandler = (event: MarketBusEvent) => void;

export interface MarketEventBus {
  publish(event: MarketBusEvent): void;
  subscribe(handler: MarketBusHandler): () => void;
  close(): Promise<void>;
}

export class LocalEventBus implements MarketEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  publish(event: MarketBusEvent): void {
    this.emitter.emit("event", event);
  }

  subscribe(handler: MarketBusHandler): () => void {
    this.emitter.on("event", handler);
    return () => this.emitter.off("event", handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export class RedisMarketBus implements MarketEventBus {
  private readonly emitter = new EventEmitter();
  private readonly channel: string;

  constructor(
    private readonly publisher: Redis,
    private readonly subscriber: Redis,
    channel = "tickerdeck:market-events"
  ) {
    this.channel = channel;
    this.emitter.setMaxListeners(100);
    this.subscriber.on("message", (_channel, message) => {
      try {
        const event = JSON.parse(message) as MarketBusEvent;
        this.emitter.emit("event", event);
      } catch (error) {
        logger.warn({ err: error }, "Invalid Redis market event");
      }
    });
    void this.subscriber.subscribe(this.channel).catch((error) => {
      logger.warn({ err: error }, "Redis market event subscribe failed");
    });
  }

  publish(event: MarketBusEvent): void {
    void this.publisher
      .publish(this.channel, JSON.stringify(event))
      .catch((error) => logger.warn({ err: error }, "Redis market event publish failed"));
  }

  subscribe(handler: MarketBusHandler): () => void {
    this.emitter.on("event", handler);
    return () => this.emitter.off("event", handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
    await Promise.allSettled([this.publisher.quit(), this.subscriber.quit()]);
  }
}

export async function createMarketBus(redisUrl?: string): Promise<MarketEventBus> {
  if (!redisUrl) return new LocalEventBus();
  const publisher = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2500
  });
  const subscriber = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2500
  });
  publisher.on("error", (error) =>
    logger.warn({ message: error.message }, "Redis event publisher error")
  );
  subscriber.on("error", (error) =>
    logger.warn({ message: error.message }, "Redis event subscriber error")
  );
  try {
    await Promise.all([publisher.connect(), subscriber.connect()]);
    await publisher.ping();
    logger.info("Redis market event bus connected");
    return new RedisMarketBus(publisher, subscriber);
  } catch (error) {
    logger.warn({ err: error }, "Redis unavailable; using in-process market event bus");
    publisher.disconnect();
    subscriber.disconnect();
    return new LocalEventBus();
  }
}
