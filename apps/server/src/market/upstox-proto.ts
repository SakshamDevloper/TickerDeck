import protobuf from "protobufjs";

// Minimal, wire-compatible subset of Upstox MarketDataFeedV3.proto.
// Unknown fields are ignored by protobufjs, so fields not required by this
// application (option greeks, depth, etc.) are intentionally omitted.
const PROTO_SOURCE = `
syntax = "proto3";
package upstox;

message LTPC {
  double ltp = 1;
  int64 ltt = 2;
  int64 ltq = 3;
  double cp = 4;
}
message Quote {
  int64 bidQ = 1;
  double bidP = 2;
  int64 askQ = 3;
  double askP = 4;
}
message MarketLevel {
  repeated Quote bidAskQuote = 1;
}
message OHLC {
  string interval = 1;
  double open = 2;
  double high = 3;
  double low = 4;
  double close = 5;
  int64 vol = 6;
  int64 ts = 7;
}
message MarketOHLC {
  repeated OHLC ohlc = 1;
}
message MarketFullFeed {
  LTPC ltpc = 1;
  MarketLevel marketLevel = 2;
  MarketOHLC marketOHLC = 4;
  double atp = 5;
  int64 vtt = 6;
  double oi = 7;
  double iv = 8;
  double tbq = 9;
  double tsq = 10;
}
message IndexFullFeed {
  LTPC ltpc = 1;
  MarketOHLC marketOHLC = 2;
}
message FullFeed {
  oneof FullFeedUnion {
    MarketFullFeed marketFF = 1;
    IndexFullFeed indexFF = 2;
  }
}
message Feed {
  oneof FeedUnion {
    LTPC ltpc = 1;
    FullFeed fullFeed = 2;
  }
}
enum MarketStatus {
  PRE_OPEN_START = 0;
  PRE_OPEN_END = 1;
  NORMAL_OPEN = 2;
  NORMAL_CLOSE = 3;
  CLOSING_START = 4;
  CLOSING_END = 5;
}
message StatusInfo {
  string status = 1;
  int64 updatedTime = 2;
}
message MarketInfo {
  map<string, MarketStatus> segmentStatus = 1;
  map<string, StatusInfo> casMarketStatus = 2;
  map<string, StatusInfo> preOpenSessionStatus = 3;
}
message FeedResponse {
  int32 type = 1;
  map<string, Feed> feeds = 2;
  int64 currentTs = 3;
  MarketInfo marketInfo = 4;
}
`;

const root = protobuf.parse(PROTO_SOURCE).root;
const FeedResponse = root.lookupType("upstox.FeedResponse");

export interface UpstoxFeedResponseObject {
  type?: number;
  currentTs?: number;
  feeds?: Record<string, UpstoxFeedObject>;
  marketInfo?: {
    segmentStatus?: Record<string, number>;
  };
}

export interface UpstoxFeedObject {
  ltpc?: { ltp?: number; ltt?: number; ltq?: number; cp?: number };
  fullFeed?: {
    marketFF?: {
      ltpc?: { ltp?: number; ltt?: number; ltq?: number; cp?: number };
      marketOHLC?: {
        ohlc?: Array<{
          interval?: string;
          open?: number;
          high?: number;
          low?: number;
          close?: number;
          vol?: number;
          ts?: number;
        }>;
      };
      vtt?: number;
    };
    indexFF?: {
      ltpc?: { ltp?: number; ltt?: number; ltq?: number; cp?: number };
    };
  };
}

export function decodeUpstoxFeed(buffer: Uint8Array): UpstoxFeedResponseObject {
  const message = FeedResponse.decode(buffer);
  return FeedResponse.toObject(message, {
    longs: Number,
    enums: Number,
    defaults: false,
    arrays: true,
    objects: true
  }) as UpstoxFeedResponseObject;
}
