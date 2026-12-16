import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { z } from "zod";
import { AUTH_COOKIE, parseCookieHeader, verifyAuthToken } from "../auth/auth.js";
import type { AppContext } from "../context.js";
import type { InstrumentRef } from "../domain/types.js";
import { EXCHANGES } from "../domain/types.js";
import { logger } from "../logger.js";
import {
  resolveInstrument,
  toApiInstrument,
  toInstrumentRef
} from "../routes/instrument-resolver.js";
import { symbolSchema } from "../routes/schemas.js";
import type { InstrumentRecord } from "../store/types.js";
import { AppError } from "../utils/errors.js";
import type {
  ClientToServerEvents,
  ConnectionStatusEvent,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
  StockSubscribePayload,
  StockUnsubscribePayload,
  SubscribeAck,
  UnsubscribeAck
} from "./events.js";

const subscribeSchema = z.object({
  instruments: z
    .array(
      z.object({
        symbol: symbolSchema,
        exchange: z.enum(EXCHANGES).optional()
      })
    )
    .min(1)
    .max(60)
});

const unsubscribeSchema = z.object({
  keys: z.array(z.string().min(1).max(128)).min(1).max(120)
});

class SocketEventLimiter {
  private tokens: number;
  private lastRefill = Date.now();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number
  ) {
    this.tokens = capacity;
  }

  take(): boolean {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.lastRefill = now;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSecond);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

function roomFor(providerInstrumentId: string): string {
  return `instrument:${providerInstrumentId}`;
}

function errorPayload(error: unknown): { code: string; message: string } {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }
  return { code: "SUBSCRIBE_FAILED", message: "Could not subscribe to that instrument" };
}

