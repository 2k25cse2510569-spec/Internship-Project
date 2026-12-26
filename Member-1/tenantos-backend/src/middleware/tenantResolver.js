const { resolveTenantSubdomainFromRequest } = require("../utils/subdomain");
const { AppError } = require("./errorHandler");

const REASON_MESSAGES = {
  MISSING_HOST: "Missing Host header; cannot identify tenant workspace.",
  ROOT_OR_IP_HOST: "No tenant subdomain provided in request hostname.",
  DOMAIN_MISMATCH: "Request host does not match the configured platform domain.",
  EMPTY_SUBDOMAIN: "Tenant subdomain cannot be empty.",
  NESTED_SUBDOMAIN_NOT_ALLOWED: "Nested subdomains are not allowed.",
  INVALID_SUBDOMAIN_FORMAT: "Tenant subdomain format is invalid.",
  RESERVED_SUBDOMAIN: "This subdomain is reserved and cannot be used as a tenant workspace.",
};

/**
 * Resolves tenant metadata from Master DB (via short-TTL cache) and attaches safe req.tenant.
 * Does NOT open a tenant DB connection yet — allowing JWT boundary checks to reject
 * cross-tenant attacks BEFORE touching the target tenant's database connection pool.
 */
function createAttachTenantMetadata({ tenantService, config }) {
  return async function attachTenantMetadata(req, _res, next) {
    const resolved = resolveTenantSubdomainFromRequest(req, {
      baseDomain: config.baseDomain,
      allowTenantHeader: config.allowTenantHeader,
    });

    if (!resolved.subdomain) {
      return next(
        new AppError(
          400,
          resolved.reason || "INVALID_TENANT",
          REASON_MESSAGES[resolved.reason] || "Unable to resolve tenant subdomain."
        )
      );
    }

    const internalTenant = await tenantService.findBySubdomain(resolved.subdomain);
    if (!internalTenant) {
      return next(
        new AppError(
          404,
          "TENANT_NOT_FOUND",
          `Tenant workspace "${resolved.subdomain}" does not exist.`
        )
      );
    }

    if (internalTenant.status === "suspended") {
      return next(
        new AppError(
          403,
          "TENANT_SUSPENDED",
          `Tenant workspace "${resolved.subdomain}" is currently suspended.`
        )
      );
    }

    if (internalTenant.status === "provisioning") {
      return next(
        new AppError(
          503,
          "TENANT_PROVISIONING",
          `Tenant workspace "${resolved.subdomain}" is still being provisioned.`
        )
      );
    }

    req.tenantSource = resolved.source;
    req.tenant = tenantService.toPublicSnapshot(internalTenant);
    if (typeof tenantService.touchLastAccessed === "function") {
      tenantService.touchLastAccessed(internalTenant.subdomain);
    }
    // Keep internal record on a non-enumerable Symbol-like internal prop for connection opening only
    Object.defineProperty(req, "_internalTenantRecord", {
      value: internalTenant,
      enumerable: false,
      configurable: true,
    });

    return next();
  };
}

/**
 * Opens/reuses the tenant's isolated Mongoose connection pool and injects:
 * - req.tenantConnection (dedicated Mongoose Connection bound to tenant DB)
 * - req.getTenantModel(modelName, schema) helper
 */
function createAttachTenantConnection({ connectionManager }) {
  return async function attachTenantConnection(req, _res, next) {
    const internalTenant = req._internalTenantRecord;
    if (!internalTenant) {
      return next(
        new AppError(
          500,
          "TENANT_CONTEXT_MISSING",
          "Tenant metadata middleware must run before opening a tenant connection."
        )
      );
    }

    const conn = await connectionManager.getTenantConnection(internalTenant);
    req.tenantConnection = conn;
    req.getTenantModel = (modelName, schema) =>
      conn.models[modelName] || conn.model(modelName, schema);

    return next();
  };
}

module.exports = {
  createAttachTenantMetadata,
  createAttachTenantConnection,
};
