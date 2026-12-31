const { AppError } = require("../middleware/errorHandler");
const { toSafeTenantSnapshot } = require("../models/master/Tenant");
const { deriveTenantDbName, extractDbNameFromUri, isValidDbName } = require("../utils/mongoUri");
const { encryptSecret } = require("../utils/crypto");
const { isReservedSubdomain, isValidSubdomainLabel } = require("../utils/subdomain");
const { logger } = require("../utils/logger");

const DEFAULT_LAST_ACCESS_DEBOUNCE_MS = 5 * 60 * 1000;

/**
 * Manages Tenant records in the Master DB with short-TTL cache coherence
 * and automatic connection eviction on suspension or deletion.
 */
class TenantService {
  constructor({
    TenantModel,
    tenantCache,
    connectionManager,
    config,
    lastAccessDebounceMs = DEFAULT_LAST_ACCESS_DEBOUNCE_MS,
    nowFn = () => Date.now(),
  }) {
    this.TenantModel = TenantModel;
    this.tenantCache = tenantCache;
    this.connectionManager = connectionManager;
    this.config = config;
    this.lastAccessDebounceMs = lastAccessDebounceMs;
    this.nowFn = nowFn;
    this.lastAccessWrites = new Map();
  }

  /**
   * Asynchronously updates a tenant's lastAccessedAt timestamp in Master DB,
   * debounced per subdomain so hot workspaces never spam Master DB writes.
   */
  touchLastAccessed(subdomain) {
    const normalized = String(subdomain || "").trim().toLowerCase();
    if (!normalized || !this.TenantModel || typeof this.TenantModel.updateOne !== "function") {
      return false;
    }

    const now = this.nowFn();
    const lastWrite = this.lastAccessWrites.get(normalized);
    if (lastWrite !== undefined && now - lastWrite < this.lastAccessDebounceMs) {
      return false;
    }

    this.lastAccessWrites.set(normalized, now);
    Promise.resolve(
      this.TenantModel.updateOne(
        { subdomain: normalized },
        { $set: { lastAccessedAt: new Date(now) } }
      )
    ).catch((err) => {
      logger.warn("Failed to update tenant lastAccessedAt", {
        subdomain: normalized,
        error: err,
      });
    });

    return true;
  }

  /**
   * Returns an internal tenant snapshot (includes encryptedDbUri solely for connectionManager).
   */
  async findBySubdomain(subdomain) {
    const normalized = String(subdomain || "").trim().toLowerCase();
    if (!normalized) return null;

    const cached = this.tenantCache.get(normalized);
    if (cached) {
      return cached;
    }

    const doc = await this.TenantModel.findOne({ subdomain: normalized })
      .select("+encryptedDbUri")
      .lean();

    if (!doc) {
      return null;
    }

    const snapshot = toSafeTenantSnapshot(doc, { includeInternal: true });
    this.tenantCache.set(normalized, snapshot);
    return snapshot;
  }

  /**
   * Strips internal DB connection fields before exposing tenant info on req.tenant.
   */
  toPublicSnapshot(internalSnapshot) {
    if (!internalSnapshot) return null;
    const { encryptedDbUri, ...safe } = internalSnapshot;
    return Object.freeze(safe);
  }

  async listTenants() {
    const docs = await this.TenantModel.find({}).sort({ createdAt: -1 }).lean();
    return docs.map((doc) => toSafeTenantSnapshot(doc));
  }

  async createTenant(payload) {
    const subdomain = String(payload?.subdomain || "").trim().toLowerCase();
    const name = String(payload?.name || "").trim();

    if (!name || name.length < 2) {
      throw new AppError(400, "INVALID_TENANT_NAME", "Tenant name must be at least 2 characters.");
    }
    if (!isValidSubdomainLabel(subdomain)) {
      throw new AppError(
        400,
        "INVALID_SUBDOMAIN",
        "Subdomain must be a valid lowercase DNS label (letters, digits, hyphens)."
      );
    }
    if (isReservedSubdomain(subdomain)) {
      throw new AppError(409, "RESERVED_SUBDOMAIN", `Subdomain "${subdomain}" is reserved.`);
    }

    const dbName = payload.dbName
      ? String(payload.dbName).trim()
      : deriveTenantDbName(this.config.tenantDbPrefix, subdomain);

    if (!isValidDbName(dbName)) {
      throw new AppError(400, "INVALID_DB_NAME", "Provided dbName is not a valid MongoDB database name.");
    }

    const masterDbName = extractDbNameFromUri(this.config.masterDbUri) || "tenantos_master";
    if (dbName.toLowerCase() === masterDbName.toLowerCase()) {
      throw new AppError(400, "INVALID_DB_NAME", "Tenant database name cannot match the Master DB.");
    }

    let encryptedDbUri = null;
    if (payload.customDbUri) {
      if (!this.config.encryptionKey) {
        throw new AppError(
          400,
          "ENCRYPTION_KEY_MISSING",
          "ENCRYPTION_KEY must be configured to store a custom per-tenant database URI."
        );
      }
      const uriDb = extractDbNameFromUri(payload.customDbUri);
      if (uriDb !== dbName) {
        throw new AppError(
          400,
          "CUSTOM_URI_DB_MISMATCH",
          `Custom URI database "${uriDb}" must match tenant dbName "${dbName}".`
        );
      }
      encryptedDbUri = encryptSecret(payload.customDbUri, this.config.encryptionKey);
    }

    try {
      const created = await this.TenantModel.create({
        name,
        subdomain,
        dbName,
        encryptedDbUri,
        status: payload.status || "active",
        plan: payload.plan || "free",
        branding: payload.branding || {},
        featureFlags: payload.featureFlags || {},
      });

      this.tenantCache.invalidate(subdomain);
      return toSafeTenantSnapshot(created);
    } catch (err) {
      if (err && err.code === 11000) {
        throw new AppError(
          409,
          "TENANT_ALREADY_EXISTS",
          `A tenant with subdomain "${subdomain}" or dbName "${dbName}" already exists.`
        );
      }
      if (err && err.name === "ValidationError") {
        throw new AppError(400, "VALIDATION_ERROR", err.message);
      }
      throw err;
    }
  }

