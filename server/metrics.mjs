const MAX_SAMPLES = 500;

/** Bounded counters plus a latency window, enough to answer "is it slow / failing?". */
export class Metrics {
  constructor() {
    this.counters = new Map();
    this.latencies = [];
    this.startedAt = Date.now();
  }

  inc(name, by = 1) {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  observe(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.latencies.push(Math.round(ms));
    if (this.latencies.length > MAX_SAMPLES) this.latencies.shift();
  }

  percentile(p) {
    if (!this.latencies.length) return 0;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[rank];
  }

  snapshot() {
    const counters = Object.fromEntries([...this.counters].sort(([a], [b]) => a.localeCompare(b)));
    return {
      uptime: Math.round((Date.now() - this.startedAt) / 1000),
      counters,
      latency: {
        count: this.latencies.length,
        p50: this.percentile(50),
        p95: this.percentile(95),
        max: this.latencies.length ? Math.max(...this.latencies) : 0,
      },
    };
  }
}
