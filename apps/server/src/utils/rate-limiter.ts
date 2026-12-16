export class RequestQueue {
  private readonly minIntervalMs: number;
  private readonly maxQueue: number;
  private chain: Promise<unknown> = Promise.resolve();
  private lastStartedAt = 0;
  private queued = 0;

  constructor(minIntervalMs: number, maxQueue = 500) {
    this.minIntervalMs = Math.max(0, minIntervalMs);
    this.maxQueue = maxQueue;
  }

  get pending(): number {
    return this.queued;
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (this.queued >= this.maxQueue) {
      return Promise.reject(new Error("Market data request queue is full"));
    }
    this.queued += 1;
    const run = async (): Promise<T> => {
      try {
        const wait = this.minIntervalMs - (Date.now() - this.lastStartedAt);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.lastStartedAt = Date.now();
        return await task();
      } finally {
        this.queued -= 1;
      }
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }
}

export class TokenBucket {
  private tokens: number;
  private lastRefill = Date.now();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number
  ) {
    this.tokens = capacity;
  }

  tryConsume(count = 1): boolean {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.lastRefill) / 1000) * this.refillPerSecond
    );
    this.lastRefill = now;
    if (this.tokens < count) return false;
    this.tokens -= count;
    return true;
  }
}
