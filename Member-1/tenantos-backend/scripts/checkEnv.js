/**
 * Safe pre-flight environment & MongoDB DNS diagnostic (`npm run check:env`).
 *
 * - Never prints credentials, secrets, or raw connection strings.
 * - Validates config shape with validateConfig().
 * - Checks DNS resolution for mongodb:// hosts or mongodb+srv:// SRV records
 *   so stale cluster URIs (ENOTFOUND) are caught immediately.
 */
const dns = require("dns").promises;
const { loadConfig, validateConfig } = require("../src/config/env");
const { maskMongoUri, extractDbNameFromUri } = require("../src/utils/mongoUri");

const PLACEHOLDER_URI_RE = /<[^>]+>/;

function parseMongoHosts(uri) {
  if (!uri || typeof uri !== "string") return { scheme: null, hosts: [] };
  const match = /^(mongodb(?:\+srv)?):\/\/(?:[^@/?#]+@)?([^/?#]+)/i.exec(uri.trim());
  if (!match) return { scheme: null, hosts: [] };

  const scheme = match[1].toLowerCase();
  const authority = match[2];
  const hosts = authority
    .split(",")
    .map((entry) => entry.trim().split(":")[0])
    .filter(Boolean);

  return { scheme, hosts };
}

function classifyDnsError(err) {
  if (!err) return "UNKNOWN";
  if (err.code === "ENOTFOUND" || err.code === "ESERVFAIL") return "STALE_OR_INVALID_HOST";
  if (err.code === "ETIMEOUT" || err.code === "EAI_AGAIN") return "DNS_TIMEOUT";
  return err.code || "DNS_ERROR";
}

function hasUriPlaceholder(uri) {
  return PLACEHOLDER_URI_RE.test(String(uri || ""));
}

async function runCheck() {
  const config = loadConfig();
  console.log("TenantOS Environment Check\n");
  console.log(`- NODE_ENV: ${config.nodeEnv}`);
  console.log(`- BASE_DOMAIN: ${config.baseDomain}`);
  console.log(`- ALLOW_TENANT_HEADER: ${config.allowTenantHeader}`);
  console.log(`- RATE_LIMIT_ENABLED: ${config.rateLimitEnabled}`);
  console.log(`- MASTER_DB_URI (masked): ${maskMongoUri(config.masterDbUri)}`);
  console.log(`- Master DB name: ${extractDbNameFromUri(config.masterDbUri) || "(missing)"}`);
  console.log(`- JWT_SECRET set: ${Boolean(config.jwtSecret)} (length: ${config.jwtSecret.length})`);
  console.log(`- INTERNAL_ADMIN_KEY set: ${Boolean(config.internalAdminKey)}`);
  console.log(`- ENCRYPTION_KEY set: ${Boolean(config.encryptionKey)}`);

  try {
    validateConfig(config);
    console.log("\nPASS  validateConfig() succeeded.");
  } catch (err) {
    console.error(`\nFAIL  ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (hasUriPlaceholder(config.masterDbUri)) {
    console.error("\nFAIL  MASTER_DB_URI still contains <placeholder> tokens.");
    process.exitCode = 1;
    return;
  }

  const { scheme, hosts } = parseMongoHosts(config.masterDbUri);
  if (!scheme || hosts.length === 0) {
    console.error("\nFAIL  Could not extract MongoDB host(s) from MASTER_DB_URI.");
    process.exitCode = 1;
    return;
  }

  console.log(`\nChecking DNS reachability for ${scheme} (${hosts.length} host)...`);
  try {
    if (scheme === "mongodb+srv") {
      const records = await dns.resolveSrv(`_mongodb._tcp.${hosts[0]}`);
      console.log(`PASS  SRV resolved ${hosts[0]} -> ${records.length} shard node(s).`);
    } else {
      for (const host of hosts) {
        const result = await dns.lookup(host);
        console.log(`PASS  Resolved ${host} -> ${result.address}`);
      }
    }
    console.log("\nEnvironment check complete. Ready to run `npm run seed` or `npm run dev`.");
  } catch (err) {
    const kind = classifyDnsError(err);
    console.error(`\nFAIL  DNS check failed (${kind}): ${err.message}`);
    if (kind === "STALE_OR_INVALID_HOST") {
      console.error(
        "Hint: This hostname does not exist in DNS — copy a fresh connection string from MongoDB Atlas (Database -> Connect -> Drivers)."
      );
    } else {
      console.error("Hint: Check your internet connection / DNS settings and retry.");
    }
    process.exitCode = 1;
  }
}

if (require.main === module) {
  runCheck().catch((err) => {
    console.error("Environment check crashed:", err.message);
    process.exit(1);
  });
}

module.exports = {
  parseMongoHosts,
  classifyDnsError,
  hasUriPlaceholder,
};