  async updateTenant(subdomain, updates) {
    const normalized = String(subdomain || "").trim().toLowerCase();
    const allowedFields = {};

    if (updates.name !== undefined) allowedFields.name = String(updates.name).trim();
    if (updates.plan !== undefined) allowedFields.plan = updates.plan;
    if (updates.status !== undefined) allowedFields.status = updates.status;
    if (updates.branding !== undefined) allowedFields.branding = updates.branding;
    if (updates.featureFlags !== undefined) allowedFields.featureFlags = updates.featureFlags;

    let updated;
    try {
      updated = await this.TenantModel.findOneAndUpdate(
        { subdomain: normalized },
        { $set: allowedFields },
        { new: true, runValidators: true }
      ).lean();
    } catch (err) {
      if (err && err.name === "ValidationError") {
        throw new AppError(400, "VALIDATION_ERROR", err.message);
      }
      throw err;
    }

    if (!updated) {
      throw new AppError(404, "TENANT_NOT_FOUND", `Tenant "${normalized}" was not found.`);
    }

    this.tenantCache.invalidate(normalized);

    // Immediately evict cached pool if tenant was suspended
    if (updated.status === "suspended" && this.connectionManager) {
      await this.connectionManager.closeTenantConnection(normalized);
    }

    return toSafeTenantSnapshot(updated);
  }

  /**
   * Soft-offboards a tenant (GDPR/SOC2-safe): marks status suspended, records offboardedAt,
   * invalidates metadata cache, and immediately closes its isolated DB connection pool.
   * Never drops the underlying tenant database automatically.
   */
  async offboardTenant(subdomain, { requestId = null } = {}) {
    const normalized = String(subdomain || "").trim().toLowerCase();
    const offboardedAt = new Date(this.nowFn());

    const updated = await this.TenantModel.findOneAndUpdate(
      { subdomain: normalized },
      { $set: { status: "suspended", offboardedAt } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      throw new AppError(404, "TENANT_NOT_FOUND", `Tenant "${normalized}" was not found.`);
    }

    this.tenantCache.invalidate(normalized);
    let poolEvicted = false;
    if (this.connectionManager) {
      poolEvicted = await this.connectionManager.closeTenantConnection(normalized);
    }

    logger.audit("TENANT_OFFBOARDED", {
      requestId,
      tenantId: String(updated._id || updated.id),
      subdomain: normalized,
      dbName: updated.dbName,
      poolEvicted,
    });

    return {
      tenant: toSafeTenantSnapshot(updated),
      poolEvicted,
    };
  }

  /**
   * Reactivates a previously suspended/offboarded tenant and clears cache so the
   * next request opens a fresh isolated DB connection pool.
   */
  async reactivateTenant(subdomain, { requestId = null } = {}) {
    const normalized = String(subdomain || "").trim().toLowerCase();

    const updated = await this.TenantModel.findOneAndUpdate(
      { subdomain: normalized },
      { $set: { status: "active", offboardedAt: null } },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      throw new AppError(404, "TENANT_NOT_FOUND", `Tenant "${normalized}" was not found.`);
    }

    this.tenantCache.invalidate(normalized);

    logger.audit("TENANT_REACTIVATED", {
      requestId,
      tenantId: String(updated._id || updated.id),
      subdomain: normalized,
      dbName: updated.dbName,
    });

    return toSafeTenantSnapshot(updated);
  }

  /**
   * Invalidates a tenant's metadata cache and closes its active Mongoose pool
   * without suspending the tenant (useful after credential/cluster rotation).
   */
  async evictTenantPool(subdomain, { requestId = null } = {}) {
    const normalized = String(subdomain || "").trim().toLowerCase();
    const cacheInvalidated = this.tenantCache ? Boolean(this.tenantCache.invalidate(normalized)) : false;
    const poolEvicted = this.connectionManager
      ? await this.connectionManager.closeTenantConnection(normalized)
      : false;

    logger.audit("TENANT_POOL_EVICTED", {
      requestId,
      subdomain: normalized,
      cacheInvalidated,
      poolEvicted,
    });

    return {
      subdomain: normalized,
      cacheInvalidated,
      poolEvicted,
    };
  }

  clearTenantCache({ requestId = null } = {}) {
    const cleared = this.tenantCache ? this.tenantCache.clear() : 0;
    logger.audit("TENANT_CACHE_CLEARED", { requestId, cleared });
    return { cleared };
  }
}

module.exports = {
  TenantService,
};
