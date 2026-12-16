import type { ChartInterval, Timeframe } from "../domain/types.js";
import { TIMEFRAME_DEFAULT_INTERVAL, TIMEFRAME_INTERVALS } from "../domain/types.js";
import type { MarketCalendar } from "./calendar.js";
import { currentOrLastTradingDateKey } from "./calendar.js";
import {
  istDateKey,
  istMidnightForDateKey,
  subtractIstMonths,
  subtractIstYears
} from "../time/ist.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TimeframeRange {
  fromMs: number;
  toMs: number;
  interval: ChartInterval;
  sessionDate?: string;
}

export function allowedIntervalsForTimeframe(timeframe: Timeframe): ChartInterval[] {
  return TIMEFRAME_INTERVALS[timeframe];
}

export function defaultIntervalForTimeframe(timeframe: Timeframe): ChartInterval {
  return TIMEFRAME_DEFAULT_INTERVAL[timeframe];
}

export function resolveInterval(
  timeframe: Timeframe,
  requested: ChartInterval | undefined,
  providerIntervals: ChartInterval[]
): ChartInterval {
  if (!requested) return defaultIntervalForTimeframe(timeframe);
  if (!TIMEFRAME_INTERVALS[timeframe].includes(requested)) {
    throw new Error(`Interval ${requested} is not available for timeframe ${timeframe}`);
  }
  if (!providerIntervals.includes(requested) && !canAggregateTo(requested, providerIntervals)) {
    throw new Error(`Provider cannot supply interval ${requested}`);
  }
  return requested;
}

function canAggregateTo(target: ChartInterval, providerIntervals: ChartInterval[]): boolean {
  const rank: ChartInterval[] = ["1m", "5m", "15m", "30m", "1h", "1d", "1w"];
  const targetIndex = rank.indexOf(target);
  if (targetIndex < 0) return false;
  for (let i = targetIndex - 1; i >= 0; i -= 1) {
    const candidate = rank[i];
    if (candidate && providerIntervals.includes(candidate)) {
      if (target === "30m" && ["1m", "5m", "15m"].includes(candidate)) return true;
      if (target === "1h" && ["1m", "5m", "15m", "30m"].includes(candidate)) return true;
      if (target === "1w" && candidate === "1d") return true;
      if (target === "1d" && ["1m", "5m", "15m", "30m", "1h"].includes(candidate)) return true;
    }
  }
  return false;
}

export function getTimeframeRange(
  timeframe: Timeframe,
  nowMs: number,
  calendar: MarketCalendar,
  options: { simulated?: boolean } = {}
): TimeframeRange {
  const interval = defaultIntervalForTimeframe(timeframe);
  if (timeframe === "1D") {
    const sessionDate = options.simulated
      ? istDateKey(nowMs)
      : currentOrLastTradingDateKey(nowMs, calendar);
    const fromMs = istMidnightForDateKey(sessionDate);
    return { fromMs, toMs: nowMs, interval, sessionDate };
  }

  let fromMs: number;
  switch (timeframe) {
    case "1W":
      fromMs = istMidnightForDateKey(istDateKey(nowMs - 7 * DAY_MS));
      break;
    case "1M":
      fromMs = istMidnightForDateKey(istDateKey(subtractIstMonths(nowMs, 1)));
      break;
    case "3M":
      fromMs = istMidnightForDateKey(istDateKey(subtractIstMonths(nowMs, 3)));
      break;
    case "6M":
      fromMs = istMidnightForDateKey(istDateKey(subtractIstMonths(nowMs, 6)));
      break;
    case "1Y":
      fromMs = istMidnightForDateKey(istDateKey(subtractIstYears(nowMs, 1)));
      break;
    case "5Y":
      fromMs = istMidnightForDateKey(istDateKey(subtractIstYears(nowMs, 5)));
      break;
    case "MAX":
      fromMs = Date.UTC(2000, 0, 1) - 5.5 * 60 * 60 * 1000;
      break;
    default:
      fromMs = istMidnightForDateKey(istDateKey(nowMs - 7 * DAY_MS));
  }
  return { fromMs, toMs: nowMs, interval };
}

export function extendRangeBackwards(
  timeframe: Timeframe,
  range: TimeframeRange
): TimeframeRange {
  const span = Math.max(range.toMs - range.fromMs, 24 * 60 * 60 * 1000);
  const caps: Record<Timeframe, number> = {
    "1D": 2 * DAY_MS,
    "1W": 14 * DAY_MS,
    "1M": 60 * DAY_MS,
    "3M": 120 * DAY_MS,
    "6M": 240 * DAY_MS,
    "1Y": 2 * 365 * DAY_MS,
    "5Y": 10 * 365 * DAY_MS,
    MAX: range.toMs - range.fromMs
  };
  const extra = Math.min(span, caps[timeframe]);
  return { ...range, fromMs: Math.max(0, range.fromMs - extra), toMs: range.toMs };
}
