const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { loadConfig } = require("../src/config/env");
const { TenantCache } = require("../src/db/tenantCache");
const { TenantService } = require("../src/services/tenantService");
const { UsageService } = require("../src/services/usageService");
const { createApp } = require("../src/app");

function postJson(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method: "POST", headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("TenantCache enforces maxEntries LRU eviction and prunes expired entries", () => {
  let fakeNow = 10_000;
  const cache = new TenantCache(1000, () => fakeNow, { maxEntries: 2, cleanupIntervalMs: 0 });

  cache.set("acme", { subdomain: "acme" });
  cache.set("globex", { subdomain: "globex" });
  // Touch acme so globex becomes oldest/LRU
  assert.equal(cache.get("acme").subdomain, "acme");
  cache.set("initech", { subdomain: "initech" });

  assert.equal(cache.get("globex"), null);
  assert.equal(cache.get("acme").subdomain, "acme");
  assert.equal(cache.get("initech").subdomain, "initech");

  fakeNow += 1001;
  assert.equal(cache.pruneExpired(), 2);

  const stats = cache.getStats();
  assert.equal(stats.size, 0);
  assert.equal(stats.evictions, 1);
  assert.equal(stats.pruned, 2);
});

test("Ops endpoints /evict and /cache/clear enforce admin key and clear pool/cache", async () => {
  const adminKey = "ops-test-admin-key";
  const cache = new TenantCache(60_000);
  cache.set("acme", { subdomain: "acme" });
  cache.set("globex", { subdomain: "globex" });

  const evicted = [];
  const tenantService = new TenantService({
    TenantModel: {},
    tenantCache: cache,
    connectionManager: {
      async closeTenantConnection(sub) {
        evicted.push(sub);
        return sub === "acme";
      },
    },
    config: loadConfig(),
  });

  const app = createApp({
    config: loadConfig({ internalAdminKey: adminKey, nodeEnv: "test" }),
    tenantService,
    connectionManager: { getPoolStats: () => ({ activeCount: 0, maxConnections: 25 }) },
    usageService: new UsageService({ flushIntervalMs: 0 }),
    tenantCache: cache,
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  try {
    const denied = await postJson(port, "/api/v1/master/tenants/acme/evict");
    assert.equal(denied.status, 403);

    const evictOk = await postJson(port, "/api/v1/master/tenants/acme/evict", {
      "x-internal-admin-key": adminKey,
    });
    assert.equal(evictOk.status, 200);
    assert.equal(evictOk.json.data.cacheInvalidated, true);
    assert.equal(evictOk.json.data.poolEvicted, true);
    assert.deepEqual(evicted, ["acme"]);

    const clearDenied = await postJson(port, "/api/v1/master/cache/clear");
    assert.equal(clearDenied.status, 403);

    const clearOk = await postJson(port, "/api/v1/master/cache/clear", {
      "x-internal-admin-key": adminKey,
    });
    assert.equal(clearOk.status, 200);
    assert.equal(clearOk.json.data.cleared, 1); // only globex remained
    assert.equal(cache.getStats().size, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
