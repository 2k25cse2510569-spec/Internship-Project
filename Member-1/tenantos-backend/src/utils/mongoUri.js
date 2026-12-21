const MONGO_URI_RE = /^(mongodb(?:\+srv)?:\/\/[^/?#]+)(?:\/([^?#]*))?(\?[^#]*)?$/i;
const DB_NAME_RE = /^[a-zA-Z0-9_-]{1,63}$/;
const MASK_CREDS_RE = /(mongodb(?:\+srv)?:\/\/)([^:@/\s]+):([^@/\s]+)@/i;

function isValidDbName(dbName) {
  return typeof dbName === "string" && DB_NAME_RE.test(dbName);
}

/**
 * Derives a deterministic, MongoDB-safe isolated database name for a tenant subdomain.
 * MongoDB enforces a 63-byte database name limit.
 */
function deriveTenantDbName(prefix, subdomain) {
  if (!subdomain || typeof subdomain !== "string") {
    throw new Error("Subdomain is required to derive tenant database name.");
  }

  const safePrefix = String(prefix || "tenantos_tenant_")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  const safeSubdomain = subdomain
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");

  const combined = `${safePrefix}${safeSubdomain}`.slice(0, 63);
  if (!isValidDbName(combined)) {
    throw new Error(`Derived database name "${combined}" is invalid.`);
  }
  return combined;
}

/**
 * Replaces ONLY the database name in a mongodb:// or mongodb+srv:// URI
 * while keeping credentials, hosts, and query parameters intact.
 */
function buildTenantDbUri(baseUri, targetDbName) {
  if (!baseUri || typeof baseUri !== "string") {
    throw new Error("Base MongoDB URI is required.");
  }
  if (!isValidDbName(targetDbName)) {
    throw new Error(`Invalid target database name: "${targetDbName}".`);
  }

  const trimmed = baseUri.trim();
  const match = MONGO_URI_RE.exec(trimmed);
  if (!match) {
    throw new Error("Base MongoDB URI must start with mongodb:// or mongodb+srv://.");
  }

  const [, authority, , query = ""] = match;
  return `${authority}/${targetDbName}${query}`;
}

/**
 * Extracts the database name currently embedded in a MongoDB URI, if any.
 */
function extractDbNameFromUri(uri) {
  if (!uri || typeof uri !== "string") return null;
  const match = MONGO_URI_RE.exec(uri.trim());
  if (!match) return null;
  const rawDb = match[2] ? decodeURIComponent(match[2]) : "";
  return rawDb || null;
}

/**
 * Redacts username:password credentials before logging any MongoDB URI.
 */
function maskMongoUri(uri) {
  if (!uri || typeof uri !== "string") return "";
  return uri.replace(MASK_CREDS_RE, "$1***:***@");
}

module.exports = {
  isValidDbName,
  deriveTenantDbName,
  buildTenantDbUri,
  extractDbNameFromUri,
  maskMongoUri,
};
