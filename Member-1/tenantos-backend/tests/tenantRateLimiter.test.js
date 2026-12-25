const test = require("node:test");
const assert = require("node:assert/strict");
const { createTenantRateLimiter } = require("../src/middleware/tenantRateLimiter");

function runMiddleware(middleware, tenant) {
  const headers = {};
  const req = { tenant, originalUrl: "/api/v1/workspace/items", method: "GET" };
  const res = {
    setHeader(name, value) {
      headers[name] = value;
    },
  };

  let nextErr = null;
  let nextCalled = false;
  middleware(req, res, (err) => {
    nextCalled = true;
    nextErr = err || null;
  });

  return { headers, nextCalled, nextErr };
}

test("tenantRateLimiter isolates quotas per tenant and returns 429 with Retry-After", () => {
  let fakeNow = 1_000_000;
  const limiter = createTenantRateLimiter({
    enabled: true,
    windowMs: 60_000,
    planLimits: { free: 2, enterprise: 5 },
    cleanupIntervalMs: 0,
    nowFn: () => fakeNow,
  });

  const acme = { id: "1", subdomain: "acme", plan: "free" };
  const globex = { id: "2", subdomain: "globex", plan: "enterprise" };

  const r1 = runMiddleware(limiter.middleware, acme);
  assert.equal(r1.nextErr, null);
  assert.equal(r1.headers["X-RateLimit-Limit"], "2");
  assert.equal(r1.headers["X-RateLimit-Remaining"], "1");

  const r2 = runMiddleware(limiter.middleware, acme);
  assert.equal(r2.nextErr, null);
  assert.equal(r2.headers["X-RateLimit-Remaining"], "0");

  // 3rd request for free-plan acme is blocked
  const r3 = runMiddleware(limiter.middleware, acme);
  assert.equal(r3.nextErr.statusCode, 429);
  assert.equal(r3.nextErr.code, "TENANT_RATE_LIMIT_EXCEEDED");
  assert.equal(r3.headers["Retry-After"], "60");

  // Enterprise globex is completely unaffected by acme's traffic burst
  const g1 = runMiddleware(limiter.middleware, globex);
  assert.equal(g1.nextErr, null);
  assert.equal(g1.headers["X-RateLimit-Limit"], "5");
  assert.equal(g1.headers["X-RateLimit-Remaining"], "4");

  // After window expires, acme gets a fresh quota
  fakeNow += 60_001;
  const r4 = runMiddleware(limiter.middleware, acme);
  assert.equal(r4.nextErr, null);
  assert.equal(r4.headers["X-RateLimit-Remaining"], "1");

  const stats = limiter.getStats();
  assert.equal(stats.totalAllowed, 4);
  assert.equal(stats.totalBlocked, 1);
});

test("tenantRateLimiter prunes expired buckets and supports disabled mode", () => {
  let fakeNow = 2_000_000;
  const limiter = createTenantRateLimiter({
    enabled: true,
    windowMs: 10_000,
    planLimits: { free: 5 },
    cleanupIntervalMs: 0,
    nowFn: () => fakeNow,
  });

  runMiddleware(limiter.middleware, { id: "1", subdomain: "acme", plan: "free" });
  assert.equal(limiter.getStats().activeBuckets, 1);

  fakeNow += 10_001;
  assert.equal(limiter.pruneExpired(), 1);
  assert.equal(limiter.getStats().activeBuckets, 0);

  const disabled = createTenantRateLimiter({ enabled: false, planLimits: { free: 1 } });
  const d1 = runMiddleware(disabled.middleware, { id: "1", subdomain: "acme", plan: "free" });
  const d2 = runMiddleware(disabled.middleware, { id: "1", subdomain: "acme", plan: "free" });
  assert.equal(d1.nextErr, null);
  assert.equal(d2.nextErr, null);
});
