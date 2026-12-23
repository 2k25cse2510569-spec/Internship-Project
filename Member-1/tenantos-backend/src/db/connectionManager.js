const mongoose = require("mongoose");
const { logger } = require("../utils/logger");
const { decryptSecret } = require("../utils/crypto");
const { buildTenantDbUri, extractDbNameFromUri, isValidDbName, maskMongoUri } = require("../utils/mongoUri");

/**
 * Dynamic Database-per-Tenant Mongoose connection pool manager.
 *
 * Guarantees:
 * - Strict isolation: every tenant gets its own dedicated connection bound to its own DB name.
 * - Master DB guard: refuses to open a tenant connection pointing at the Master DB.
 * - Single-flight coalescing: concurrent requests for one tenant share one pending connection.
 * - Bounded memory: LRU eviction at maxConnections + periodic idle TTL cleanup.
 */
class TenantConnectionManager {
  constructor(options = {}) {
    this.masterDbUri = options.masterDbUri;
    this.masterDbName =
      options.masterDbName || extractDbNameFromUri(options.masterDbUri) || "tenantos_master";
    this.maxConnections = options.maxConnections ?? 25;
    this.idleTtlMs = options.idleTtlMs ?? 15 * 60 * 1000;
    this.cleanupIntervalMs = options.cleanupIntervalMs ?? 60 * 1000;
    this.poolSize = options.poolSize ?? 5;
    this.serverSelectionTimeoutMs = options.serverSelectionTimeoutMs ?? 8000;
    this.encryptionKey = options.encryptionKey || "";
    this.isProd = Boolean(options.isProd);
    this.nowFn = options.nowFn || (() => Date.now());
    this.createConnectionFn =
      options.createConnectionFn ||
      ((uri, connOpts) => {
        const conn = mongoose.createConnection(uri, connOpts);
        return conn.asPromise().then(() => conn);
      });

    // Insertion-ordered Map used as an LRU cache (oldest entry first)
    this.connections = new Map();
    this.inFlight = new Map();
    this.cleanupTimer = null;

    this.stats = {
      hits: 0,
      misses: 0,
      created: 0,
      evicted: 0,
      idleClosed: 0,
      errors: 0,
    };
  }

  startCleanupLoop() {
    if (this.cleanupTimer || this.cleanupIntervalMs <= 0 || this.idleTtlMs <= 0) {
      return;
    }
    this.cleanupTimer = setInterval(() => {
      this.cleanupIdleConnections().catch((err) => {
        logger.error("Idle tenant connection cleanup failed", { error: err });
      });
    }, this.cleanupIntervalMs);

    // Do not keep Node process or test runner alive solely for the cleanup timer
    if (typeof this.cleanupTimer.unref === "function") {
      this.cleanupTimer.unref();
    }
  }

  stopCleanupLoop() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  resolveConnectionTarget(tenant) {
    if (!tenant || !tenant.subdomain || !tenant.dbName) {
      throw new Error("Tenant record must include subdomain and dbName.");
    }

    if (!isValidDbName(tenant.dbName)) {
      throw new Error(`Tenant "${tenant.subdomain}" has an invalid dbName.`);
    }

    // Security invariant: a tenant connection must NEVER target the Master DB.
    if (tenant.dbName.toLowerCase() === String(this.masterDbName).toLowerCase()) {
      throw new Error(
        `Security violation: tenant "${tenant.subdomain}" cannot connect to the Master DB.`
      );
    }

    let uri;
    if (tenant.encryptedDbUri) {
      uri = decryptSecret(tenant.encryptedDbUri, this.encryptionKey);
      const uriDbName = extractDbNameFromUri(uri);
      if (!uriDbName || uriDbName.toLowerCase() === String(this.masterDbName).toLowerCase()) {
        throw new Error(`Custom URI for tenant "${tenant.subdomain}" must target a dedicated DB.`);
      }
      if (uriDbName !== tenant.dbName) {
        throw new Error(
          `Database mismatch for tenant "${tenant.subdomain}": URI targets "${uriDbName}" instead of "${tenant.dbName}".`
        );
      }
    } else {
      uri = buildTenantDbUri(this.masterDbUri, tenant.dbName);
    }

    return { uri, dbName: tenant.dbName };
  }

  async getTenantConnection(tenant) {
    const key = tenant.subdomain.toLowerCase();
    const existing = this.connections.get(key);

    if (existing) {
      const ready = existing.connection.readyState === 1;
      const sameDb = existing.dbName === tenant.dbName;

      if (ready && sameDb) {
        // Refresh LRU position and last-used timestamp
        this.connections.delete(key);
        existing.lastUsedAt = this.nowFn();
        existing.requestCount += 1;
        this.connections.set(key, existing);
        this.stats.hits += 1;
        return existing.connection;
      }

      // Connection dropped or tenant DB changed — close stale handle before reconnecting
      this.connections.delete(key);
      await this._safeClose(existing.connection, key);
    }

    // Coalesce concurrent cold starts for the same tenant
    if (this.inFlight.has(key)) {
      this.stats.hits += 1;
      return this.inFlight.get(key);
    }

    this.stats.misses += 1;
    const { uri, dbName } = this.resolveConnectionTarget(tenant);

    const pending = this._openTenantConnection(key, uri, dbName, tenant.id || tenant._id)
      .then((conn) => {
        this.inFlight.delete(key);
        return conn;
      })
      .catch((err) => {
        this.inFlight.delete(key);
        this.stats.errors += 1;
        throw err;
      });

    this.inFlight.set(key, pending);
    return pending;
  }

