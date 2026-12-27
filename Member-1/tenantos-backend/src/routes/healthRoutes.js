const express = require("express");

function createHealthRoutes({
  isMasterConnectedFn,
  isShuttingDownFn = () => false,
  connectionManager,
  tenantCache,
  usageService,
  tenantRateLimiter,
  adminKeyGuard,
}) {
  const router = express.Router();

  // Lightweight process liveness probe (zero DB calls)
  router.get("/live", (_req, res) => {
    res.status(200).json({
      success: true,
      status: "alive",
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  // Readiness probe: ready only when Master DB is connected and server is not draining
  router.get("/ready", (_req, res) => {
    const masterConnected = isMasterConnectedFn();
    const shuttingDown = isShuttingDownFn();
    const ready = masterConnected && !shuttingDown;

    res.status(ready ? 200 : 503).json({
      success: ready,
      status: shuttingDown ? "draining" : masterConnected ? "ready" : "not_ready",
      checks: {
        masterDb: masterConnected,
        acceptingTraffic: !shuttingDown,
      },
    });
  });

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
