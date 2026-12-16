export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

export interface IstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

export function istParts(ms: number): IstParts {
  const parts = partsFormatter.formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((entry) => entry.type === type);
    return part ? Number(part.value) : 0;
  };
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    year,
    month,
    day,
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
    weekday
  };
}

export function istMidnightMs(ms: number): number {
  const p = istParts(ms);
  return Date.UTC(p.year, p.month - 1, p.day) - IST_OFFSET_MS;
}

export function istMidnightForDateKey(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) throw new Error(`Invalid IST date key: ${dateKey}`);
  return Date.UTC(year, month - 1, day) - IST_OFFSET_MS;
}

export function istDateKey(ms: number): string {
  const p = istParts(ms);
  return `${p.year.toString().padStart(4, "0")}-${p.month.toString().padStart(2, "0")}-${p.day
    .toString()
    .padStart(2, "0")}`;
}

export function istDateKeyFromMidnight(midnightMs: number): string {
  return istDateKey(midnightMs);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const midnight = istMidnightForDateKey(dateKey);
  return istDateKey(midnight + days * DAY_MS);
}

export function weekdayForDateKey(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
}

export function istSessionStartMs(ms: number): number {
  return istMidnightMs(ms) + 9 * 60 * 60 * 1000 + 15 * 60 * 1000;
}

export function istWeekStartMs(ms: number): number {
  const key = istDateKey(ms);
  const weekday = weekdayForDateKey(key);
  const daysSinceMonday = (weekday + 6) % 7;
  return istMidnightForDateKey(addDaysToDateKey(key, -daysSinceMonday));
}

export function subtractIstMonths(ms: number, months: number): number {
  const p = istParts(ms);
  const totalMonths = p.year * 12 + (p.month - 1) - months;
  const year = Math.floor(totalMonths / 12);
  const month = totalMonths % 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(p.day, daysInMonth);
  return Date.UTC(year, month, day, p.hour, p.minute, p.second) - IST_OFFSET_MS;
}

export function subtractIstYears(ms: number, years: number): number {
  return subtractIstMonths(ms, years * 12);
}

export function formatIstDate(ms: number): string {
  return istDateKey(ms);
}

export function formatIstTime(ms: number): string {
  const p = istParts(ms);
  return `${p.hour.toString().padStart(2, "0")}:${p.minute.toString().padStart(2, "0")}`;
}

export function formatIstDateTime(ms: number): string {
  return `${formatIstDate(ms)} ${formatIstTime(ms)}:${istParts(ms).second
    .toString()
    .padStart(2, "0")} IST`;
}

export function formatIstDateTimeForApi(ms: number): string {
  const p = istParts(ms);
  return `${formatIstDate(ms)} ${p.hour.toString().padStart(2, "0")}:${p.minute
    .toString()
    .padStart(2, "0")}:${p.second.toString().padStart(2, "0")}`;
}

export const IST_DAY_MS = DAY_MS;
