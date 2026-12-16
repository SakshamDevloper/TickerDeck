import type { Exchange, InstrumentRef } from "../domain/types.js";

export interface DemoCatalogEntry {
  symbol: string;
  companyName: string;
  exchange: Exchange;
  basePrice: number;
}

const NSE_EQUITIES: Array<[string, string, number]> = [
  ["RELIANCE", "Reliance Industries Ltd", 1450],
  ["TCS", "Tata Consultancy Services Ltd", 3200],
  ["INFY", "Infosys Ltd", 1550],
  ["HDFCBANK", "HDFC Bank Ltd", 1700],
  ["ICICIBANK", "ICICI Bank Ltd", 1400],
  ["SBIN", "State Bank of India", 850],
  ["BHARTIARTL", "Bharti Airtel Ltd", 1800],
  ["VOLTAS", "Voltas Ltd", 1250],
  ["ITC", "ITC Ltd", 430],
  ["LT", "Larsen & Toubro Ltd", 3600],
  ["KOTAKBANK", "Kotak Mahindra Bank Ltd", 1800],
  ["AXISBANK", "Axis Bank Ltd", 1200],
  ["ASIANPAINT", "Asian Paints Ltd", 2300],
  ["MARUTI", "Maruti Suzuki India Ltd", 12000],
  ["TITAN", "Titan Company Ltd", 3500],
  ["SUNPHARMA", "Sun Pharmaceutical Industries Ltd", 1700],
  ["WIPRO", "Wipro Ltd", 250],
  ["HCLTECH", "HCL Technologies Ltd", 1700],
  ["TECHM", "Tech Mahindra Ltd", 1600],
  ["ULTRACEMCO", "UltraTech Cement Ltd", 11000],
  ["NESTLEIND", "Nestle India Ltd", 2200],
  ["BAJFINANCE", "Bajaj Finance Ltd", 9000],
  ["ADANIENT", "Adani Enterprises Ltd", 2400],
  ["ADANIPORTS", "Adani Ports and Special Economic Zone Ltd", 1400],
  ["POWERGRID", "Power Grid Corporation of India Ltd", 300],
  ["NTPC", "NTPC Ltd", 350],
  ["ONGC", "Oil and Natural Gas Corporation Ltd", 250],
  ["COALINDIA", "Coal India Ltd", 400],
  ["TATAMOTORS", "Tata Motors Ltd", 750],
  ["M&M", "Mahindra & Mahindra Ltd", 3000],
  ["BAJAJ-AUTO", "Bajaj Auto Ltd", 9000],
  ["HEROMOTOCO", "Hero MotoCorp Ltd", 4500],
  ["EICHERMOT", "Eicher Motors Ltd", 5000],
  ["DRREDDY", "Dr. Reddy's Laboratories Ltd", 1300],
  ["CIPLA", "Cipla Ltd", 1500],
  ["DIVISLAB", "Divi's Laboratories Ltd", 6000],
  ["APOLLOHOSP", "Apollo Hospitals Enterprise Ltd", 7000],
  ["JSWSTEEL", "JSW Steel Ltd", 950],
  ["TATASTEEL", "Tata Steel Ltd", 160],
  ["HINDALCO", "Hindalco Industries Ltd", 650],
  ["GRASIM", "Grasim Industries Ltd", 2600],
  ["SHREECEM", "Shree Cement Ltd", 26000],
  ["BRITANNIA", "Britannia Industries Ltd", 5500],
  ["DABUR", "Dabur India Ltd", 520],
  ["HINDUNILVR", "Hindustan Unilever Ltd", 2400],
  ["PIDILITIND", "Pidilite Industries Ltd", 3000],
  ["DMART", "Avenue Supermarts Ltd", 4000],
  ["ZOMATO", "Eternal Ltd (Zomato)", 280],
  ["PAYTM", "One 97 Communications Ltd", 900],
  ["IRCTC", "Indian Railway Catering & Tourism Corp Ltd", 800],
  ["HAL", "Hindustan Aeronautics Ltd", 4500],
  ["BEL", "Bharat Electronics Ltd", 300],
  ["SIEMENS", "Siemens Ltd", 7000],
  ["ABB", "ABB India Ltd", 7500],
  ["TRENT", "Trent Ltd", 6000],
  ["INDUSINDBK", "IndusInd Bank Ltd", 1400],
  ["BANDHANBNK", "Bandhan Bank Ltd", 180],
  ["IDFCFIRSTB", "IDFC First Bank Ltd", 70],
  ["PNB", "Punjab National Bank", 120],
  ["CANBK", "Canara Bank", 110],
  ["BANKBARODA", "Bank of Baroda", 250]
];

const BSE_SYMBOLS = new Set(["RELIANCE", "TCS", "INFY", "HDFCBANK", "ITC", "LT"]);

export const DEMO_CATALOG: DemoCatalogEntry[] = [
  ...NSE_EQUITIES.map(([symbol, companyName, basePrice]) => ({
    symbol,
    companyName,
    exchange: "NSE" as const,
    basePrice
  })),
  ...NSE_EQUITIES.filter(([symbol]) => BSE_SYMBOLS.has(symbol)).map(
    ([symbol, companyName, basePrice]) => ({
      symbol,
      companyName,
      exchange: "BSE" as const,
      basePrice: basePrice * 1.001
    })
  )
];

export function demoInstrumentKey(entry: DemoCatalogEntry): string {
  return `DEMO:${entry.exchange}:${entry.symbol}`;
}

export function toInstrumentRef(entry: DemoCatalogEntry): InstrumentRef {
  return {
    symbol: entry.symbol,
    companyName: entry.companyName,
    exchange: entry.exchange,
    provider: "demo",
    providerInstrumentId: demoInstrumentKey(entry),
    instrumentType: "EQUITY"
  };
}

export const DEMO_INSTRUMENTS: InstrumentRef[] = DEMO_CATALOG.map(toInstrumentRef);

export function demoBasePrice(symbol: string, exchange: Exchange = "NSE"): number {
  const entry = DEMO_CATALOG.find((item) => item.symbol === symbol && item.exchange === exchange);
  return entry?.basePrice ?? 1000;
}
