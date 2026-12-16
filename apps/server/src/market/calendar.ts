import type { MarketPhase, MarketStatusInfo } from "../domain/types.js";
import {
  addDaysToDateKey,
  istDateKey,
  istMidnightForDateKey,
  istParts,
  weekdayForDateKey
} from "../time/ist.js";

const PRE_OPEN_START_MINUTES = 9 * 60;
const OPEN_MINUTES = 9 * 60 + 15;
const CLOSE_MINUTES = 15 * 60 + 30;

export interface MarketCalendar {
  holidays: Set<string>;
}

export function createCalendar(holidays: string[] = []): MarketCalendar {
  return { holidays: new Set(holidays) };
}

export function isTradingDay(ms: number, calendar: MarketCalendar): boolean {
  const key = istDateKey(ms);
  const weekday = weekdayForDateKey(key);
  if (weekday === 0 || weekday === 6) return false;
  return !calendar.holidays.has(key);
}

export function isTradingDateKey(dateKey: string, calendar: MarketCalendar): boolean {
  const weekday = weekdayForDateKey(dateKey);
  if (weekday === 0 || weekday === 6) return false;
  return !calendar.holidays.has(dateKey);
}

export function getMarketPhase(nowMs: number, calendar: MarketCalendar): MarketPhase {
  if (!isTradingDay(nowMs, calendar)) return "holiday";
  const p = istParts(nowMs);
  const minutes = p.hour * 60 + p.minute;
  if (minutes < PRE_OPEN_START_MINUTES) return "closed";
  if (minutes < OPEN_MINUTES) return "pre_open";
  if (minutes <= CLOSE_MINUTES) return "open";
  return "closed";
}

export function lastTradingSessionDateKey(nowMs: number, calendar: MarketCalendar): string {
  const phase = getMarketPhase(nowMs, calendar);
  let key = istDateKey(nowMs);
  if (phase === "open" || phase === "pre_open") return key;
  for (let i = 0; i < 14; i += 1) {
    key = addDaysToDateKey(key, -1);
    if (isTradingDateKey(key, calendar)) return key;
  }
  return key;
}

export function currentOrLastTradingDateKey(nowMs: number, calendar: MarketCalendar): string {
  const key = istDateKey(nowMs);
  if (isTradingDateKey(key, calendar)) return key;
  return lastTradingSessionDateKey(nowMs, calendar);
}

export function nextMarketOpen(nowMs: number, calendar: MarketCalendar): number | undefined {
  const phase = getMarketPhase(nowMs, calendar);
  const key = istDateKey(nowMs);
  if (phase === "open" || phase === "pre_open") {
    return istMidnightForDateKey(key) + OPEN_MINUTES * 60 * 1000;
  }
  const minutes = istParts(nowMs).hour * 60 + istParts(nowMs).minute;
  if (isTradingDateKey(key, calendar) && minutes < OPEN_MINUTES) {
    return istMidnightForDateKey(key) + OPEN_MINUTES * 60 * 1000;
  }
  let nextKey = key;
  for (let i = 0; i < 15; i += 1) {
    nextKey = addDaysToDateKey(nextKey, 1);
    if (isTradingDateKey(nextKey, calendar)) {
      return istMidnightForDateKey(nextKey) + OPEN_MINUTES * 60 * 1000;
    }
  }
  return undefined;
}

export function buildCalendarMarketStatus(
  nowMs: number,
  calendar: MarketCalendar,
  exchange: "NSE" | "BSE" = "NSE"
): MarketStatusInfo {
  const phase = getMarketPhase(nowMs, calendar);
  const isOpen = phase === "open";
  const status: MarketStatusInfo = {
    phase,
    isOpen,
    exchange,
    asOf: nowMs,
    source: "calendar"
  };
  if (!isOpen) {
    const next = nextMarketOpen(nowMs, calendar);
    if (next !== undefined) status.nextOpen = next;
  }
  if (phase === "holiday") {
    status.note = "Exchange holiday or weekend. Showing the last available prices.";
  } else if (phase === "closed") {
    status.note = "Market is closed. Showing the last available prices.";
  } else if (phase === "pre_open") {
    status.note = "Pre-open session in progress.";
  }
  return status;
}

export function demoMarketStatus(nowMs: number): MarketStatusInfo {
  return {
    phase: "simulated",
    isOpen: true,
    exchange: "NSE",
    asOf: nowMs,
    source: "demo",
    note: "Simulated demo session. Prices are generated and are NOT exchange data."
  };
}
