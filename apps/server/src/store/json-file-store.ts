import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { logger } from "../logger.js";
import { MemoryStore } from "./memory-store.js";
import type {
  ChartPreferenceRecord,
  DashboardRecord,
  DashboardStockRecord,
  InstrumentRecord,
  UserRecord,
  WatchlistRecord,
  WatchlistStockRecord
} from "./types.js";

interface SerializedState {
  version: 1;
  users: UserRecord[];
  instruments: InstrumentRecord[];
  dashboards: Array<Omit<DashboardRecord, "stocks"> & { stockIds: string[] }>;
  stocks: Array<Omit<DashboardStockRecord, "instrument">>;
  watchlists: Array<Omit<WatchlistRecord, "stocks"> & { stockIds: string[] }>;
  watchlistStocks: Array<
    WatchlistStockRecord & { watchlistId: string; instrumentId: string }
  >;
  preferences: ChartPreferenceRecord[];
}

export class JsonFileStore extends MemoryStore {
  private readonly filePath: string;
  private saveTimer?: NodeJS.Timeout;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    super();
    this.filePath = resolve(dataDir, "store.json");
  }

  override async init(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as SerializedState;
      if (parsed.version !== 1) throw new Error("Unsupported store version");
      this.hydrate({
        users: new Map(parsed.users.map((item) => [item.id, item])),
        instruments: new Map(parsed.instruments.map((item) => [item.id, item])),
        dashboards: new Map(parsed.dashboards.map((item) => [item.id, item])),
        stocks: new Map(parsed.stocks.map((item) => [item.id, item])),
        watchlists: new Map(parsed.watchlists.map((item) => [item.id, item])),
        watchlistStocks: new Map(parsed.watchlistStocks.map((item) => [item.id, item])),
        preferences: new Map(parsed.preferences.map((item) => [item.userId, item]))
      });
      logger.info({ file: this.filePath }, "Loaded local JSON data store");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        logger.warn({ err: error }, "Could not load local JSON data store; starting fresh");
      }
    }
  }

  override async close(): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    await this.flush();
  }

  protected override changed(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.flush();
    }, 250);
    this.saveTimer.unref?.();
  }

  async flush(): Promise<void> {
    const state = this.snapshot();
    const serialized: SerializedState = {
      version: 1,
      users: [...state.users.values()],
      instruments: [...state.instruments.values()],
      dashboards: [...state.dashboards.values()],
      stocks: [...state.stocks.values()],
      watchlists: [...state.watchlists.values()],
      watchlistStocks: [...state.watchlistStocks.values()],
      preferences: [...state.preferences.values()]
    };
    const payload = JSON.stringify(serialized, null, 2);
    this.writeChain = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        const temp = `${this.filePath}.tmp`;
        await mkdir(dirname(this.filePath), { recursive: true });
        await writeFile(temp, payload, "utf8");
        try {
          await rename(temp, this.filePath);
        } catch {
          await unlink(this.filePath).catch(() => undefined);
          await rename(temp, this.filePath);
        }
      })
      .catch((error) => {
        logger.warn({ err: error }, "Failed to persist local JSON data store");
      });
    await this.writeChain;
  }
}
