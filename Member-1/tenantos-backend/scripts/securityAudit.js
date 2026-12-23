/**
 * Week 2 Security Audit Script — Proves Tenant A's JWT CANNOT access Tenant B's data.
 *
 * Modes:
 *   - Default (no running server required): spins up an isolated mock-backed Express instance
 *     and proves every isolation invariant over real HTTP requests.
 *   - Live mode (`node scripts/securityAudit.js --live`): tests a running server using
 *     AUDIT_BASE_URL (default http://localhost:5000) and real Master DB tenants (acme, globex)
 *     or reads ACME_ID / GLOBEX_ID + JWT_SECRET from .env.
 */
const http = require("http");
const assert = require("assert/strict");
const jwt = require("jsonwebtoken");
const { loadConfig } = require("../src/config/env");
const { createApp } = require("../src/app");
const { UsageService } = require("../src/services/usageService");

async function requestHttp({ port, hostname, path, method = "GET", headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: {
          Host: `${hostname}:${port}`,
          ...headers,
        },
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(body);
          } catch {
            // keep raw body
          }
          resolve({ status: res.statusCode, body, json });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function runAuditChecks({ port, baseDomain, jwtSecret, tenantA, tenantB }) {
  const tokenA = jwt.sign(
    { sub: "user-acme-1", tenantId: tenantA.id, subdomain: tenantA.subdomain, role: "admin" },
    jwtSecret,
    { expiresIn: "15m" }
  );

  const tokenB = jwt.sign(
    { sub: "user-globex-1", tenantId: tenantB.id, subdomain: tenantB.subdomain, role: "admin" },
    jwtSecret,
    { expiresIn: "15m" }
  );

  const tokenNoTenant = jwt.sign({ sub: "user-legacy" }, jwtSecret, { expiresIn: "15m" });
  const tokenTampered = jwt.sign(
    { sub: "user-acme-1", tenantId: tenantA.id, subdomain: tenantB.subdomain, role: "admin" },
    jwtSecret,
    { expiresIn: "15m" }
  );

  const results = [];
  async function check(name, fn) {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  }

  await check("Tenant A JWT -> Tenant A workspace returns 200 OK", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantA.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/context",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.body}`);
    assert.equal(res.json.data.tenant.subdomain, tenantA.subdomain);
  });

  await check("Tenant B JWT -> Tenant B workspace returns 200 OK", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantB.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/context",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.body}`);
    assert.equal(res.json.data.tenant.subdomain, tenantB.subdomain);
  });

  await check("Tenant A JWT -> Tenant B items endpoint is BLOCKED (403 CROSS_TENANT_FORBIDDEN)", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantB.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${res.body}`);
    assert.equal(res.json.error.code, "CROSS_TENANT_FORBIDDEN");
  });

  await check("Tenant B JWT -> Tenant A items endpoint is BLOCKED (403 CROSS_TENANT_FORBIDDEN)", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantA.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${res.body}`);
    assert.equal(res.json.error.code, "CROSS_TENANT_FORBIDDEN");
  });

  await check("JWT missing tenantId claim is BLOCKED (403 TENANT_CLAIM_REQUIRED)", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantA.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${tokenNoTenant}` },
    });
    assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${res.body}`);
    assert.equal(res.json.error.code, "TENANT_CLAIM_REQUIRED");
  });

  await check("JWT with mismatched tenantId/subdomain claims is BLOCKED (403)", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantB.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/items",
      headers: { Authorization: `Bearer ${tokenTampered}` },
    });
    assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${res.body}`);
    assert.equal(res.json.error.code, "CROSS_TENANT_FORBIDDEN");
  });

  await check("Unauthenticated request to Tenant A workspace is BLOCKED (401)", async () => {
    const res = await requestHttp({
      port,
      hostname: `${tenantA.subdomain}.${baseDomain}`,
      path: "/api/v1/workspace/items",
    });
    assert.equal(res.status, 401, `Expected 401, got ${res.status}: ${res.body}`);
  });

  console.log(`\nSecurity Audit Passed: ${results.length}/${results.length} checks succeeded.`);
}

async function runOfflineAudit() {
  const secret = "audit-ephemeral-secret-for-local-proof-only";
  const baseDomain = "localhost";
  const tenantA = Object.freeze({
    id: "660000000000000000000001",
    name: "Acme Corporation",
    subdomain: "acme",
    dbName: "tenantos_tenant_acme",
    status: "active",
    plan: "pro",
    branding: Object.freeze({ displayName: "Acme", primaryColor: "#2563eb", secondaryColor: "#0f172a", logoUrl: "" }),
    featureFlags: Object.freeze({}),
  });
  const tenantB = Object.freeze({
    id: "660000000000000000000002",
    name: "Globex Industries",
    subdomain: "globex",
    dbName: "tenantos_tenant_globex",
    status: "active",
    plan: "enterprise",
    branding: Object.freeze({ displayName: "Globex", primaryColor: "#059669", secondaryColor: "#064e3b", logoUrl: "" }),
    featureFlags: Object.freeze({}),
  });

  const tenants = new Map([
    ["acme", tenantA],
    ["globex", tenantB],
  ]);

  const openedDbs = [];
  const fakeConnectionManager = {
    async getTenantConnection(tenant) {
      openedDbs.push(tenant.dbName);
      return {
        name: tenant.dbName,
        models: {},
        model() {
          return {
            find: () => ({ sort: () => ({ lean: async () => [] }) }),
          };
        },
      };
    },
    getPoolStats: () => ({ activeCount: openedDbs.length, maxConnections: 25 }),
  };

  const app = createApp({
    config: loadConfig({
      baseDomain,
      jwtSecret: secret,
      allowTenantHeader: false,
      internalAdminKey: "audit-admin-key",
    }),
    tenantService: {
      findBySubdomain: async (sub) => tenants.get(sub) || null,
      toPublicSnapshot: (t) => t,
    },
    connectionManager: fakeConnectionManager,
    usageService: new UsageService({ flushIntervalMs: 0 }),
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  try {
    console.log("Running TenantOS Week 2 Security Audit (offline isolated mode)...\n");
    await runAuditChecks({ port, baseDomain, jwtSecret: secret, tenantA, tenantB });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runLiveAudit() {
  const config = loadConfig();
  const port = config.port;
  const adminKey = config.internalAdminKey;
  if (!config.jwtSecret || !adminKey) {
    throw new Error("Live audit requires JWT_SECRET and INTERNAL_ADMIN_KEY in .env.");
  }

  const fetchTenant = async (subdomain) => {
    const res = await requestHttp({
      port,
      hostname: config.baseDomain,
      path: `/api/v1/master/tenants/${subdomain}`,
      headers: { "x-internal-admin-key": adminKey },
    });
    if (res.status !== 200) {
      throw new Error(`Could not fetch tenant "${subdomain}" from live server: ${res.status} ${res.body}`);
    }
    return res.json.data;
  };

  const tenantA = await fetchTenant("acme");
  const tenantB = await fetchTenant("globex");

  console.log(`Running TenantOS Week 2 Security Audit (live server on port ${port})...\n`);
  await runAuditChecks({
    port,
    baseDomain: config.baseDomain,
    jwtSecret: config.jwtSecret,
    tenantA,
    tenantB,
  });
}

const isLive = process.argv.includes("--live");
(isLive ? runLiveAudit() : runOfflineAudit()).catch((err) => {
  console.error("\nSecurity Audit FAILED:", err.message);
  process.exit(1);
});
