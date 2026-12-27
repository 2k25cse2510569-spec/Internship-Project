const express = require("express");
const cors = require("cors");
const { createAttachTenantMetadata, createAttachTenantConnection } = require("./middleware/tenantResolver");
const { createTenantBoundaryGuard } = require("./middleware/tenantBoundaryGuard");
const { createTenantRateLimiter } = require("./middleware/tenantRateLimiter");
const { createUsageLogger } = require("./middleware/usageLogger");
const { createAdminKeyGuard } = require("./middleware/adminAuth");
const { requestIdMiddleware } = require("./middleware/requestId");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const { createHealthRoutes } = require("./routes/healthRoutes");
const { createTenantRoutes } = require("./routes/tenantRoutes");
const { createWorkspaceRoutes } = require("./routes/workspaceRoutes");
const { createUsageRoutes } = require("./routes/usageRoutes");
const { normalizeHostname } = require("./utils/subdomain");

function buildCorsOriginChecker(config) {
  const explicit = new Set(config.corsAllowedOrigins.map((origin) => origin.toLowerCase()));
  const baseDomain = normalizeHostname(config.baseDomain);

  return function originChecker(origin, callback) {
    // Allow non-browser clients (curl, Postman, server-to-server) with no Origin header
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.toLowerCase();
    if (explicit.has(normalizedOrigin)) return callback(null, true);

    try {
      const parsed = new URL(origin);
      const hostname = normalizeHostname(parsed.hostname);
      const isPlatformHost = hostname === baseDomain || hostname.endsWith(`.${baseDomain}`);
      if (isPlatformHost && (!config.isProd || parsed.protocol === "https:")) {
        return callback(null, true);
      }
    } catch {
      return callback(null, false);
    }

    return callback(null, false);
  };
}

function createApp({
  config,
  tenantService,
  connectionManager,
  usageService,
  tenantCache,
  tenantRateLimiter = null,
  isMasterConnectedFn = () => true,
  isShuttingDownFn = () => false,
}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(requestIdMiddleware);

  app.use(
    cors({
      origin: buildCorsOriginChecker(config),
      credentials: true,
      allowedHeaders: [
        "Content-Type",
        "Authorization",
        "X-Tenant-Subdomain",
        "X-Internal-Admin-Key",
        "X-Request-Id",
      ],
      exposedHeaders: [
        "X-Request-Id",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "Retry-After",
      ],
    })
  );

  app.use(express.json({ limit: "1mb" }));

  const limiter =
    tenantRateLimiter ||
    createTenantRateLimiter({
      enabled: config.rateLimitEnabled,
      windowMs: config.rateLimitWindowMs,
      planLimits: {
        free: config.rateLimitFree,
        starter: config.rateLimitStarter,
        pro: config.rateLimitPro,
        enterprise: config.rateLimitEnterprise,
      },
      cleanupIntervalMs: 0,
    });

  const adminKeyGuard = createAdminKeyGuard({ config });
  const attachTenantMetadata = createAttachTenantMetadata({ tenantService, config });
  const attachTenantConnection = createAttachTenantConnection({ connectionManager });
  const requireBoundaryGuard = createTenantBoundaryGuard({ config, required: true });
  const optionalBoundaryGuard = createTenantBoundaryGuard({ config, required: false });
  const usageLogger = createUsageLogger({ usageService });

  app.get("/", (_req, res) => {
    res.json({
      success: true,
      service: "TenantOS Backend Core (Member 1)",
      baseDomain: config.baseDomain,
      docs: {
        health: "GET /health",
        poolStats: "GET /health/pool (admin key)",
        tenantConfig: "GET /api/v1/tenant/config (wildcard subdomain)",
        masterTenants: "GET|POST /api/v1/master/tenants (admin key)",
        workspaceItems: "GET|POST|DELETE /api/v1/workspace/items (subdomain + Bearer JWT)",
        usageSummary: "GET /api/v1/admin/usage (admin key)",
      },
    });
  });

  app.use(
    "/health",
    createHealthRoutes({
      isMasterConnectedFn,
      isShuttingDownFn,
      connectionManager,
      tenantCache,
      usageService,
      tenantRateLimiter: limiter,
      adminKeyGuard,
    })
  );

  app.use(
    "/api/v1",
    createTenantRoutes({
      tenantService,
      attachTenantMetadata,
      tenantRateLimitMiddleware: limiter.middleware,
      optionalBoundaryGuard,
      usageLogger,
      adminKeyGuard,
    })
  );

  app.use(
    "/api/v1/workspace",
    createWorkspaceRoutes({
      attachTenantMetadata,
      tenantRateLimitMiddleware: limiter.middleware,
      requireBoundaryGuard,
      usageLogger,
      attachTenantConnection,
    })
  );

  app.use(
    "/api/v1/admin/usage",
    createUsageRoutes({
      usageService,
      adminKeyGuard,
    })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = {
  createApp,
  buildCorsOriginChecker,
};
