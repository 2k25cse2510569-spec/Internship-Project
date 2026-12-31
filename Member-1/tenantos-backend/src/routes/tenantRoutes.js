const express = require("express");
const { toPublicBranding } = require("../models/master/Tenant");
const { AppError } = require("../middleware/errorHandler");

function createTenantRoutes({
  tenantService,
  attachTenantMetadata,
  tenantRateLimitMiddleware,
  optionalBoundaryGuard,
  usageLogger,
  adminKeyGuard,
}) {
  const router = express.Router();

  // Public white-labeling config consumed by Member 3's React Theme Context Provider.
  // If a Bearer token is included, its tenantId is still validated against the requested subdomain.
  router.get(
    "/tenant/config",
    attachTenantMetadata,
    tenantRateLimitMiddleware,
    optionalBoundaryGuard,
    usageLogger,
    (req, res) => {
      res.json({
        success: true,
        data: toPublicBranding(req.tenant),
      });
    }
  );

  // --- Internal Master DB Tenant Registry Endpoints (guarded by x-internal-admin-key) ---
  router.get("/master/tenants", adminKeyGuard, async (_req, res) => {
    const tenants = await tenantService.listTenants();
    res.json({
      success: true,
      count: tenants.length,
      data: tenants,
    });
  });

  router.post("/master/tenants", adminKeyGuard, async (req, res) => {
    const created = await tenantService.createTenant(req.body || {});
    res.status(201).json({
      success: true,
      message: "Tenant provisioned in Master DB.",
      data: created,
    });
  });

  router.patch("/master/tenants/:subdomain", adminKeyGuard, async (req, res) => {
    const updated = await tenantService.updateTenant(req.params.subdomain, req.body || {});
    res.json({
      success: true,
      message: "Tenant updated successfully.",
      data: updated,
    });
  });

  router.get("/master/tenants/:subdomain", adminKeyGuard, async (req, res) => {
    const internal = await tenantService.findBySubdomain(req.params.subdomain);
    if (!internal) {
      throw new AppError(404, "TENANT_NOT_FOUND", `Tenant "${req.params.subdomain}" was not found.`);
    }
    res.json({
      success: true,
      data: tenantService.toPublicSnapshot(internal),
    });
  });

  // Soft-offboard tenant: suspends access, evicts pool, clears cache (preserves DB for compliance)
  router.delete("/master/tenants/:subdomain", adminKeyGuard, async (req, res) => {
    const result = await tenantService.offboardTenant(req.params.subdomain, {
      requestId: req.requestId || null,
    });
    res.json({
      success: true,
      message: "Tenant offboarded (suspended, cache invalidated, DB pool evicted; database preserved).",
      data: result.tenant,
      poolEvicted: result.poolEvicted,
    });
  });

  router.post("/master/tenants/:subdomain/reactivate", adminKeyGuard, async (req, res) => {
    const reactivated = await tenantService.reactivateTenant(req.params.subdomain, {
      requestId: req.requestId || null,
    });
    res.json({
      success: true,
      message: "Tenant reactivated successfully.",
      data: reactivated,
    });
  });

  // Force-close a tenant's active DB pool & clear its cache (without suspending)
  router.post("/master/tenants/:subdomain/evict", adminKeyGuard, async (req, res) => {
    const result = await tenantService.evictTenantPool(req.params.subdomain, {
      requestId: req.requestId || null,
    });
    res.json({
      success: true,
      message: "Tenant pool eviction processed.",
      data: result,
    });
  });

  // Clear all cached tenant metadata entries immediately
  router.post("/master/cache/clear", adminKeyGuard, (req, res) => {
    const result = tenantService.clearTenantCache({
      requestId: req.requestId || null,
    });
    res.json({
      success: true,
      message: "Tenant metadata cache cleared.",
      data: result,
    });
  });

  return router;
}

module.exports = {
  createTenantRoutes,
};
