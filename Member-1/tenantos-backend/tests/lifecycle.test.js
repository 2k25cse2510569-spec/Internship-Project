const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { loadConfig } = require("../src/config/env");
const { TenantCache } = require("../src/db/tenantCache");
const { TenantService } = require("../src/services/tenantService");
const { UsageService } = require("../src/services/usageService");
const { createApp } = require("../src/app");

function getJson(port, path, method = "GET", headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, method, headers }, (res) => {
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

test("TenantService offboardTenant suspends, invalidates cache, evicts pool, and reactivateTenant restores", async () => {
  const store = new Map([
    [
      "acme",
      {
        _id: "660000000000000000000001",
        name: "Acme Corp",
        subdomain: "acme",
        dbName: "tenantos_tenant_acme",
        status: "active",
        plan: "pro",
        branding: {},
        featureFlags: {},
        offboardedAt: null,
      },
    ],
  ]);

  const fakeModel = {
    findOneAndUpdate(filter, update) {
      return {
        async lean() {
          const doc = store.get(filter.subdomain);
          if (!doc) return null;
          Object.assign(doc, update.$set);
          return { ...doc };
        },
      };
    },
  };

  const closedPools = [];
  const cache = new TenantCache(60_000);
  cache.set("acme", { subdomain: "acme", status: "active" });

  const service = new TenantService({
    TenantModel: fakeModel,
    tenantCache: cache,
    connectionManager: {
      async closeTenantConnection(sub) {
        closedPools.push(sub);
        return true;
      },
    },
    config: loadConfig(),
    nowFn: () => 1_700_000_000_000,
  });

  const offboarded = await service.offboardTenant("Acme", { requestId: "req-off-1" });
  assert.equal(offboarded.poolEvicted, true);
  assert.equal(offboarded.tenant.status, "suspended");
  assert.equal(offboarded.tenant.offboardedAt.getTime(), 1_700_000_000_000);
  assert.deepEqual(closedPools, ["acme"]);
  assert.equal(cache.get("acme"), null);

  const reactivated = await service.reactivateTenant("acme", { requestId: "req-re-1" });
  assert.equal(reactivated.status, "active");
  assert.equal(reactivated.offboardedAt, null);

  await assert.rejects(() => service.offboardTenant("ghost"), (err) => err.statusCode === 404);
});

test("Health probes expose /health/live and /health/ready reflecting DB and draining states", async () => {
  let masterUp = true;
  let draining = false;
  const adminKey = "probe-test-admin-key";

  const app = createApp({
    config: loadConfig({ internalAdminKey: adminKey, nodeEnv: "test" }),
    tenantService: {
      async offboardTenant(sub) {
        return { tenant: { subdomain: sub, status: "suspended" }, poolEvicted: true };
      },
      async reactivateTenant(sub) {
        return { subdomain: sub, status: "active" };
      },
    },
    connectionManager: { getPoolStats: () => ({ activeCount: 0, maxConnections: 25 }) },
    usageService: new UsageService({ flushIntervalMs: 0 }),
    isMasterConnectedFn: () => masterUp,
    isShuttingDownFn: () => draining,
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  try {
    const live = await getJson(port, "/health/live");
    assert.equal(live.status, 200);
    assert.equal(live.json.status, "alive");

    const readyOk = await getJson(port, "/health/ready");
    assert.equal(readyOk.status, 200);
    assert.equal(readyOk.json.status, "ready");

    masterUp = false;
    const readyDown = await getJson(port, "/health/ready");
    assert.equal(readyDown.status, 503);
    assert.equal(readyDown.json.status, "not_ready");

    // /health/live remains 200 even when DB is unreachable
    const liveStillUp = await getJson(port, "/health/live");
    assert.equal(liveStillUp.status, 200);

    masterUp = true;
    draining = true;
    const readyDraining = await getJson(port, "/health/ready");
    assert.equal(readyDraining.status, 503);
    assert.equal(readyDraining.json.status, "draining");

    // Offboard / reactivate endpoints require admin key
    const delDenied = await getJson(port, "/api/v1/master/tenants/acme", "DELETE");
    assert.equal(delDenied.status, 403);

    const delOk = await getJson(port, "/api/v1/master/tenants/acme", "DELETE", {
      "x-internal-admin-key": adminKey,
    });
    assert.equal(delOk.status, 200);
    assert.equal(delOk.json.poolEvicted, true);

    const reOk = await getJson(port, "/api/v1/master/tenants/acme/reactivate", "POST", {
      "x-internal-admin-key": adminKey,
    });
    assert.equal(reOk.status, 200);
    assert.equal(reOk.json.data.status, "active");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
