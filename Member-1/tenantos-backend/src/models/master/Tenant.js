const mongoose = require("mongoose");
const { isReservedSubdomain, isValidSubdomainLabel } = require("../../utils/subdomain");
const { isValidDbName } = require("../../utils/mongoUri");

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const brandingSchema = new mongoose.Schema(
  {
    displayName: {
      type: String,
      trim: true,
      maxlength: 80,
      default: "",
    },
    primaryColor: {
      type: String,
      trim: true,
      default: "#2563eb",
      validate: {
        validator: (v) => HEX_COLOR_RE.test(v),
        message: "primaryColor must be a valid hex color (e.g. #2563eb).",
      },
    },
    secondaryColor: {
      type: String,
      trim: true,
      default: "#0f172a",
      validate: {
        validator: (v) => HEX_COLOR_RE.test(v),
        message: "secondaryColor must be a valid hex color (e.g. #0f172a).",
      },
    },
    logoUrl: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },
    faviconUrl: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },
  },
  { _id: false }
);

const tenantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    subdomain: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: [
        {
          validator: isValidSubdomainLabel,
          message: "Subdomain must be a valid lowercase DNS label (letters, digits, hyphens).",
        },
        {
          validator: (v) => !isReservedSubdomain(v),
          message: "This subdomain is reserved by TenantOS.",
        },
      ],
    },
    dbName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      validate: {
        validator: isValidDbName,
        message: "dbName must be 1-63 alphanumeric, underscore, or hyphen characters.",
      },
    },
    // Optional AES-256-GCM encrypted custom MongoDB URI (for enterprise bring-your-own-cluster).
    // Never returned to clients or exposed on req.tenant.
    encryptedDbUri: {
      type: String,
      default: null,
      select: false,
    },
    status: {
      type: String,
      enum: ["provisioning", "active", "suspended"],
      default: "active",
      index: true,
    },
    plan: {
      type: String,
      enum: ["free", "starter", "pro", "enterprise"],
      default: "free",
    },
    branding: {
      type: brandingSchema,
      default: () => ({}),
    },
    featureFlags: {
      type: Map,
      of: Boolean,
      default: () => new Map(),
    },
    lastAccessedAt: {
      type: Date,
      default: null,
    },
    offboardedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

function getTenantModel(masterConnection) {
  return masterConnection.models.Tenant || masterConnection.model("Tenant", tenantSchema);
}

/**
 * Converts a Mongoose Tenant doc or plain object into an immutable safe snapshot.
 * Excludes encryptedDbUri from ever reaching middleware/controllers/responses.
 */
function toSafeTenantSnapshot(doc, options = {}) {
  const raw = typeof doc.toObject === "function" ? doc.toObject() : doc;
  const flagsObj =
    raw.featureFlags instanceof Map
      ? Object.fromEntries(raw.featureFlags)
      : { ...(raw.featureFlags || {}) };

  const snapshot = {
    id: String(raw._id || raw.id),
    name: raw.name,
    subdomain: raw.subdomain,
    dbName: raw.dbName,
    status: raw.status,
    plan: raw.plan,
    branding: Object.freeze({
      displayName: raw.branding?.displayName || raw.name,
      primaryColor: raw.branding?.primaryColor || "#2563eb",
      secondaryColor: raw.branding?.secondaryColor || "#0f172a",
      logoUrl: raw.branding?.logoUrl || "",
      faviconUrl: raw.branding?.faviconUrl || "",
    }),
    featureFlags: Object.freeze(flagsObj),
    lastAccessedAt: raw.lastAccessedAt || null,
    offboardedAt: raw.offboardedAt || null,
  };

  if (options.includeInternal) {
    snapshot.encryptedDbUri = raw.encryptedDbUri || null;
  }

  return Object.freeze(snapshot);
}

/**
 * Public white-labeling config returned to Member 3's Theme Context Provider.
 */
function toPublicBranding(tenantSnapshot) {
  return {
    tenantId: tenantSnapshot.id,
    name: tenantSnapshot.name,
    subdomain: tenantSnapshot.subdomain,
    status: tenantSnapshot.status,
    branding: tenantSnapshot.branding,
    featureFlags: tenantSnapshot.featureFlags,
  };
}

module.exports = {
  tenantSchema,
  getTenantModel,
  toSafeTenantSnapshot,
  toPublicBranding,
};
