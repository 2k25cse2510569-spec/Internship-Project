const test = require("node:test");
const assert = require("node:assert/strict");
const { TenantConnectionManager } = require("../src/db/connectionManager");
const { extractDbNameFromUri } = require("../src/utils/mongoUri");

function makeFakeConnectionFactory() {
  const calls = [];
  const closed = [];

  const createConnectionFn = async (uri) => {
    const dbName = extractDbNameFromUri(uri);
    calls.push({ uri, dbName });
    // Small async delay to test in-flight request coalescing
    await new Promise((resolve) => setTimeout(resolve, 15));

    const conn = {
      name: dbName,
      readyState: 1,
      models: {},
      on() {},
      model(modelName) {
        this.models[modelName] = { modelName, dbName };
        return this.models[modelName];
      },
      async close() {
        this.readyState = 0;
        closed.push(dbName);
      },
    };
    return conn;
  };

  return { createConnectionFn, calls, closed };
}

test("TenantConnectionManager caches connections and coalesces concurrent cold starts", async () => {
  const fake = makeFakeConnectionFactory();
  const manager = new TenantConnectionManager({
    masterDbUri: "mongodb+srv://user:pass@cluster.mongodb.net/tenantos_master?w=majority",
    maxConnections: 5,
    createConnectionFn: fake.createConnectionFn,
  });

  const acme = { id: "1", subdomain: "acme", dbName: "tenantos_tenant_acme" };
  const [c1, c2, c3] = await Promise.all([
    manager.getTenantConnection(acme),
    manager.getTenantConnection(acme),
    manager.getTenantConnection(acme),
  ]);

  assert.equal(c1, c2);
  assert.equal(c2, c3);
  assert.equal(fake.calls.length, 1);
  assert.equal(c1.name, "tenantos_tenant_acme");

  const stats = manager.getPoolStats();
  assert.equal(stats.activeCount, 1);
  assert.equal(stats.counters.created, 1);
  assert.equal(stats.counters.hits, 2);

  await manager.closeAllConnections();
});

test("TenantConnectionManager refuses to connect a tenant to the Master DB", async () => {
  const fake = makeFakeConnectionFactory();
  const manager = new TenantConnectionManager({
    masterDbUri: "mongodb://127.0.0.1:27017/tenantos_master",
    createConnectionFn: fake.createConnectionFn,
  });

  await assert.rejects(
    () =>
      manager.getTenantConnection({
        id: "evil",
        subdomain: "evil",
        dbName: "tenantos_master",
      }),
    /Master DB/
  );
  assert.equal(fake.calls.length, 0);
});

test("TenantConnectionManager evicts least-recently-used connection at maxConnections", async () => {
  const fake = makeFakeConnectionFactory();
  const manager = new TenantConnectionManager({
    masterDbUri: "mongodb://127.0.0.1:27017/tenantos_master",
    maxConnections: 2,
    createConnectionFn: fake.createConnectionFn,
  });

  const t1 = { id: "1", subdomain: "t1", dbName: "tenantos_tenant_t1" };
  const t2 = { id: "2", subdomain: "t2", dbName: "tenantos_tenant_t2" };
  const t3 = { id: "3", subdomain: "t3", dbName: "tenantos_tenant_t3" };

  await manager.getTenantConnection(t1);
  await manager.getTenantConnection(t2);
  // Touch t1 so t2 becomes least-recently-used
  await manager.getTenantConnection(t1);
  await manager.getTenantConnection(t3);

  assert.deepEqual(fake.closed, ["tenantos_tenant_t2"]);
  assert.equal(manager.getPoolStats().activeCount, 2);
  assert.equal(manager.getPoolStats().counters.evicted, 1);

  await manager.closeAllConnections();
});

test("TenantConnectionManager closes connections exceeding idle TTL", async () => {
  let fakeNow = 1_000_000;
  const fake = makeFakeConnectionFactory();
  const manager = new TenantConnectionManager({
    masterDbUri: "mongodb://127.0.0.1:27017/tenantos_master",
    idleTtlMs: 60_000,
    nowFn: () => fakeNow,
    createConnectionFn: fake.createConnectionFn,
  });

  const acme = { id: "1", subdomain: "acme", dbName: "tenantos_tenant_acme" };
  const globex = { id: "2", subdomain: "globex", dbName: "tenantos_tenant_globex" };

  await manager.getTenantConnection(acme);
  fakeNow += 40_000;
  await manager.getTenantConnection(globex);
  fakeNow += 30_000; // acme idle 70s (>60s), globex idle 30s (<60s)

  const closedCount = await manager.cleanupIdleConnections();
  assert.equal(closedCount, 1);
  assert.deepEqual(fake.closed, ["tenantos_tenant_acme"]);
  assert.equal(manager.getPoolStats().activeCount, 1);

  await manager.closeAllConnections();
});
