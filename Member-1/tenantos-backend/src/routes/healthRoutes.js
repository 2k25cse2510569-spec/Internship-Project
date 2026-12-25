const express = require("express");

function createHealthRoutes({
  isMasterConnectedFn,
  connectionManager,
  tenantCache,
  usageService,
  tenantRateLimiter,
  adminKeyGuard,
}) {
  const router = express.Router();

  router.get("/", (_req, res) => {
    const masterConnected = isMasterConnectedFn();
    const pool = connectionManager.getPoolStats();

    res.status(masterConnected ? 200 : 503).json({
      success: masterConnected,
      service: "tenantos-backend-core",
      status: masterConnected ? "healthy" : "degraded",
      uptimeSeconds: Math.floor(process.uptime()),
      masterDb: {
        connected: masterConnected,
      },
      pool: {
        activeConnections: pool.activeCount,
        maxConnections: pool.maxConnections,
      },
    });
  });

  router.get("/pool", adminKeyGuard, (_req, res) => {
    res.json({
      success: true,
      data: {
        pool: connectionManager.getPoolStats(),
        tenantCache: tenantCache ? tenantCache.getStats() : null,
        usageBuffer: usageService ? usageService.getBufferStats() : null,
        rateLimiter: tenantRateLimiter ? tenantRateLimiter.getStats() : null,
      },
    });
  });

  return router;
}

module.exports = {
  createHealthRoutes,
};
