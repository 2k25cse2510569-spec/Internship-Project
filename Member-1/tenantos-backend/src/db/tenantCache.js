/**
 * Short-TTL bounded in-memory cache for tenant metadata lookups from the Master DB.
 * Stores immutable tenant snapshots (never plaintext dbUri values).
 *
 * Guarantees:
 * - Bounded memory via maxEntries (evicts oldest inserted entry when full).
 * - Active TTL cleanup via pruneExpired() / optional unref()'d timer.
 */
class TenantCache {
  constructor(ttlMs = 30000, nowFn = () => Date.now(), options = {}) {
    this.ttlMs = ttlMs;
    this.nowFn = nowFn;
    this.maxEntries = options.maxEntries ?? 1000;
    this.cleanupIntervalMs = options.cleanupIntervalMs ?? 60000;
    this.entries = new Map();
    this.cleanupTimer = null;

    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
    this.pruned = 0;
  }

  startCleanupLoop() {
    if (this.cleanupTimer || this.ttlMs <= 0 || this.cleanupIntervalMs <= 0) return;
    this.cleanupTimer = setInterval(() => this.pruneExpired(), this.cleanupIntervalMs);
    if (typeof this.cleanupTimer.unref === "function") {
      this.cleanupTimer.unref();
    }
  }

  stopCleanupLoop() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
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
      this.pruned += 1;
      this.misses += 1;
      return null;
    }

    // Refresh insertion order for basic LRU behavior on eviction
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(subdomain, value) {
    if (!subdomain || this.ttlMs <= 0 || this.maxEntries <= 0) return;
    const key = subdomain.toLowerCase();

    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      this.pruneExpired();
      while (this.entries.size >= this.maxEntries) {
        const oldestKey = this.entries.keys().next().value;
        this.entries.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.entries.set(key, {
      value,
      expiresAt: this.nowFn() + this.ttlMs,
    });
  }

  pruneExpired() {
    const now = this.nowFn();
    let count = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key);
        count += 1;
      }
    }
    this.pruned += count;
    return count;
  }

  invalidate(subdomain) {
    if (!subdomain) return false;
    return this.entries.delete(subdomain.toLowerCase());
  }

  clear() {
    const cleared = this.entries.size;
    this.entries.clear();
    return cleared;
  }

  getStats() {
    const total = this.hits + this.misses;
    return {
      size: this.entries.size,
      maxEntries: this.maxEntries,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      pruned: this.pruned,
      hitRate: total === 0 ? 0 : Number((this.hits / total).toFixed(4)),
    };
  }
}

module.exports = {
  TenantCache,
};
