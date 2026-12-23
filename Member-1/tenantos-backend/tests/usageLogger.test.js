const test = require("node:test");
const assert = require("node:assert/strict");
const { UsageService, truncateToUtcHour } = require("../src/services/usageService");

test("truncateToUtcHour rounds down to exact UTC hour boundary", () => {
  const input = new Date("2026-12-21T14:37:45.123Z");
  assert.equal(truncateToUtcHour(input).toISOString(), "2026-12-21T14:00:00.000Z");
});

test("UsageService aggregates requests in memory and flushes via bulkWrite $inc", async () => {
  const bulkCalls = [];
  const fakeSummaryModel = {
    async bulkWrite(ops, opts) {
      bulkCalls.push({ ops, opts });
    },
  };

  const service = new UsageService({ UsageSummaryModel: fakeSummaryModel, flushIntervalMs: 0 });
  const ts = new Date("2026-12-21T14:10:00.000Z");

  service.record({
    tenantId: "660000000000000000000001",
    subdomain: "acme",
    method: "GET",
    path: "/api/v1/workspace/items",
    statusCode: 200,
    responseTimeMs: 12,
    timestamp: ts,
  });
  service.record({
    tenantId: "660000000000000000000001",
    subdomain: "acme",
    method: "GET",
    path: "/api/v1/workspace/items",
    statusCode: 403,
    responseTimeMs: 5,
    timestamp: ts,
  });

  const result = await service.flush();
  assert.deepEqual(result, { flushedBuckets: 1, flushedRawEvents: 0 });
  assert.equal(bulkCalls.length, 1);

  const inc = bulkCalls[0].ops[0].updateOne.update.$inc;
  assert.equal(inc.requestCount, 2);
  assert.equal(inc.status2xx, 1);
  assert.equal(inc.status4xx, 1);
  assert.equal(inc.status5xx, 0);
  assert.equal(inc.totalResponseTimeMs, 17);
  assert.equal(service.getBufferStats().bufferedBuckets, 0);
});

test("UsageService retains buffered counts when flush fails so data can be retried", async () => {
  let shouldFail = true;
  const fakeSummaryModel = {
    async bulkWrite() {
      if (shouldFail) throw new Error("Transient Atlas error");
    },
  };

  const service = new UsageService({ UsageSummaryModel: fakeSummaryModel, flushIntervalMs: 0 });
  service.record({
    tenantId: "660000000000000000000001",
    subdomain: "acme",
    method: "GET",
    path: "/api/v1/tenant/config",
    statusCode: 200,
    responseTimeMs: 8,
  });

  await assert.rejects(() => service.flush(), /Transient Atlas error/);
  assert.equal(service.getBufferStats().bufferedBuckets, 1);
  assert.equal(service.getBufferStats().flushErrors, 1);

  shouldFail = false;
  const retryResult = await service.flush();
  assert.equal(retryResult.flushedBuckets, 1);
  assert.equal(service.getBufferStats().bufferedBuckets, 0);
});
