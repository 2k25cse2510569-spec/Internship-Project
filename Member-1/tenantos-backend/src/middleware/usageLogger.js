/**
 * Non-blocking per-tenant API usage logging middleware (Week 3-4).
 * Uses res.on("finish") and delegates to UsageService's in-memory buffer.
 */
function createUsageLogger({ usageService }) {
  return function usageLogger(req, res, next) {
    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
      if (!req.tenant) return;
      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

      usageService.record({
        tenantId: req.tenant.id,
        subdomain: req.tenant.subdomain,
        method: req.method,
        path: req.baseUrl ? `${req.baseUrl}${req.path}` : req.path,
        statusCode: res.statusCode,
        responseTimeMs: Math.round(elapsedMs * 100) / 100,
      });
    });

    next();
  };
}

module.exports = {
  createUsageLogger,
};
