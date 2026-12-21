const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeHostname,
  extractSubdomainFromHost,
  resolveTenantSubdomainFromRequest,
  isReservedSubdomain,
} = require("../src/utils/subdomain");

test("normalizeHostname strips ports, brackets, whitespace, and trailing dots", () => {
  assert.equal(normalizeHostname("Acme.Localhost:5000"), "acme.localhost");
  assert.equal(normalizeHostname("acme.tenantos.com."), "acme.tenantos.com");
  assert.equal(normalizeHostname("[::1]:5000"), "::1");
  assert.equal(normalizeHostname("acme.localhost, proxy.local"), "acme.localhost");
});

test("extractSubdomainFromHost resolves valid wildcard subdomains", () => {
  assert.deepEqual(extractSubdomainFromHost("acme.localhost:5000", "localhost"), {
    subdomain: "acme",
    source: "host",
    reason: null,
  });

  assert.deepEqual(extractSubdomainFromHost("company-a.tenantos.com", "tenantos.com"), {
    subdomain: "company-a",
    source: "host",
    reason: null,
  });
});

test("extractSubdomainFromHost rejects root, IP, nested, mismatched, and reserved hosts", () => {
  assert.equal(extractSubdomainFromHost("localhost:5000", "localhost").reason, "ROOT_OR_IP_HOST");
  assert.equal(extractSubdomainFromHost("127.0.0.1:5000", "localhost").reason, "ROOT_OR_IP_HOST");
  assert.equal(extractSubdomainFromHost("[::1]:5000", "localhost").reason, "ROOT_OR_IP_HOST");
  assert.equal(extractSubdomainFromHost("a.b.localhost", "localhost").reason, "NESTED_SUBDOMAIN_NOT_ALLOWED");
  assert.equal(extractSubdomainFromHost("evil.com", "tenantos.com").reason, "DOMAIN_MISMATCH");
  assert.equal(extractSubdomainFromHost("admin.localhost", "localhost").reason, "RESERVED_SUBDOMAIN");
  assert.equal(extractSubdomainFromHost("-bad.localhost", "localhost").reason, "INVALID_SUBDOMAIN_FORMAT");
  assert.equal(isReservedSubdomain("WWW"), true);
});

test("resolveTenantSubdomainFromRequest supports dev header fallback only when enabled", () => {
  const req = {
    headers: {
      host: "localhost:5000",
      "x-tenant-subdomain": "acme",
    },
    get(name) {
      return this.headers[name.toLowerCase()];
    },
  };

  assert.equal(
    resolveTenantSubdomainFromRequest(req, { baseDomain: "localhost", allowTenantHeader: false }).subdomain,
    null
  );
  assert.deepEqual(
    resolveTenantSubdomainFromRequest(req, { baseDomain: "localhost", allowTenantHeader: true }),
    { subdomain: "acme", source: "header", reason: null }
  );
});

test("resolveTenantSubdomainFromRequest does not let header override reserved host subdomain", () => {
  const req = {
    headers: {
      host: "admin.localhost:5000",
      "x-tenant-subdomain": "acme",
    },
    get(name) {
      return this.headers[name.toLowerCase()];
    },
  };

  const result = resolveTenantSubdomainFromRequest(req, {
    baseDomain: "localhost",
    allowTenantHeader: true,
  });
  assert.equal(result.subdomain, null);
  assert.equal(result.reason, "RESERVED_SUBDOMAIN");
});
