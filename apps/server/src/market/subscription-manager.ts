import type { InstrumentRef, MarketDataProvider } from "../domain/types.js";
import { logger } from "../logger.js";

interface SocketSubscriptions {
  instruments: Map<string, InstrumentRef>;
}

export interface SubscribeResult {
  added: InstrumentRef[];
  alreadySubscribed: InstrumentRef[];
}

export class SubscriptionManager {
  private readonly socketSubs = new Map<string, SocketSubscriptions>();
  private readonly refCounts = new Map<string, number>();
  private readonly active = new Map<string, InstrumentRef>();
  private closed = false;

  constructor(
    private readonly provider: MarketDataProvider,
    private readonly log = logger
  ) {}

  async subscribe(socketId: string, instruments: InstrumentRef[]): Promise<SubscribeResult> {
    if (this.closed) throw new Error("Subscription manager is closed");
    let socket = this.socketSubs.get(socketId);
    if (!socket) {
      socket = { instruments: new Map() };
      this.socketSubs.set(socketId, socket);
    }

    const added: InstrumentRef[] = [];
    const alreadySubscribed: InstrumentRef[] = [];
    const newlyActive: InstrumentRef[] = [];

    for (const instrument of instruments) {
      const key = instrument.providerInstrumentId;
      if (socket.instruments.has(key)) {
        alreadySubscribed.push(instrument);
        continue;
      }
      socket.instruments.set(key, instrument);
      const count = this.refCounts.get(key) ?? 0;
      this.refCounts.set(key, count + 1);
      if (count === 0) {
        this.active.set(key, instrument);
        newlyActive.push(instrument);
      }
      added.push(instrument);
    }

    if (newlyActive.length > 0) {
      try {
        await this.provider.subscribe(newlyActive);
      } catch (error) {
        for (const instrument of added) {
          const key = instrument.providerInstrumentId;
          socket.instruments.delete(key);
          const count = (this.refCounts.get(key) ?? 1) - 1;
          if (count <= 0) {
            this.refCounts.delete(key);
            this.active.delete(key);
          } else {
            this.refCounts.set(key, count);
          }
        }
        if (socket.instruments.size === 0) this.socketSubs.delete(socketId);
        this.log.error({ err: error, count: newlyActive.length }, "Provider subscribe failed");
        throw error;
      }
    }

    return { added, alreadySubscribed };
  }

  async unsubscribe(socketId: string, providerKeys: string[]): Promise<InstrumentRef[]> {
    const socket = this.socketSubs.get(socketId);
    if (!socket) return [];
    const removed: InstrumentRef[] = [];
    const newlyInactive: InstrumentRef[] = [];

    for (const key of providerKeys) {
      const instrument = socket.instruments.get(key);
      if (!instrument) continue;
      socket.instruments.delete(key);
      removed.push(instrument);
      const count = (this.refCounts.get(key) ?? 1) - 1;
      if (count <= 0) {
        this.refCounts.delete(key);
        this.active.delete(key);
        newlyInactive.push(instrument);
      } else {
        this.refCounts.set(key, count);
      }
    }

    if (newlyInactive.length > 0) {
      try {
        await this.provider.unsubscribe(newlyInactive);
      } catch (error) {
        this.log.warn({ err: error, count: newlyInactive.length }, "Provider unsubscribe failed");
      }
    }
    return removed;
  }

  async removeSocket(socketId: string): Promise<InstrumentRef[]> {
    const socket = this.socketSubs.get(socketId);
    if (!socket) return [];
    this.socketSubs.delete(socketId);
    const keys = [...socket.instruments.keys()];
    const removed: InstrumentRef[] = [];
    const newlyInactive: InstrumentRef[] = [];
    for (const key of keys) {
      const instrument = socket.instruments.get(key);
      if (instrument) removed.push(instrument);
      const count = (this.refCounts.get(key) ?? 1) - 1;
      if (count <= 0) {
        this.refCounts.delete(key);
        const activeInstrument = this.active.get(key);
        if (activeInstrument) newlyInactive.push(activeInstrument);
        this.active.delete(key);
      } else {
        this.refCounts.set(key, count);
      }
    }
    if (newlyInactive.length > 0) {
      try {
        await this.provider.unsubscribe(newlyInactive);
      } catch (error) {
        this.log.warn({ err: error, count: newlyInactive.length }, "Provider unsubscribe failed");
      }
    }
    return removed;
  }

  getActiveInstruments(): InstrumentRef[] {
    return [...this.active.values()];
  }

  getRefCount(providerKey: string): number {
    return this.refCounts.get(providerKey) ?? 0;
  }

  getSocketInstrumentKeys(socketId: string): string[] {
    return [...(this.socketSubs.get(socketId)?.instruments.keys() ?? [])];
  }

  get totalReferences(): number {
    let total = 0;
    for (const count of this.refCounts.values()) total += count;
    return total;
  }

  get connectedSockets(): number {
    return this.socketSubs.size;
  }

  async close(): Promise<void> {
    this.closed = true;
    const active = this.getActiveInstruments();
    this.socketSubs.clear();
    this.refCounts.clear();
    this.active.clear();
    if (active.length > 0) {
      await this.provider.unsubscribe(active).catch(() => undefined);
    }
  }
}
