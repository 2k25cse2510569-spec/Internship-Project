const { AppError } = require("./errorHandler");
const { logger } = require("../utils/logger");

const DEFAULT_PLAN_LIMITS = Object.freeze({
  free: 60,
  starter: 180,
  pro: 600,
  enterprise: 2000,
});

/**
 * Plan-aware in-memory per-tenant rate limiter to prevent noisy-neighbor
 * traffic spikes from exhausting MongoDB Atlas connection pools.
 *
 * Buckets are keyed by tenant subdomain so throttling one tenant never
 * impacts other workspaces. Runs BEFORE tenant DB connection acquisition.
 */
function createTenantRateLimiter({
  enabled = true,
  windowMs = 60 * 1000,
  planLimits = {},
  cleanupIntervalMs = 5 * 60 * 1000,
  nowFn = () => Date.now(),
} = {}) {
  const limits = Object.freeze({
    ...DEFAULT_PLAN_LIMITS,
    ...planLimits,
  });

  // Map<subdomain, { count: number, resetAt: number }>
  const buckets = new Map();
  let cleanupTimer = null;
  let totalAllowed = 0;
  let totalBlocked = 0;

  function resolveLimit(plan) {
    const normalized = String(plan || "free").toLowerCase();
    return Number.isFinite(limits[normalized]) && limits[normalized] > 0
      ? limits[normalized]
      : limits.free;
  }

  function pruneExpired() {
    const now = nowFn();
    let pruned = 0;
    for (const [key, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(key);
        pruned += 1;
      }
    }
    return pruned;
  }

  function startCleanupLoop() {
    if (cleanupTimer || !enabled || cleanupIntervalMs <= 0) return;
    cleanupTimer = setInterval(pruneExpired, cleanupIntervalMs);
    if (typeof cleanupTimer.unref === "function") {
      cleanupTimer.unref();
    }
  }

  function stopCleanupLoop() {
    if (cleanupTimer) {
      clearInterval(cleanupTimer);
      cleanupTimer = null;
    }
  }

  function middleware(req, res, next) {
    if (!enabled || !req.tenant) {
      return next();
    }

    const key = req.tenant.subdomain.toLowerCase();
    const limit = resolveLimit(req.tenant.plan);
    const now = nowFn();

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader("X-RateLimit-Limit", String(limit));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count >= limit) {
      totalBlocked += 1;
      res.setHeader("X-RateLimit-Remaining", "0");
      res.setHeader("Retry-After", String(resetSeconds));

      logger.audit("TENANT_RATE_LIMITED", {
        requestId: req.requestId || null,
        tenantId: req.tenant.id,
        subdomain: key,
        plan: req.tenant.plan || "free",
        limit,
        windowMs,
        retryAfterSeconds: resetSeconds,
        path: req.originalUrl,
        method: req.method,
      });

      return next(
        new AppError(
          429,
          "TENANT_RATE_LIMIT_EXCEEDED",
          `Rate limit exceeded for tenant "${key}". Retry after ${resetSeconds}s.`,
          { retryAfterSeconds: resetSeconds, limit, plan: req.tenant.plan || "free" }
        )
      );
    }

    bucket.count += 1;
    totalAllowed += 1;
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - bucket.count)));
    return next();
  }

  function getStats() {
    return {
      enabled,
      windowMs,
      activeBuckets: buckets.size,
      totalAllowed,
      totalBlocked,
      planLimits: limits,
    };
  }

  return {
    middleware,
    pruneExpired,
    startCleanupLoop,
    stopCleanupLoop,
    getStats,
  };
}

module.exports = {
  createTenantRateLimiter,
  DEFAULT_PLAN_LIMITS,
};
