import { describe, expect, it } from "vitest";
import { DemoProvider } from "../../src/market/demo-provider.js";
import { SubscriptionManager } from "../../src/market/subscription-manager.js";
import type { InstrumentRef } from "../../src/domain/types.js";

const instrument: InstrumentRef = {
  symbol: "RELIANCE",
  companyName: "Reliance Industries Ltd",
  exchange: "NSE",
  provider: "demo",
  providerInstrumentId: "DEMO:NSE:RELIANCE",
  instrumentType: "EQUITY"
};

describe("SubscriptionManager", () => {
  it("deduplicates subscriptions per socket", async () => {
    const manager = new SubscriptionManager(new DemoProvider());
    const first = await manager.subscribe("socket-1", [instrument]);
    expect(first.added).toHaveLength(1);
    expect(first.alreadySubscribed).toHaveLength(0);

    const second = await manager.subscribe("socket-1", [instrument]);
    expect(second.added).toHaveLength(0);
    expect(second.alreadySubscribed).toHaveLength(1);
  });

  it("tracks a single active instrument with refcounts across sockets", async () => {
    const manager = new SubscriptionManager(new DemoProvider());
    await manager.subscribe("socket-1", [instrument]);
    await manager.subscribe("socket-2", [instrument]);
    expect(manager.getRefCount(instrument.providerInstrumentId)).toBe(2);
    expect(manager.getActiveInstruments()).toHaveLength(1);
  });

  it("releases references when sockets unsubscribe", async () => {
    const manager = new SubscriptionManager(new DemoProvider());
    await manager.subscribe("socket-1", [instrument]);
    await manager.subscribe("socket-2", [instrument]);

    const removedByFirst = await manager.unsubscribe("socket-1", [instrument.providerInstrumentId]);
    expect(removedByFirst.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(manager.getRefCount(instrument.providerInstrumentId)).toBe(1);

    const removedBySecond = await manager.unsubscribe("socket-2", [instrument.providerInstrumentId]);
    expect(removedBySecond.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(manager.getRefCount(instrument.providerInstrumentId)).toBe(0);
    expect(manager.getActiveInstruments()).toHaveLength(0);
  });

  it("cleans up all instruments when a socket disconnects", async () => {
    const manager = new SubscriptionManager(new DemoProvider());
    await manager.subscribe("socket-1", [instrument]);
    const removed = await manager.removeSocket("socket-1");
    expect(removed.map((item) => item.symbol)).toEqual(["RELIANCE"]);
    expect(manager.getActiveInstruments()).toHaveLength(0);
  });
});
