/**
 * Short-TTL in-memory cache for tenant metadata lookups from the Master DB.
 * Stores immutable tenant snapshots (never plaintext dbUri values).
 */
class TenantCache {
  constructor(ttlMs = 30000, nowFn = () => Date.now()) {
    this.ttlMs = ttlMs;
    this.nowFn = nowFn;
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get(subdomain) {
    if (!subdomain) return null;
    const key = subdomain.toLowerCase();
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }

    if (this.nowFn() >= entry.expiresAt) {
      this.entries.delete(key);
      this.misses += 1;
      return null;
    }

    this.hits += 1;
    return entry.value;
  }

  set(subdomain, value) {
    if (!subdomain || this.ttlMs <= 0) return;
    const key = subdomain.toLowerCase();
    this.entries.set(key, {
      value,
      expiresAt: this.nowFn() + this.ttlMs,
    });
  }

  invalidate(subdomain) {
    if (!subdomain) return;
    this.entries.delete(subdomain.toLowerCase());
  }

  clear() {
    this.entries.clear();
  }

  getStats() {
    const total = this.hits + this.misses;
    return {
      size: this.entries.size,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
      hitRate: total === 0 ? 0 : Number((this.hits / total).toFixed(4)),
    };
  }
}

module.exports = {
  TenantCache,
};
