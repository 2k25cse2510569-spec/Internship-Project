const dotenv = require("dotenv");

dotenv.config({ quiet: true });

function toInt(value, fallback) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function toBool(value, fallback) {
  if (value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  return fallback;
}

function toList(value) {
  if (!value) return [];
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadConfig(overrides = {}) {
  const nodeEnv = overrides.nodeEnv || process.env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";

  return Object.freeze({
    nodeEnv,
    isProd,
    port: toInt(overrides.port ?? process.env.PORT, 5000),
    baseDomain: String(overrides.baseDomain ?? process.env.BASE_DOMAIN ?? "localhost")
      .trim()
      .toLowerCase()
      .replace(/^\.+|\.+$/g, ""),
    allowTenantHeader: toBool(
      overrides.allowTenantHeader ?? process.env.ALLOW_TENANT_HEADER,
      !isProd
    ),
    masterDbUri:
      overrides.masterDbUri ??
      process.env.MASTER_DB_URI ??
      "mongodb://127.0.0.1:27017/tenantos_master",
    tenantDbPrefix: String(
      overrides.tenantDbPrefix ?? process.env.TENANT_DB_PREFIX ?? "tenantos_tenant_"
    ).trim(),
    maxTenantConnections: toInt(
      overrides.maxTenantConnections ?? process.env.MAX_TENANT_CONNECTIONS,
      25
    ),
    tenantConnIdleTtlMs: toInt(
      overrides.tenantConnIdleTtlMs ?? process.env.TENANT_CONN_IDLE_TTL_MS,
      15 * 60 * 1000
    ),
    tenantConnCleanupIntervalMs: toInt(
      overrides.tenantConnCleanupIntervalMs ?? process.env.TENANT_CONN_CLEANUP_INTERVAL_MS,
      60 * 1000
    ),
    tenantPoolSize: toInt(overrides.tenantPoolSize ?? process.env.TENANT_POOL_SIZE, 5),
    mongoServerSelectionTimeoutMs: toInt(
      overrides.mongoServerSelectionTimeoutMs ?? process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS,
      8000
    ),
    tenantCacheTtlMs: toInt(
      overrides.tenantCacheTtlMs ?? process.env.TENANT_CACHE_TTL_MS,
      30 * 1000
    ),
    jwtSecret: overrides.jwtSecret ?? process.env.JWT_SECRET ?? "",
    encryptionKey: overrides.encryptionKey ?? process.env.ENCRYPTION_KEY ?? "",
    internalAdminKey: overrides.internalAdminKey ?? process.env.INTERNAL_ADMIN_KEY ?? "",
    usageFlushIntervalMs: toInt(
      overrides.usageFlushIntervalMs ?? process.env.USAGE_FLUSH_INTERVAL_MS,
      15 * 1000
    ),
    usageBufferMaxSize: toInt(
      overrides.usageBufferMaxSize ?? process.env.USAGE_BUFFER_MAX_SIZE,
      500
    ),
    usageLogRawEvents: toBool(
      overrides.usageLogRawEvents ?? process.env.USAGE_LOG_RAW_EVENTS,
      false
    ),
    usageRawLogTtlDays: toInt(
      overrides.usageRawLogTtlDays ?? process.env.USAGE_RAW_LOG_TTL_DAYS,
      30
    ),
    rateLimitEnabled: toBool(
      overrides.rateLimitEnabled ?? process.env.RATE_LIMIT_ENABLED,
      true
    ),
    rateLimitWindowMs: toInt(
      overrides.rateLimitWindowMs ?? process.env.RATE_LIMIT_WINDOW_MS,
      60 * 1000
    ),
    rateLimitFree: toInt(overrides.rateLimitFree ?? process.env.RATE_LIMIT_FREE, 60),
    rateLimitStarter: toInt(overrides.rateLimitStarter ?? process.env.RATE_LIMIT_STARTER, 180),
    rateLimitPro: toInt(overrides.rateLimitPro ?? process.env.RATE_LIMIT_PRO, 600),
    rateLimitEnterprise: toInt(
      overrides.rateLimitEnterprise ?? process.env.RATE_LIMIT_ENTERPRISE,
      2000
    ),
    corsAllowedOrigins: overrides.corsAllowedOrigins ?? toList(process.env.CORS_ALLOWED_ORIGINS),
  });
}

module.exports = {
  loadConfig,
  toInt,
  toBool,
  toList,
};
