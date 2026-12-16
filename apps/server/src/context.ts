import type { AppConfig } from "./config.js";
import type { CacheStore } from "./cache/cache.js";
import type { MarketDataService } from "./market/market-data-service.js";
import type { MarketEventBus } from "./realtime/bus.js";
import type { Store } from "./store/types.js";

export interface AppContext {
  config: AppConfig;
  store: Store;
  service: MarketDataService;
  cache: CacheStore;
  bus: MarketEventBus;
  seedSymbols: string[];
  storeKind: "postgres" | "json";
  captureError?: (error: unknown) => void;
}