  async _openTenantConnection(key, uri, dbName, tenantId) {
    // Evict least-recently-used connection(s) if pool limit is reached
    while (this.maxConnections > 0 && this.connections.size >= this.maxConnections) {
      const oldestKey = this.connections.keys().next().value;
      const oldest = this.connections.get(oldestKey);
      this.connections.delete(oldestKey);
      this.stats.evicted += 1;
      logger.info("Evicting LRU tenant DB connection", {
        subdomain: oldestKey,
        dbName: oldest.dbName,
      });
      await this._safeClose(oldest.connection, oldestKey);
    }

    logger.info("Opening isolated tenant DB connection", {
      subdomain: key,
      dbName,
      uri: maskMongoUri(uri),
    });

    const connection = await this.createConnectionFn(uri, {
      maxPoolSize: this.poolSize,
      minPoolSize: 0,
      serverSelectionTimeoutMS: this.serverSelectionTimeoutMs,
      autoIndex: !this.isProd,
    });

    // Double-check the resolved DB name on the active connection
    const actualName = connection.name || dbName;
    if (actualName !== dbName) {
      await this._safeClose(connection, key);
      throw new Error(
        `Isolation check failed: expected DB "${dbName}" for tenant "${key}", got "${actualName}".`
      );
    }

    if (typeof connection.on === "function") {
      connection.on("error", (err) => {
        logger.error("Tenant DB connection error", { subdomain: key, dbName, error: err });
      });
    }

    const now = this.nowFn();
    this.connections.set(key, {
      connection,
      tenantId: tenantId ? String(tenantId) : null,
      subdomain: key,
      dbName,
      createdAt: now,
      lastUsedAt: now,
      requestCount: 1,
    });
    this.stats.created += 1;

    return connection;
  }

  async getTenantModel(tenant, modelName, schema) {
    const conn = await this.getTenantConnection(tenant);
    return conn.models[modelName] || conn.model(modelName, schema);
  }

  async closeTenantConnection(subdomain) {
    if (!subdomain) return false;
    const key = subdomain.toLowerCase();
    const entry = this.connections.get(key);
    if (!entry) return false;

    this.connections.delete(key);
    await this._safeClose(entry.connection, key);
    return true;
  }

  async cleanupIdleConnections() {
    if (this.idleTtlMs <= 0) return 0;

    const cutoff = this.nowFn() - this.idleTtlMs;
    const expired = [];

    for (const [key, entry] of this.connections.entries()) {
      if (entry.lastUsedAt <= cutoff) {
        expired.push([key, entry]);
      }
    }

    for (const [key, entry] of expired) {
      this.connections.delete(key);
      this.stats.idleClosed += 1;
      logger.info("Closing idle tenant DB connection", {
        subdomain: key,
        dbName: entry.dbName,
        idleMs: this.nowFn() - entry.lastUsedAt,
      });
      await this._safeClose(entry.connection, key);
    }

    return expired.length;
  }

  async closeAllConnections() {
    this.stopCleanupLoop();

    // Wait for any in-flight connections so none leak open handles
    if (this.inFlight.size > 0) {
      await Promise.allSettled(Array.from(this.inFlight.values()));
    }

    const entries = Array.from(this.connections.entries());
    this.connections.clear();

    await Promise.allSettled(
      entries.map(([key, entry]) => this._safeClose(entry.connection, key))
    );
  }

  async _safeClose(connection, key) {
    if (!connection || typeof connection.close !== "function") return;
    try {
      await connection.close();
    } catch (err) {
      logger.warn("Error closing tenant DB connection", { subdomain: key, error: err });
    }
  }

  getPoolStats() {
    const totalLookups = this.stats.hits + this.stats.misses;
    const activeTenants = [];
    for (const entry of this.connections.values()) {
      activeTenants.push({
        subdomain: entry.subdomain,
        dbName: entry.dbName,
        readyState: entry.connection.readyState,
        requestCount: entry.requestCount,
        idleMs: Math.max(0, this.nowFn() - entry.lastUsedAt),
      });
    }

    return {
      activeCount: this.connections.size,
      inFlightCount: this.inFlight.size,
      maxConnections: this.maxConnections,
      idleTtlMs: this.idleTtlMs,
      hitRate: totalLookups === 0 ? 0 : Number((this.stats.hits / totalLookups).toFixed(4)),
      counters: { ...this.stats },
      tenants: activeTenants,
    };
  }
}

module.exports = {
  TenantConnectionManager,
};
