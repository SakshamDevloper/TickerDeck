import type { AppConfig } from "../config.js";
import { logger } from "../logger.js";
import { JsonFileStore } from "./json-file-store.js";
import type { Store } from "./types.js";

export async function createStore(config: AppConfig): Promise<Store> {
  if (config.databaseUrl) {
    const { PrismaStore } = await import("./prisma-store.js");
    const store = new PrismaStore(config.databaseUrl);
    await store.init();
    logger.info("PostgreSQL/Prisma data store connected");
    return store;
  }
  const store = new JsonFileStore(config.dataDir);
  await store.init();
  logger.warn(
    { file: `${config.dataDir}/store.json` },
    "DATABASE_URL is not set; using the file-backed development store. Set DATABASE_URL for PostgreSQL."
  );
  return store;
}
