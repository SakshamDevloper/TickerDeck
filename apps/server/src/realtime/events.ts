import type {
  ConnectionState,
  DataMode,
  MarketStatusInfo,
  ProviderId,
  Quote
} from "../domain/types.js";
import type { UserRecord } from "../store/types.js";

export interface ApiInstrument {
  id: string;
  symbol: string;
  companyName: string;
  exchange: "NSE" | "BSE";
  provider: string;
  providerInstrumentId: string;
  instrumentType: string;
  isin?: string;
}

export interface ConnectionStatusEvent {
  scope: "socket" | "market";
  state: ConnectionState;
  provider?: ProviderId;
  mode?: DataMode;
  changedAt: number;
  reconnectAttempt?: number;
  message?: string;
}

export interface StockSubscribedEvent {
  instruments: ApiInstrument[];
  quotes: Quote[];
  marketStatus: MarketStatusInfo | null;
}

export interface StockErrorEvent {
  code: string;
  message: string;
}

export interface StockSubscribePayload {
  instruments: Array<{ symbol: string; exchange?: "NSE" | "BSE" }>;
}

export interface StockUnsubscribePayload {
  keys: string[];
}

export interface SubscribeAck {
  ok: boolean;
  subscribed?: ApiInstrument[];
  alreadySubscribed?: ApiInstrument[];
  error?: { code: string; message: string };
}

export interface UnsubscribeAck {
  ok: boolean;
  removed?: string[];
  error?: { code: string; message: string };
}

export interface ClientToServerEvents {
  "stock:subscribe": (payload: StockSubscribePayload, ack?: (result: SubscribeAck) => void) => void;
  "stock:unsubscribe": (
    payload: StockUnsubscribePayload,
    ack?: (result: UnsubscribeAck) => void
  ) => void;
}

export interface ServerToClientEvents {
  "stock:update": (quote: Quote) => void;
  "stock:subscribed": (event: StockSubscribedEvent) => void;
  "stock:error": (event: StockErrorEvent) => void;
  "market:status": (status: MarketStatusInfo) => void;
  "connection:status": (status: ConnectionStatusEvent) => void;
}

export interface InterServerEvents {}

export interface SocketData {
  user: UserRecord | null;
}
