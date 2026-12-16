import type { Candle, ChartInterval } from "../domain/types.js";
import { INTERVAL_SECONDS } from "../domain/types.js";
import {
  istDateKey,
  istMidnightForDateKey,
  istSessionStartMs,
  istWeekStartMs
} from "../time/ist.js";

const RANK: ChartInterval[] = ["1m", "5m", "15m", "30m", "1h", "1d", "1w"];

export function chooseBaseInterval(
  requested: ChartInterval,
  directIntervals: ChartInterval[]
): ChartInterval {
  if (directIntervals.includes(requested)) return requested;
  const targetIndex = RANK.indexOf(requested);
  for (let i = targetIndex - 1; i >= 0; i -= 1) {
    const candidate = RANK[i];
    if (!candidate || !directIntervals.includes(candidate)) continue;
    if (canAggregate(candidate, requested)) return candidate;
  }
  throw new Error(
    `Provider cannot provide ${requested} directly and no supported base interval can be aggregated`
  );
}

export function canAggregate(base: ChartInterval, target: ChartInterval): boolean {
  const baseIndex = RANK.indexOf(base);
  const targetIndex = RANK.indexOf(target);
  if (baseIndex < 0 || targetIndex < 0 || baseIndex >= targetIndex) return false;
  if (target === "1w") return base === "1d";
  if (target === "1d") return ["1m", "5m", "15m", "30m", "1h"].includes(base);
  if (target === "30m") return ["1m", "5m", "15m"].includes(base);
  if (target === "1h") return ["1m", "5m", "15m", "30m"].includes(base);
  return false;
}

export function normalizeCandles(candles: Candle[], nowMs = Date.now()): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const candle of candles) {
    if (!Number.isFinite(candle.time) || candle.time <= 0) continue;
    if (candle.time * 1000 > nowMs + 60 * 60 * 1000) continue;
    if (
      !Number.isFinite(candle.open) ||
      !Number.isFinite(candle.high) ||
      !Number.isFinite(candle.low) ||
      !Number.isFinite(candle.close)
    ) {
      continue;
    }
    if (candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0) continue;
    const high = Math.max(candle.high, candle.open, candle.close, candle.low);
    const low = Math.min(candle.low, candle.open, candle.close, candle.high);
    const volume = Number.isFinite(candle.volume) && candle.volume >= 0 ? candle.volume : 0;
    const normalized: Candle = {
      time: Math.floor(candle.time),
      open: candle.open,
      high,
      low,
      close: candle.close,
      volume
    };
    if (candle.openInterest !== undefined && Number.isFinite(candle.openInterest)) {
      normalized.openInterest = candle.openInterest;
    }
    byTime.set(normalized.time, normalized);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function candleBucketStart(timeSec: number, interval: ChartInterval): number {
  if (interval === "1d") {
    return Math.floor(istMidnightForDateKey(istDateKey(timeSec * 1000)) / 1000);
  }
  if (interval === "1w") {
    return Math.floor(istWeekStartMs(timeSec * 1000) / 1000);
  }
  const ms = timeSec * 1000;
  const sessionStart = istSessionStartMs(ms);
  const step = INTERVAL_SECONDS[interval] * 1000;
  const offset = Math.max(0, ms - sessionStart);
  return Math.floor((sessionStart + Math.floor(offset / step) * step) / 1000);
}

export function aggregateCandles(
  input: Candle[],
  baseInterval: ChartInterval,
  targetInterval: ChartInterval
): Candle[] {
  const sorted = normalizeCandles(input);
  if (baseInterval === targetInterval) return sorted;
  if (!canAggregate(baseInterval, targetInterval)) {
    throw new Error(`Cannot aggregate ${baseInterval} candles into ${targetInterval}`);
  }

  const grouped = new Map<number, Candle>();
  for (const candle of sorted) {
    const bucket = candleBucketStart(candle.time, targetInterval);
    const existing = grouped.get(bucket);
    if (!existing) {
      grouped.set(bucket, {
        time: bucket,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        ...(candle.openInterest !== undefined ? { openInterest: candle.openInterest } : {})
      });
    } else {
      existing.high = Math.max(existing.high, candle.high);
      existing.low = Math.min(existing.low, candle.low);
      existing.close = candle.close;
      existing.volume += candle.volume;
      if (candle.openInterest !== undefined) existing.openInterest = candle.openInterest;
    }
  }
  return [...grouped.values()].sort((a, b) => a.time - b.time);
}

export function dedupeAndSortCandles(candles: Candle[]): Candle[] {
  return normalizeCandles(candles);
}
