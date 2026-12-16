import Redis from "ioredis";
import { logger } from "../logger.js";

export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  close(): Promise<void>;
}

interface MemoryEntry {
  value: unknown;
  expiresAt: number;
}

export class MemoryCache implements CacheStore {
  private readonly map = new Map<string, MemoryEntry>();

  async get<T>(key: string): Promise<T | null> {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key);
      return null;
    }
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.map.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
    if (this.map.size > 5000) {
      const now = Date.now();
      for (const [entryKey, entry] of this.map) {
        if (entry.expiresAt <= now) this.map.delete(entryKey);
      }
    }
  }

  async del(key: string): Promise<void> {
    this.map.delete(key);
  }

  async close(): Promise<void> {
    this.map.clear();
  }
}

export class RedisCache implements CacheStore {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(redis: Redis, prefix = "tickerdeck:cache:") {
    this.redis = redis;
    this.prefix = prefix;
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const value = await this.redis.get(this.prefix + key);
      return value ? (JSON.parse(value) as T) : null;
    } catch (error) {
      logger.warn({ err: error, key }, "Redis cache read failed");
      return null;
    }
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(this.prefix + key, JSON.stringify(value), "EX", ttlSeconds);
    } catch (error) {
      logger.warn({ err: error, key }, "Redis cache write failed");
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.redis.del(this.prefix + key);
    } catch (error) {
      logger.warn({ err: error, key }, "Redis cache delete failed");
    }
  }

  async close(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}

export async function createCache(redisUrl?: string): Promise<CacheStore> {
  if (!redisUrl) return new MemoryCache();
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 2500,
    retryStrategy: (times) => Math.min(times * 500, 5000)
  });
  redis.on("error", (error) => logger.warn({ message: error.message }, "Redis cache error"));
  try {
    await redis.connect();
    await redis.ping();
    logger.info("Redis cache connected");
    return new RedisCache(redis);
  } catch (error) {
    logger.warn({ err: error }, "Redis unavailable; using in-memory cache");
    redis.disconnect();
    return new MemoryCache();
  }
}
