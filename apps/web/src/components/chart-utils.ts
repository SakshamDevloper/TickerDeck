import type { ChartCandle } from "./CandlestickChart";

export const PAD = { top: 24, right: 72, bottom: 32, left: 10 };
export const VISIBLE_CANDLES = 600;
export const VOL_HEIGHT_RATIO = 0.22;

export interface ChartLayout {
  visible: ChartCandle[];
  x: (index: number) => number;
  y: (price: number) => number;
  priceAtY: (y: number) => number;
  yMin: number;
  yMax: number;
  barSpacing: number;
  bodyWidth: number;
  yTicks: Array<{ price: number; y: number }>;
  xTicks: Array<{ x: number; label: string }>;
  innerW: number;
  innerH: number;
  volH: number;
  volTop: number;
  volBottom: number;
  volY: (v: number) => number;
  volMax: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTime(ms: number): string {
  const date = new Date(ms);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function buildChartLayout(candles: ChartCandle[], width: number, height: number, showVolume = true): ChartLayout {
  const data = Array.isArray(candles) ? candles : [];
  const innerW = Math.max(1, width - PAD.left - PAD.right);
  const innerH = Math.max(1, height - PAD.top - PAD.bottom);
  const volH = showVolume ? Math.max(18, Math.floor(innerH * VOL_HEIGHT_RATIO)) : 0;
  const volBottom = PAD.top + innerH;
  const volTop = showVolume ? Math.max(PAD.top + 40, volBottom - volH) : volBottom;
  const priceH = showVolume ? Math.max(40, volTop - PAD.top - 4) : Math.max(1, innerH);
  const visible = data.slice(-VISIBLE_CANDLES);
  const count = Math.max(1, visible.length);

  const hi = visible.length > 0 ? Math.max(...visible.map((c) => c.high)) : 0;
  const lo = visible.length > 0 ? Math.min(...visible.map((c) => c.low)) : 0;
  const padding = (hi - lo) * 0.1 || hi * 0.001 || 1;
  const yMax = hi + padding;
  const yMin = lo - padding;

  const y = (price: number) => PAD.top + (1 - (price - yMin) / (yMax - yMin)) * priceH;
  const priceAtY = (py: number) => yMin + (1 - (py - PAD.top) / priceH) * (yMax - yMin);
  const barSpacing = Math.max(1, innerW / count);
  const bodyWidth = Math.max(1, barSpacing * 0.72);
  const x = (index: number) => PAD.left + barSpacing * (index + 0.5);

  const yTicks = Array.from({ length: 5 }, (_, k) => {
    const price = yMin + ((yMax - yMin) * k) / 4;
    return { price, y: y(price) };
  });

  const xTicks: Array<{ x: number; label: string }> = [];
  const step = Math.max(1, Math.ceil(count / 6));
  for (let i = 0; i < visible.length; i += step) {
    const candle = visible[i];
    if (candle) xTicks.push({ x: x(i), label: formatTime(candle.time) });
  }

  const volMax = Math.max(...visible.map((c) => c.volume || 0), 1);
  const volY = (v: number) => volBottom - (v / volMax) * (volBottom - volTop);

  return {
    visible,
    x,
    y,
    priceAtY,
    yMin,
    yMax,
    barSpacing,
    bodyWidth,
    yTicks,
    xTicks,
    innerW,
    innerH: priceH,
    volH,
    volTop,
    volBottom,
    volY,
    volMax
  };
}
