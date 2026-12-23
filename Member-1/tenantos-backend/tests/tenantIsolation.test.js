const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const jwt = require("jsonwebtoken");
const { loadConfig } = require("../src/config/env");
const { createApp } = require("../src/app");
const { TenantCache } = require("../src/db/tenantCache");
const { UsageService } = require("../src/services/usageService");

function httpRequest({ port, host, path, method = "GET", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          Host: `${host}:${port}`,
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, json: JSON.parse(raw) });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createHarness() {
  const jwtSecret = "unit-test-secret-for-tenant-isolation-123456";
  const adminKey = "unit-test-admin-key";

  const tenants = new Map([
    [
      "acme",
      Object.freeze({
        id: "660000000000000000000001",
        name: "Acme Corporation",
        subdomain: "acme",
        dbName: "tenantos_tenant_acme",
        status: "active",
        plan: "pro",
        branding: Object.freeze({
          displayName: "Acme Workspace",
          primaryColor: "#2563eb",
          secondaryColor: "#0f172a",
          logoUrl: "https://example.com/acme.png",
        }),
        featureFlags: Object.freeze({ billingEnabled: true }),
      }),
    ],
    [
      "globex",
      Object.freeze({
        id: "660000000000000000000002",
        name: "Globex Industries",
        subdomain: "globex",
        dbName: "tenantos_tenant_globex",
        status: "active",
        plan: "enterprise",
        branding: Object.freeze({
          displayName: "Globex Portal",
          primaryColor: "#059669",
          secondaryColor: "#064e3b",
          logoUrl: "https://example.com/globex.png",
        }),
        featureFlags: Object.freeze({ ssoEnabled: true }),
      }),
    ],
    [
      "frozen",
      Object.freeze({
        id: "660000000000000000000003",
        name: "Frozen Co",
        subdomain: "frozen",
        dbName: "tenantos_tenant_frozen",
        status: "suspended",
        plan: "free",
        branding: Object.freeze({ displayName: "Frozen", primaryColor: "#000000", secondaryColor: "#111111", logoUrl: "" }),
        featureFlags: Object.freeze({}),
      }),
    ],
  ]);

  // Completely isolated in-memory stores keyed by dbName
  const dbStores = new Map();
  const dbAccessLog = [];

  const connectionManager = {
    async getTenantConnection(tenant) {
      dbAccessLog.push(tenant.dbName);
      if (!dbStores.has(tenant.dbName)) dbStores.set(tenant.dbName, []);
      const store = dbStores.get(tenant.dbName);

      return {
        name: tenant.dbName,
        models: {},
        model() {
          return {
            find() {
              return {
                sort() {
                  return { lean: async () => [...store] };
                },
              };
            },
            async create(doc) {
              const saved = { _id: `id-${store.length + 1}`, ...doc };
              store.push(saved);
              return saved;
            },
          };
        },
      };
    },
    getPoolStats: () => ({ activeCount: dbStores.size, maxConnections: 25 }),
  };

  const tenantCache = new TenantCache(30_000);
  const usageService = new UsageService({ flushIntervalMs: 0 });
  const app = createApp({
    config: loadConfig({
      baseDomain: "localhost",
      jwtSecret,
      internalAdminKey: adminKey,
      allowTenantHeader: false,
      nodeEnv: "test",
    }),
    tenantService: {
      findBySubdomain: async (sub) => tenants.get(sub) || null,
      toPublicSnapshot: (t) => t,
      listTenants: async () => Array.from(tenants.values()),
    },
    connectionManager,
    usageService,
    tenantCache,
    isMasterConnectedFn: () => true,
  });

  return { app, jwtSecret, adminKey, tenants, dbAccessLog, usageService };
}

test("Tenant isolation blocks Tenant A JWT from touching Tenant B DB and segregates data", async () => {
  const { app, jwtSecret, adminKey, tenants, dbAccessLog, usageService } = createHarness();
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  const acme = tenants.get("acme");
  const globex = tenants.get("globex");
  const acmeJwt = jwt.sign({ sub: "u1", tenantId: acme.id, subdomain: "acme" }, jwtSecret);
  const globexJwt = jwt.sign({ sub: "u2", tenantId: globex.id, subdomain: "globex" }, jwtSecret);

  try {
    // 1. Public white-label config endpoint returns tenant-specific branding
    const brandingA = await httpRequest({ port, host: "acme.localhost", path: "/api/v1/tenant/config" });
    assert.equal(brandingA.status, 200);
    assert.equal(brandingA.json.data.branding.primaryColor, "#2563eb");

    const brandingB = await httpRequest({ port, host: "globex.localhost", path: "/api/v1/tenant/config" });
    assert.equal(brandingB.status, 200);
    assert.equal(brandingB.json.data.branding.primaryColor, "#059669");

    // 2. Suspended tenant is blocked with 403
    const suspendedRes = await httpRequest({ port, host: "frozen.localhost", path: "/api/v1/tenant/config" });
    assert.equal(suspendedRes.status, 403);
    assert.equal(suspendedRes.json.error.code, "TENANT_SUSPENDED");

    // 3. Week 2 Security Audit: Tenant A JWT attempting to read Tenant B MUST fail BEFORE opening Tenant B DB
    const crossRead = await httpRequest({
      port,
      host: "globex.localhost",
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${acmeJwt}` },
    });
    assert.equal(crossRead.status, 403);
    assert.equal(crossRead.json.error.code, "CROSS_TENANT_FORBIDDEN");
    assert.equal(dbAccessLog.includes("tenantos_tenant_globex"), false);

    // 4. Tenant A writes an item strictly to Acme's DB; Tenant B cannot see it
    const createA = await httpRequest({
      port,
      host: "acme.localhost",
      path: "/api/v1/workspace/items",
      method: "POST",
      headers: { Authorization: `Bearer ${acmeJwt}` },
      body: { title: "Acme Secret" },
    });
    assert.equal(createA.status, 201);

    const listB = await httpRequest({
      port,
      host: "globex.localhost",
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${globexJwt}` },
    });
    assert.equal(listB.status, 200);
    assert.equal(listB.json.count, 0);

    // 5. Internal pool stats require valid x-internal-admin-key
    const poolDenied = await httpRequest({ port, host: "localhost", path: "/health/pool" });
    assert.equal(poolDenied.status, 403);

    const poolOk = await httpRequest({
      port,
      host: "localhost",
      path: "/health/pool",
      headers: { "x-internal-admin-key": adminKey },
    });
    assert.equal(poolOk.status, 200);
    assert.equal(usageService.getBufferStats().recorded >= 4, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
