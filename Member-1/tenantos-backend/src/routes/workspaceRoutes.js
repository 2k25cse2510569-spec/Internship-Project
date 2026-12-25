const express = require("express");
const mongoose = require("mongoose");
const { workspaceItemSchema, MODEL_NAME } = require("../models/tenant/WorkspaceItem");
const { AppError } = require("../middleware/errorHandler");

/**
 * Isolated demo routes proving strict Database-per-Tenant separation.
 * Middleware order matters:
 *   1. attachTenantMetadata (Master DB lookup via cache — no tenant DB pool touched yet)
 *   2. tenantRateLimitMiddleware (plan-aware noisy-neighbor guard — rejects bursts with 429)
 *   3. requireBoundaryGuard (JWT tenantId & subdomain check — rejects Tenant A->B with 403)
 *   4. usageLogger (records API usage for Member 2's billing cron)
 *   5. attachTenantConnection (opens/reuses ONLY the verified tenant's isolated DB pool)
 */
function createWorkspaceRoutes({
  attachTenantMetadata,
  tenantRateLimitMiddleware,
  requireBoundaryGuard,
  usageLogger,
  attachTenantConnection,
}) {
  const router = express.Router();

  router.use(
    attachTenantMetadata,
    tenantRateLimitMiddleware,
    requireBoundaryGuard,
    usageLogger,
    attachTenantConnection
  );

  router.get("/context", (req, res) => {
    res.json({
      success: true,
      data: {
        tenant: {
          id: req.tenant.id,
          name: req.tenant.name,
          subdomain: req.tenant.subdomain,
          dbName: req.tenant.dbName,
        },
        auth: req.auth,
        activeConnectionDb: req.tenantConnection.name || req.tenant.dbName,
      },
    });
  });

  router.get("/items", async (req, res) => {
    const WorkspaceItem = req.getTenantModel(MODEL_NAME, workspaceItemSchema);
    const items = await WorkspaceItem.find({}).sort({ createdAt: -1 }).lean();

    res.json({
      success: true,
      tenant: req.tenant.subdomain,
      count: items.length,
      data: items,
    });
  });

  router.post("/items", async (req, res) => {
    const title = String(req.body?.title || "").trim();
    if (!title) {
      throw new AppError(400, "INVALID_TITLE", "Item title is required.");
    }

    const WorkspaceItem = req.getTenantModel(MODEL_NAME, workspaceItemSchema);
    const created = await WorkspaceItem.create({
      title,
      description: String(req.body?.description || "").trim(),
      status: req.body?.status || "open",
      createdBy: req.auth?.userId || "system",
    });

    res.status(201).json({
      success: true,
      tenant: req.tenant.subdomain,
      data: created,
    });
  });

  router.delete("/items/:id", async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      throw new AppError(400, "INVALID_ID", "Item ID must be a valid ObjectId.");
    }

    const WorkspaceItem = req.getTenantModel(MODEL_NAME, workspaceItemSchema);
    const deleted = await WorkspaceItem.findByIdAndDelete(req.params.id).lean();
    if (!deleted) {
      throw new AppError(404, "ITEM_NOT_FOUND", "Workspace item not found in this tenant database.");
    }

    res.json({
      success: true,
      tenant: req.tenant.subdomain,
      data: deleted,
    });
  });

  return router;
}

module.exports = {
  createWorkspaceRoutes,
};
