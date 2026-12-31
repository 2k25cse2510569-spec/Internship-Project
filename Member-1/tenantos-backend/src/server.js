const { loadConfig, validateConfig } = require("./config/env");
const { connectMasterDb, closeMasterDb, isMasterConnected } = require("./db/masterConnection");
const { TenantCache } = require("./db/tenantCache");
const { TenantConnectionManager } = require("./db/connectionManager");
const { getTenantModel } = require("./models/master/Tenant");
const { getTenantUsageSummaryModel } = require("./models/master/TenantUsageSummary");
const { getApiUsageLogModel } = require("./models/master/ApiUsageLog");
const { TenantService } = require("./services/tenantService");
const { UsageService } = require("./services/usageService");
const { createTenantRateLimiter } = require("./middleware/tenantRateLimiter");
const { createApp } = require("./app");
const { logger } = require("./utils/logger");

async function bootstrap() {
  const config = validateConfig(loadConfig());

  const masterConn = await connectMasterDb(config);
  const TenantModel = getTenantModel(masterConn);
  const UsageSummaryModel = getTenantUsageSummaryModel(masterConn);
  const ApiUsageLogModel = config.usageLogRawEvents
    ? getApiUsageLogModel(masterConn, config.usageRawLogTtlDays)
    : null;

  const tenantCache = new TenantCache(config.tenantCacheTtlMs);
  tenantCache.startCleanupLoop();
  const connectionManager = new TenantConnectionManager({
    masterDbUri: config.masterDbUri,
    masterDbName: masterConn.name,
    maxConnections: config.maxTenantConnections,
    idleTtlMs: config.tenantConnIdleTtlMs,
    cleanupIntervalMs: config.tenantConnCleanupIntervalMs,
    poolSize: config.tenantPoolSize,
    serverSelectionTimeoutMs: config.mongoServerSelectionTimeoutMs,
    encryptionKey: config.encryptionKey,
    isProd: config.isProd,
  });
  connectionManager.startCleanupLoop();

  const tenantService = new TenantService({
    TenantModel,
    tenantCache,
    connectionManager,
    config,
  });

  const usageService = new UsageService({
    UsageSummaryModel,
    ApiUsageLogModel,
    flushIntervalMs: config.usageFlushIntervalMs,
    maxBufferSize: config.usageBufferMaxSize,
    logRawEvents: config.usageLogRawEvents,
  });
  usageService.startFlushLoop();

  const tenantRateLimiter = createTenantRateLimiter({
    enabled: config.rateLimitEnabled,
    windowMs: config.rateLimitWindowMs,
    planLimits: {
      free: config.rateLimitFree,
      starter: config.rateLimitStarter,
      pro: config.rateLimitPro,
      enterprise: config.rateLimitEnterprise,
    },
  });
  tenantRateLimiter.startCleanupLoop();

  let shuttingDown = false;

  const app = createApp({
    config,
    tenantService,
    connectionManager,
    usageService,
    tenantCache,
    tenantRateLimiter,
    isMasterConnectedFn: isMasterConnected,
    isShuttingDownFn: () => shuttingDown,
  });

  const server = app.listen(config.port, () => {
    logger.info("TenantOS Backend Core listening", {
      port: config.port,
      baseDomain: config.baseDomain,
      allowTenantHeader: config.allowTenantHeader,
      nodeEnv: config.nodeEnv,
      rateLimitEnabled: config.rateLimitEnabled,
    });
  });

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Graceful shutdown started", { signal });

    server.close();
    tenantCache.stopCleanupLoop();
    tenantRateLimiter.stopCleanupLoop();
    usageService.stopFlushLoop();

    try {
      await usageService.flush();
      logger.info("Usage buffer flushed on shutdown");
    } catch (err) {
      logger.error("Failed to flush usage buffer on shutdown", { error: err });
    }

    await connectionManager.closeAllConnections();
    await closeMasterDb();
    logger.info("Shutdown complete");
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  logger.error("Failed to start TenantOS Backend Core", { error: err });
  process.exit(1);
});