export function createSocketGateway(httpServer: HttpServer, ctx: AppContext) {
  const origins = new Set(ctx.config.frontendOrigins);
  const allowOrigin = (origin: string | undefined): boolean => {
    if (!origin) return true;
    if (origins.has("*")) return true;
    if (origins.has(origin)) return true;
    try {
      const u = new URL(origin);
      if (ctx.config.nodeEnv !== "production" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(httpServer, {
    path: "/socket.io",
    maxHttpBufferSize: 100_000,
    pingInterval: 20_000,
    pingTimeout: 25_000,
    cors: {
      origin: (origin, callback) => {
        callback(null, allowOrigin(origin));
      },
      credentials: true
    }
  });

  io.engine.on("connection_error", (err) => {
    logger.warn(
      {
        code: (err as { code?: number | string }).code,
        message: err.message,
        reqUrl: err.req?.url,
        headersOrigin: err.req?.headers?.origin
      },
      "Socket.IO engine connection_error"
    );
  });

  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth as { token?: string } | undefined)?.token ??
        parseCookieHeader(socket.handshake.headers.cookie)[AUTH_COOKIE];
      if (!token) {
        socket.data.user = null;
        next();
        return;
      }
      const payload = verifyAuthToken(token, ctx.config);
      const user = await ctx.store.findUserById(payload.sub);
      if (!user) {
        logger.warn({ socketId: socket.id }, "Socket auth failed: user not found");
        next(new Error("UNAUTHORIZED"));
        return;
      }
      socket.data.user = user;
      next();
    } catch (err) {
      logger.warn({ err, socketId: socket.id }, "Socket auth handshake failed");
      next(new Error("UNAUTHORIZED"));
    }
  });

  const publishCount = () => ctx.service.setSocketCount(io.engine.clientsCount);

  const busUnsubscribe = ctx.bus.subscribe((event) => {
    if (event.type === "tick") {
      io.to(roomFor(event.data.instrument.providerInstrumentId)).emit(
        "stock:update",
        event.data.quote
      );
      return;
    }
    if (event.type === "marketStatus") {
      io.emit("market:status", event.data);
      return;
    }
    if (event.type === "connection") {
      const status: ConnectionStatusEvent = {
        scope: "market",
        state: event.data.state,
        provider: event.data.provider,
        mode: event.data.mode,
        changedAt: event.data.changedAt,
        ...(event.data.reconnectAttempt !== undefined
          ? { reconnectAttempt: event.data.reconnectAttempt }
          : {}),
        ...(event.data.message ? { message: event.data.message } : {})
      };
      io.emit("connection:status", status);
    }
  });

  io.on("connection", (socket) => {
    publishCount();
    const limiter = new SocketEventLimiter(30, 2);
    logger.info(
      {
        socketId: socket.id,
        auth: socket.data.user ? "auth" : "anon",
        origin: socket.handshake.headers.origin ?? null,
        transport: socket.conn?.transport?.name ?? null
      },
      "Socket connected"
    );

    socket.emit("connection:status", {
      scope: "socket",
      state: "connected",
      changedAt: Date.now()
    } satisfies ConnectionStatusEvent);

    socket.emit("connection:status", {
      scope: "market",
      state: ctx.service.provider.connectionState,
      provider: ctx.service.provider.id,
      mode: ctx.service.provider.mode,
      changedAt: Date.now()
    } satisfies ConnectionStatusEvent);

    void ctx.service
      .getMarketStatus()
      .then((status) => socket.emit("market:status", status))
      .catch((error) => logger.debug({ err: error }, "Could not send initial market status"));

    socket.on("stock:subscribe", async (payload: StockSubscribePayload, ack?: (result: SubscribeAck) => void) => {
      const fail = (code: string, message: string) => {
        socket.emit("stock:error", { code, message });
        ack?.({ ok: false, error: { code, message } });
      };

      if (!limiter.take()) {
        fail("RATE_LIMITED", "Too many subscription changes. Please slow down.");
        return;
      }

      let parsed: z.infer<typeof subscribeSchema>;
      try {
        parsed = subscribeSchema.parse(payload);
      } catch {
        fail("INVALID_PAYLOAD", "The subscription request is invalid");
        return;
      }

      const requested: Array<{ symbol: string; exchange?: "NSE" | "BSE" }> = [];
      const requestedKeys = new Set<string>();
      for (const item of parsed.instruments) {
        const key = `${item.exchange ?? ""}:${item.symbol}`;
        if (!requestedKeys.has(key)) {
          requestedKeys.add(key);
          requested.push(item);
        }
      }

      try {
        const resolved: Array<{ record: InstrumentRecord; ref: InstrumentRef }> = [];
        for (const item of requested) {
          const record = await resolveInstrument(ctx, item.symbol, item.exchange);
          resolved.push({ record, ref: toInstrumentRef(record) });
        }

        const existingKeys = new Set(
          ctx.service.subscriptions.getSocketInstrumentKeys(socket.id)
        );
        const newRefs: InstrumentRef[] = [];
        const newKeys = new Set<string>();
        const already: Array<{ record: InstrumentRecord; ref: InstrumentRef }> = [];
        for (const entry of resolved) {
          const key = entry.ref.providerInstrumentId;
          if (existingKeys.has(key)) {
            already.push(entry);
            continue;
          }
          if (newKeys.has(key)) continue;
          newKeys.add(key);
          newRefs.push(entry.ref);
        }

        if (existingKeys.size + newRefs.length > ctx.config.maxDashboardStocks) {
          fail(
            "LIMIT_REACHED",
            `You can watch at most ${ctx.config.maxDashboardStocks} instruments at once`
          );
          return;
        }

        const result = await ctx.service.subscribe(socket.id, newRefs);
        for (const ref of result.added) {
          await socket.join(roomFor(ref.providerInstrumentId));
        }

        const recordByKey = new Map(
          resolved.map((entry) => [entry.ref.providerInstrumentId, entry.record])
        );
        const toApi = (ref: InstrumentRef) => {
          const record = recordByKey.get(ref.providerInstrumentId);
          return record ? toApiInstrument(record) : null;
        };
        const subscribed = result.added
          .map(toApi)
          .filter((instrument): instrument is NonNullable<typeof instrument> => Boolean(instrument));
        const alreadySubscribed = already
          .map((entry) => toApiInstrument(entry.record));

        const quotes = await ctx.service.getSnapshots(result.added);
        const marketStatus = await ctx.service.getMarketStatus().catch(() => null);

        socket.emit("stock:subscribed", { instruments: subscribed, quotes, marketStatus });
        ack?.({
          ok: true,
          subscribed,
          ...(alreadySubscribed.length > 0 ? { alreadySubscribed } : {})
        });
      } catch (error) {
        logger.warn(
          { err: error, socketId: socket.id, count: requested.length },
          "Socket subscription failed"
        );
        const payload = errorPayload(error);
        fail(payload.code, payload.message);
      }
    });

    socket.on(
      "stock:unsubscribe",
      async (payload: StockUnsubscribePayload, ack?: (result: UnsubscribeAck) => void) => {
        if (!limiter.take()) {
          const error = {
            code: "RATE_LIMITED",
            message: "Too many subscription changes. Please slow down."
          };
          ack?.({ ok: false, error });
          return;
        }

        let parsed: z.infer<typeof unsubscribeSchema>;
        try {
          parsed = unsubscribeSchema.parse(payload);
        } catch {
          ack?.({
            ok: false,
            error: { code: "INVALID_PAYLOAD", message: "The unsubscribe request is invalid" }
          });
          return;
        }

        try {
          const removed = await ctx.service.unsubscribe(socket.id, parsed.keys);
          for (const instrument of removed) {
            await socket.leave(roomFor(instrument.providerInstrumentId));
          }
          ack?.({
            ok: true,
            removed: removed.map((instrument) => instrument.providerInstrumentId)
          });
        } catch (error) {
          logger.warn({ err: error, socketId: socket.id }, "Socket unsubscribe failed");
          ack?.({
            ok: false,
            error: { code: "UNSUBSCRIBE_FAILED", message: "Could not unsubscribe right now" }
          });
        }
      }
    );

    socket.on("disconnect", (reason) => {
      void ctx.service
        .removeSocket(socket.id)
        .catch((error) => logger.warn({ err: error, socketId: socket.id }, "Socket cleanup failed"))
        .finally(() => {
          publishCount();
          logger.debug({ socketId: socket.id, reason }, "Socket disconnected");
        });
    });
  });

  const close = async () => {
    busUnsubscribe();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  };

  return { io, close };
}
