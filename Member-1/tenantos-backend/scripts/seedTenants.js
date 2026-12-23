/**
 * Idempotent seed script for MongoDB Atlas / local MongoDB Compass inspection.
 *
 * Creates two completely isolated demo tenants in Master DB:
 *   - acme   -> <TENANT_DB_PREFIX>acme
 *   - globex -> <TENANT_DB_PREFIX>globex
 *
 * Also seeds distinct WorkspaceItem documents inside each tenant's own database
 * so you can verify Database-per-Tenant segregation directly in MongoDB Compass.
 */
const { loadConfig } = require("../src/config/env");
const { connectMasterDb, closeMasterDb } = require("../src/db/masterConnection");
const { TenantCache } = require("../src/db/tenantCache");
const { TenantConnectionManager } = require("../src/db/connectionManager");
const { getTenantModel } = require("../src/models/master/Tenant");
const { workspaceItemSchema, MODEL_NAME } = require("../src/models/tenant/WorkspaceItem");
const { TenantService } = require("../src/services/tenantService");

const DEMO_TENANTS = [
  {
    name: "Acme Corporation",
    subdomain: "acme",
    plan: "pro",
    status: "active",
    branding: {
      displayName: "Acme Workspace",
      primaryColor: "#2563eb",
      secondaryColor: "#0f172a",
      logoUrl: "https://placehold.co/160x40/2563eb/ffffff?text=ACME",
    },
    featureFlags: {
      billingEnabled: true,
      auditLogsEnabled: true,
      ssoEnabled: false,
    },
    sampleItem: {
      title: "Acme Confidential Roadmap",
      description: "Stored exclusively inside Acme's isolated MongoDB database.",
      status: "in_progress",
      createdBy: "seed-script",
    },
  },
  {
    name: "Globex Industries",
    subdomain: "globex",
    plan: "enterprise",
    status: "active",
    branding: {
      displayName: "Globex Portal",
      primaryColor: "#059669",
      secondaryColor: "#064e3b",
      logoUrl: "https://placehold.co/160x40/059669/ffffff?text=GLOBEX",
    },
    featureFlags: {
      billingEnabled: true,
      auditLogsEnabled: true,
      ssoEnabled: true,
    },
    sampleItem: {
      title: "Globex Secret Q4 Budget",
      description: "Stored exclusively inside Globex's isolated MongoDB database.",
      status: "open",
      createdBy: "seed-script",
    },
  },
];

async function run() {
  const config = loadConfig();
  const masterConn = await connectMasterDb(config);
  const TenantModel = getTenantModel(masterConn);
  const tenantCache = new TenantCache(0);

  const connectionManager = new TenantConnectionManager({
    masterDbUri: config.masterDbUri,
    masterDbName: masterConn.name,
    maxConnections: config.maxTenantConnections,
    idleTtlMs: config.tenantConnIdleTtlMs,
    cleanupIntervalMs: 0,
    poolSize: 2,
    serverSelectionTimeoutMs: config.mongoServerSelectionTimeoutMs,
    encryptionKey: config.encryptionKey,
    isProd: config.isProd,
  });

  const tenantService = new TenantService({
    TenantModel,
    tenantCache,
    connectionManager,
    config,
  });

  try {
    for (const demo of DEMO_TENANTS) {
      let tenant = await tenantService.findBySubdomain(demo.subdomain);
      if (!tenant) {
        await tenantService.createTenant({
          name: demo.name,
          subdomain: demo.subdomain,
          plan: demo.plan,
          status: demo.status,
          branding: demo.branding,
          featureFlags: demo.featureFlags,
        });
        tenant = await tenantService.findBySubdomain(demo.subdomain);
        console.log(`[seeded] Created tenant "${demo.subdomain}" -> DB "${tenant.dbName}"`);
      } else {
        console.log(`[exists] Tenant "${demo.subdomain}" -> DB "${tenant.dbName}"`);
      }

      const ItemModel = await connectionManager.getTenantModel(
        tenant,
        MODEL_NAME,
        workspaceItemSchema
      );
      const existingItem = await ItemModel.findOne({ title: demo.sampleItem.title }).lean();
      if (!existingItem) {
        await ItemModel.create(demo.sampleItem);
        console.log(`  + Inserted sample item into "${tenant.dbName}"`);
      } else {
        console.log(`  = Sample item already present in "${tenant.dbName}"`);
      }
    }

    console.log("\nSeed complete! Refresh MongoDB Compass to inspect the separate databases.");
  } finally {
    await connectionManager.closeAllConnections();
    await closeMasterDb();
  }
}

run().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
