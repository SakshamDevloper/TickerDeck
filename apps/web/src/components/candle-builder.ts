import type { ChartCandle } from "./CandlestickChart";

export function buildSeedCandles(
  lastPrice: number,
  count = 30,
  bucketMs = 60_000
): ChartCandle[] {
  const safePrice = Number.isFinite(lastPrice) && lastPrice > 0 ? lastPrice : 100;
  const endTime = Math.floor(Date.now() / bucketMs) * bucketMs;
  const reversed: ChartCandle[] = [];
  let close = safePrice;

  for (let i = 0; i < count; i += 1) {
    const open = close * (1 + (Math.random() - 0.5) * 0.008);
    const wick = close * (0.001 + Math.random() * 0.002);
    reversed.push({
      time: endTime - i * bucketMs,
      open,
      high: Math.max(open, close) + wick * Math.random(),
      low: Math.min(open, close) - wick * Math.random(),
      close
    });
    close = open;
  }

  return reversed.reverse();
}

export function isStaleJump(price: number, reference: number | undefined): boolean {
  if (reference === undefined || !Number.isFinite(reference) || reference <= 0) return false;
  return Math.abs(price - reference) / reference > 0.1;
}
