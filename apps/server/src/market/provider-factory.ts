import type { AppConfig } from "../config.js";
import type { MarketDataProvider } from "../domain/types.js";
import { DemoProvider } from "./demo-provider.js";
import { DhanProvider } from "./dhan-provider.js";
import { UpstoxProvider } from "./upstox-provider.js";
import { YahooProvider } from "./yahoo-provider.js";

export function createProvider(config: AppConfig): MarketDataProvider {
  switch (config.provider) {
    case "demo":
      return new DemoProvider();
    case "dhan":
      if (!config.dhan.clientId || !config.dhan.accessToken) {
        throw new Error("Dhan credentials are required");
      }
      return new DhanProvider({
        clientId: config.dhan.clientId,
        accessToken: config.dhan.accessToken,
        dataDir: config.dataDir,
        holidays: config.marketHolidays
      });
    case "upstox":
      if (!config.upstox.accessToken) {
        throw new Error("Upstox access token is required");
      }
      return new UpstoxProvider({
        accessToken: config.upstox.accessToken,
        dataDir: config.dataDir,
        holidays: config.marketHolidays
      });
    case "yahoo":
      return new YahooProvider({ holidays: config.marketHolidays });
    default: {
      const exhaustive: never = config.provider;
      throw new Error(`Unsupported provider: ${String(exhaustive)}`);
    }
  }
}
