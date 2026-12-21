const test = require("node:test");
const assert = require("node:assert/strict");
const {
  deriveTenantDbName,
  buildTenantDbUri,
  extractDbNameFromUri,
  maskMongoUri,
} = require("../src/utils/mongoUri");

test("deriveTenantDbName builds deterministic safe database names capped at 63 chars", () => {
  assert.equal(deriveTenantDbName("tenantos_tenant_", "acme"), "tenantos_tenant_acme");
  const longName = deriveTenantDbName("tenantos_tenant_", "a".repeat(80));
  assert.equal(longName.length, 63);
});

test("buildTenantDbUri swaps only DB name for Atlas mongodb+srv:// URIs", () => {
  const atlasUri =
    "mongodb+srv://admin:s3cr3t@cluster0.abcde.mongodb.net/tenantos_master?retryWrites=true&w=majority&appName=TenantOS";
  const tenantUri = buildTenantDbUri(atlasUri, "tenantos_tenant_acme");

  assert.equal(
    tenantUri,
    "mongodb+srv://admin:s3cr3t@cluster0.abcde.mongodb.net/tenantos_tenant_acme?retryWrites=true&w=majority&appName=TenantOS"
  );
  assert.equal(extractDbNameFromUri(tenantUri), "tenantos_tenant_acme");
});

test("buildTenantDbUri works for local mongodb:// URIs without existing db path", () => {
  const localUri = "mongodb://127.0.0.1:27017";
  assert.equal(buildTenantDbUri(localUri, "tenantos_tenant_globex"), "mongodb://127.0.0.1:27017/tenantos_tenant_globex");
});

test("buildTenantDbUri rejects invalid URI schemes and db names", () => {
  assert.throws(() => buildTenantDbUri("http://localhost:27017/db", "valid_db"));
  assert.throws(() => buildTenantDbUri("mongodb://127.0.0.1:27017/master", "bad/name"));
});

test("maskMongoUri redacts username and password credentials", () => {
  const atlasUri = "mongodb+srv://user:superSecretPass@cluster0.abcde.mongodb.net/tenantos_master?w=majority";
  const masked = maskMongoUri(atlasUri);
  assert.equal(masked.includes("superSecretPass"), false);
  assert.equal(masked.includes("***:***"), true);
});
