import { parse } from "csv-parse/sync";
import type { Exchange, InstrumentRef } from "../domain/types.js";

type Row = Record<string, string | undefined>;

function pick(row: Row, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function parseDhanInstrumentCsv(csv: string): InstrumentRef[] {
  const rows = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    trim: true,
    bom: true
  }) as Row[];

  const byKey = new Map<string, InstrumentRef & { _rank: number }>();
  for (const row of rows) {
    const exchangeRaw = pick(row, ["SEM_EXM_EXCH_ID", "EXCH_ID"]);
    if (exchangeRaw !== "NSE" && exchangeRaw !== "BSE") continue;
    const segment = pick(row, ["SEM_SEGMENT", "SEGMENT"]);
    if (segment !== "E") continue;
    const instrument = pick(row, ["SEM_INSTRUMENT_NAME", "INSTRUMENT"]);
    if (instrument && instrument !== "EQUITY") continue;
    const series = pick(row, ["SEM_SERIES", "SERIES"]) ?? "";
    if (series && !["EQ", "BE", "BZ", "SM", "ST"].includes(series)) continue;

    const symbol = pick(row, ["SEM_TRADING_SYMBOL", "SYMBOL_NAME", "SEM_CUSTOM_SYMBOL"]);
    const securityId = pick(row, ["SECURITY_ID"]);
    if (!symbol || !securityId || securityId === "0") continue;

    const exchange = exchangeRaw as Exchange;
    const companyName =
      pick(row, ["DISPLAY_NAME", "SEM_CUSTOM_SYMBOL", "SYMBOL_NAME"]) ?? symbol;
    const rank = series === "EQ" ? 2 : 1;
    const key = `${exchange}:${symbol}`;
    const existing = byKey.get(key);
    if (existing && existing._rank >= rank) continue;
    byKey.set(key, {
      symbol,
      companyName,
      exchange,
      provider: "dhan",
      providerInstrumentId: securityId,
      instrumentType: "EQUITY",
      ...(pick(row, ["ISIN"]) ? { isin: pick(row, ["ISIN"]) } : {}),
      _rank: rank
    });
  }

  return [...byKey.values()].map(({ _rank: _ignored, ...instrument }) => instrument);
}

export function scoreInstrument(instrument: InstrumentRef, query: string): number {
  const q = query.toUpperCase();
  const symbol = instrument.symbol.toUpperCase();
  const name = instrument.companyName.toUpperCase();
  if (symbol === q) return 100;
  if (symbol.startsWith(q)) return 85;
  if (name.startsWith(q)) return 70;
  if (symbol.includes(q)) return 55;
  if (name.includes(q)) return 35;
  return 0;
}
