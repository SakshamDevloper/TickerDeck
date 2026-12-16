export type MarketPhase =
  | "pre_open"
  | "open"
  | "closed"
  | "holiday"
  | "simulated"
  | "unknown";

export interface MarketStatusInfo {
  phase: MarketPhase;
  isOpen: boolean;
  exchange: string;
  asOf: number;
  nextOpen?: number;
  source: string;
  note?: string;
}

export interface Quote {
  instrumentKey: string;
  symbol: string;
  companyName: string;
  exchange: string;
  provider: string;
  mode: string;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  previousClose?: number;
  change?: number;
  changePercent?: number;
  volume?: number;
  timestamp: number;
  receivedAt: number;
}

export interface SubscribedInstrument {
  id?: string;
  symbol: string;
  companyName?: string;
  exchange?: string;
  provider?: string;
  providerInstrumentId?: string;
  instrumentType?: string;
}
