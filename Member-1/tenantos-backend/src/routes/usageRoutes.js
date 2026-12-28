const express = require("express");

/**
 * Read-only API usage summary routes for Member 2's Stripe metered billing cron job.
 */
function createUsageRoutes({ usageService, adminKeyGuard }) {
  const router = express.Router();

  router.use(adminKeyGuard);

  router.get("/", async (req, res) => {
    const { subdomain, from, to, unsyncedOnly } = req.query;
    const rows = await usageService.getUsageSummary({
      subdomain,
      from,
      to,
      unsyncedOnly: unsyncedOnly === "true",
    });

    res.json({
      success: true,
      count: rows.length,
      buffer: usageService.getBufferStats(),
      data: rows,
    });
  });

  router.get("/totals", async (req, res) => {
    const { from, to, unsyncedOnly } = req.query;
    const totals = await usageService.getTenantTotals({
      from,
      to,
      unsyncedOnly: unsyncedOnly === "true",
    });

    res.json({
      success: true,
      count: totals.length,
      data: totals,
    });
  });

  router.post("/ack", async (req, res) => {
    const result = await usageService.markBucketsSynced(req.body?.bucketIds);
    res.json({
      success: true,
      message: "Usage buckets marked as synced to billing.",
      data: result,
    });
  });

  router.post("/flush", async (_req, res) => {
    const result = await usageService.flush();
    res.json({
      success: true,
      message: "Usage buffer flushed to Master DB.",
      data: result,
    });
  });

  return router;
}

module.exports = {
  createUsageRoutes,
};
