const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const { loadConfig } = require("../src/config/env");
const { createApp } = require("../src/app");
const { UsageService } = require("../src/services/usageService");

function httpJson({ port, path, method = "GET", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: {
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
        res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(raw) }));
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("UsageService.getTenantTotals builds expected aggregation pipeline and validates dates", async () => {
  let capturedPipeline = null;
  const fakeModel = {
    async aggregate(pipeline) {
      capturedPipeline = pipeline;
      return [{ subdomain: "acme", totalRequests: 120, avgResponseTimeMs: 14.5, errorRate: 0.05 }];
    },
  };

  const service = new UsageService({ UsageSummaryModel: fakeModel, flushIntervalMs: 0 });
  const rows = await service.getTenantTotals({
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-31T23:59:59.999Z",
    unsyncedOnly: true,
  });

  assert.equal(rows.length, 1);
  assert.equal(capturedPipeline.length, 4);
  assert.equal(capturedPipeline[0].$match.syncedToBilling, false);
  assert.ok(capturedPipeline[0].$match.windowStart.$gte instanceof Date);
  assert.ok(capturedPipeline[0].$match.windowStart.$lte instanceof Date);
  assert.equal(capturedPipeline[1].$group._id, "$subdomain");

  await assert.rejects(
    () => service.getTenantTotals({ from: "not-a-date" }),
    (err) => err.statusCode === 400 && err.code === "INVALID_DATE_RANGE"
  );
});

test("UsageService.markBucketsSynced validates IDs and updates only unsynced buckets", async () => {
  const calls = [];
  const fakeModel = {
    async updateMany(filter, update) {
      calls.push({ filter, update });
      return { matchedCount: 2, modifiedCount: 2 };
    },
  };

  const service = new UsageService({ UsageSummaryModel: fakeModel, flushIntervalMs: 0 });
  await assert.rejects(
    () => service.markBucketsSynced([]),
    (err) => err.statusCode === 400 && err.code === "INVALID_BUCKET_IDS"
  );
  await assert.rejects(
    () => service.markBucketsSynced(["bad-id"]),
    (err) => err.statusCode === 400 && err.code === "INVALID_BUCKET_IDS"
  );

  const res = await service.markBucketsSynced([
    "660000000000000000000001",
    "660000000000000000000002",
  ]);
  assert.equal(res.modifiedCount, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].filter.syncedToBilling, false);
  assert.equal(calls[0].update.$set.syncedToBilling, true);
  assert.ok(calls[0].update.$set.syncedAt instanceof Date);
});

test("Usage /totals and /ack routes enforce admin key and return structured responses", async () => {
  const adminKey = "usage-sync-admin-key";
  const usageService = new UsageService({
    flushIntervalMs: 0,
    UsageSummaryModel: {
      async aggregate() {
        return [{ subdomain: "acme", totalRequests: 42, avgResponseTimeMs: 9.2, errorRate: 0 }];
      },
      async updateMany() {
        return { matchedCount: 1, modifiedCount: 1 };
      },
    },
  });

  const app = createApp({
    config: loadConfig({ internalAdminKey: adminKey, nodeEnv: "test" }),
    tenantService: {},
    connectionManager: { getPoolStats: () => ({ activeCount: 0, maxConnections: 25 }) },
    usageService,
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();

  try {
    const denied = await httpJson({ port, path: "/api/v1/admin/usage/totals" });
    assert.equal(denied.status, 403);

    const totals = await httpJson({
      port,
      path: "/api/v1/admin/usage/totals?unsyncedOnly=true",
      headers: { "x-internal-admin-key": adminKey },
    });
    assert.equal(totals.status, 200);
    assert.equal(totals.json.data[0].subdomain, "acme");

    const badAck = await httpJson({
      port,
      path: "/api/v1/admin/usage/ack",
      method: "POST",
      headers: { "x-internal-admin-key": adminKey },
      body: { bucketIds: [] },
    });
    assert.equal(badAck.status, 400);

    const ackOk = await httpJson({
      port,
      path: "/api/v1/admin/usage/ack",
      method: "POST",
      headers: { "x-internal-admin-key": adminKey },
      body: { bucketIds: ["660000000000000000000001"] },
    });
    assert.equal(ackOk.status, 200);
    assert.equal(ackOk.json.data.modifiedCount, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
