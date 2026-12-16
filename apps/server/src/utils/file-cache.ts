import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface FileCacheEnvelope<T> {
  savedAt: number;
  data: T;
}

export async function readFileCache<T>(
  dataDir: string,
  name: string,
  ttlMs: number
): Promise<{ data: T; stale: boolean } | null> {
  const file = resolve(dataDir, "cache", name);
  try {
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as FileCacheEnvelope<T>;
    if (!parsed || typeof parsed.savedAt !== "number") return null;
    return { data: parsed.data, stale: Date.now() - parsed.savedAt > ttlMs };
  } catch {
    return null;
  }
}

export async function writeFileCache<T>(
  dataDir: string,
  name: string,
  data: T
): Promise<void> {
  const file = resolve(dataDir, "cache", name);
  await mkdir(dirname(file), { recursive: true });
  const envelope: FileCacheEnvelope<T> = { savedAt: Date.now(), data };
  await writeFile(file, JSON.stringify(envelope), "utf8");
}

export function safeCacheName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}
