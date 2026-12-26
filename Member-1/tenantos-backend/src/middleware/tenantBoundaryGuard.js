const jwt = require("jsonwebtoken");
const { AppError } = require("./errorHandler");
const { logger } = require("../utils/logger");

function extractBearerToken(req) {
  const header = req.get?.("authorization") || req.headers?.authorization || "";
  if (!header) return null;
  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer") {
    return { invalidFormat: true, token: null };
  }
  return { invalidFormat: false, token: parts[1] };
}

/**
 * Week 2 Security Audit boundary guard.
 *
 * Verifies the JWT signature and strictly guarantees the token's tenantId
 * (and optional subdomain claim) matches the resolved request tenant context (req.tenant).
 * Runs BEFORE tenant DB connection acquisition so a forged or cross-tenant JWT
 * never touches another company's database pool.
 */
function createTenantBoundaryGuard({ config, required = true } = {}) {
  return function tenantBoundaryGuard(req, _res, next) {
    if (!req.tenant) {
      return next(
        new AppError(
          500,
          "TENANT_CONTEXT_MISSING",
          "Tenant metadata must be resolved before enforcing tenant JWT boundary."
        )
      );
    }

    const extracted = extractBearerToken(req);

    if (!extracted) {
      if (!required) return next();
      return next(
        new AppError(401, "AUTH_TOKEN_REQUIRED", "Authorization Bearer token is required.")
      );
    }

    if (extracted.invalidFormat) {
      return next(
        new AppError(401, "AUTH_HEADER_INVALID", "Authorization header must use Bearer <token>.")
      );
    }

    if (!config.jwtSecret) {
      return next(
        new AppError(500, "JWT_SECRET_MISSING", "Server JWT secret is not configured.")
      );
    }

    let decoded;
    try {
      decoded = jwt.verify(extracted.token, config.jwtSecret);
    } catch (err) {
      const code = err.name === "TokenExpiredError" ? "AUTH_TOKEN_EXPIRED" : "AUTH_TOKEN_INVALID";
      return next(new AppError(401, code, "Invalid or expired authentication token."));
    }

    if (!decoded || typeof decoded !== "object" || !decoded.tenantId) {
      logger.audit("MISSING_TENANT_CLAIM_BLOCKED", {
        requestId: req.requestId || null,
        targetTenantId: req.tenant.id,
        targetSubdomain: req.tenant.subdomain,
        path: req.originalUrl,
        method: req.method,
      });
      return next(
        new AppError(
          403,
          "TENANT_CLAIM_REQUIRED",
          "Authentication token is missing the required tenantId claim."
        )
      );
    }

    const tokenTenantId = String(decoded.tenantId);
    const requestTenantId = String(req.tenant.id);
    const tokenSubdomain = decoded.subdomain ? String(decoded.subdomain).toLowerCase() : null;
    const requestSubdomain = String(req.tenant.subdomain).toLowerCase();

    const tenantIdMismatch = tokenTenantId !== requestTenantId;
    const subdomainMismatch = Boolean(tokenSubdomain && tokenSubdomain !== requestSubdomain);

    if (tenantIdMismatch || subdomainMismatch) {
      logger.audit("CROSS_TENANT_ACCESS_BLOCKED", {
        requestId: req.requestId || null,
        tokenTenantId,
        tokenSubdomain,
        targetTenantId: requestTenantId,
        targetSubdomain: requestSubdomain,
        subject: decoded.sub || decoded.userId || null,
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
      });

      return next(
        new AppError(
          403,
          "CROSS_TENANT_FORBIDDEN",
          "Access denied: token tenant context does not match the requested tenant workspace."
        )
      );
    }

    // Clean auth context contract for Member 2's RBAC middleware
    req.auth = Object.freeze({
      userId: decoded.sub || decoded.userId || null,
      tenantId: tokenTenantId,
      subdomain: requestSubdomain,
      role: decoded.role || null,
      permissions: Array.isArray(decoded.permissions) ? Object.freeze([...decoded.permissions]) : Object.freeze([]),
    });

    return next();
  };
}

module.exports = {
  createTenantBoundaryGuard,
  extractBearerToken,
};
