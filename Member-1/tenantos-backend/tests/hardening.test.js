const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { loadConfig, validateConfig } = require("../src/config/env");
const { requestIdMiddleware } = require("../src/middleware/requestId");
const { TenantService } = require("../src/services/tenantService");
const { TenantCache } = require("../src/db/tenantCache");

test("requestIdMiddleware generates UUID v4 when header missing or unsafe", () => {
  const run = (incoming) => {
    const headers = {};
    const req = {
      headers: incoming ? { "x-request-id": incoming } : {},
      get(name) {
        return this.headers[name.toLowerCase()];
      },
    };
    const res = {
      setHeader(name, value) {
        headers[name] = value;
      },
    };
    let called = false;
    requestIdMiddleware(req, res, () => {
      called = true;
    });
    return { req, headers, called };
  };

  const generated = run(null);
  assert.equal(generated.called, true);
  assert.match(generated.req.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(generated.headers["X-Request-Id"], generated.req.requestId);

  const reused = run("req_trace-123.abc");
  assert.equal(reused.req.requestId, "req_trace-123.abc");
  assert.equal(reused.headers["X-Request-Id"], "req_trace-123.abc");

  const sanitized = run("bad header with spaces\r\nInjected: 1");
  assert.notEqual(sanitized.req.requestId, "bad header with spaces\r\nInjected: 1");
  assert.match(sanitized.req.requestId, /^[0-9a-f-]{36}$/i);
});

test("validateConfig rejects unsafe production settings and malformed keys", () => {
  const badScheme = loadConfig({ masterDbUri: "http://localhost:27017/master" });
  assert.throws(() => validateConfig(badScheme), /MASTER_DB_URI/);

  const badEncKey = loadConfig({ encryptionKey: "not-hex" });
  assert.throws(() => validateConfig(badEncKey), /ENCRYPTION_KEY/);

  const unsafeProd = loadConfig({
    nodeEnv: "production",
    masterDbUri: "mongodb+srv://u:p@cluster.mongodb.net/tenantos_master",
    jwtSecret: "replace-with-strong-shared-secret-min-32-chars",
    internalAdminKey: "short",
    allowTenantHeader: true,
  });
  assert.throws(() => validateConfig(unsafeProd), (err) => {
    assert.equal(err.code, "INVALID_CONFIG");
    assert.equal(err.details.length, 3);
    return true;
  });

  const safeProd = loadConfig({
    nodeEnv: "production",
    masterDbUri: "mongodb+srv://u:p@cluster.mongodb.net/tenantos_master",
    jwtSecret: crypto.randomBytes(32).toString("hex"),
    internalAdminKey: crypto.randomBytes(16).toString("hex"),
    allowTenantHeader: false,
    encryptionKey: crypto.randomBytes(32).toString("hex"),
  });
  assert.equal(validateConfig(safeProd), safeProd);
});

test("TenantService.touchLastAccessed debounces Master DB updates per tenant", async () => {
  let fakeNow = 10_000;
  const updates = [];
  const fakeModel = {
    async updateOne(filter, update) {
      updates.push({ filter, update });
    },
  };

  const service = new TenantService({
    TenantModel: fakeModel,
    tenantCache: new TenantCache(30_000),
    connectionManager: null,
    config: loadConfig(),
    lastAccessDebounceMs: 60_000,
    nowFn: () => fakeNow,
  });

  assert.equal(service.touchLastAccessed("Acme"), true);
  assert.equal(service.touchLastAccessed("acme"), false); // debounced within 60s
  assert.equal(service.touchLastAccessed("globex"), true); // different tenant unaffected

  fakeNow += 60_001;
  assert.equal(service.touchLastAccessed("acme"), true); // allowed again after debounce window

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.length, 3);
  assert.deepEqual(updates[0].filter, { subdomain: "acme" });
  assert.deepEqual(updates[1].filter, { subdomain: "globex" });
  assert.deepEqual(updates[2].filter, { subdomain: "acme" });
});
