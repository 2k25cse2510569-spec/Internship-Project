const RESERVED_SUBDOMAINS = new Set([
  "www",
  "api",
  "admin",
  "master",
  "app",
  "static",
  "mail",
  "status",
  "auth",
  "docs",
  "cdn",
  "health",
  "billing",
  "internal",
]);

const SUBDOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Strips protocol (if passed), port number, trailing dots, and normalizes to lowercase.
 */
function normalizeHostname(rawHost) {
  if (!rawHost || typeof rawHost !== "string") return "";

  let host = rawHost.trim().toLowerCase();

  // Handle comma-separated X-Forwarded-Host chains (take the first/leftmost host)
  if (host.includes(",")) {
    host = host.split(",")[0].trim();
  }

  // Strip IPv6 brackets and optional port: [::1]:5000 -> ::1
  if (host.startsWith("[")) {
    const closeBracket = host.indexOf("]");
    return closeBracket === -1 ? "" : host.slice(1, closeBracket);
  }

  // Strip :port for standard hostnames/IPv4
  const colonIdx = host.indexOf(":");
  if (colonIdx !== -1) {
    host = host.slice(0, colonIdx);
  }

  // Strip trailing DNS root dot
  return host.replace(/\.+$/, "");
}

function isValidSubdomainLabel(label) {
  if (!label || typeof label !== "string") return false;
  const normalized = label.trim().toLowerCase();
  return SUBDOMAIN_LABEL_RE.test(normalized);
}

function isReservedSubdomain(label) {
  if (!label || typeof label !== "string") return false;
  return RESERVED_SUBDOMAINS.has(label.trim().toLowerCase());
}

/**
 * Extracts a single tenant subdomain label from a hostname given the configured baseDomain.
 * Returns { subdomain, source, reason }.
 */
function extractSubdomainFromHost(rawHost, baseDomain = "localhost") {
  const host = normalizeHostname(rawHost);
  const normalizedBase = normalizeHostname(baseDomain);

  if (!host) {
    return { subdomain: null, source: "host", reason: "MISSING_HOST" };
  }

  if (host === "::1" || IPV4_RE.test(host) || host === normalizedBase) {
    return { subdomain: null, source: "host", reason: "ROOT_OR_IP_HOST" };
  }

  const suffix = `.${normalizedBase}`;
  if (!host.endsWith(suffix)) {
    return { subdomain: null, source: "host", reason: "DOMAIN_MISMATCH" };
  }

  const prefix = host.slice(0, -suffix.length);
  if (!prefix) {
    return { subdomain: null, source: "host", reason: "EMPTY_SUBDOMAIN" };
  }

  // Reject nested multi-level subdomains (e.g. a.b.localhost) to prevent spoofing ambiguity
  if (prefix.includes(".")) {
    return { subdomain: null, source: "host", reason: "NESTED_SUBDOMAIN_NOT_ALLOWED" };
  }

  if (!isValidSubdomainLabel(prefix)) {
    return { subdomain: null, source: "host", reason: "INVALID_SUBDOMAIN_FORMAT" };
  }

  if (isReservedSubdomain(prefix)) {
    return { subdomain: null, source: "host", reason: "RESERVED_SUBDOMAIN" };
  }

  return { subdomain: prefix, source: "host", reason: null };
}

/**
 * Resolves the tenant subdomain from an Express request.
 * Priority: Host/X-Forwarded-Host subdomain -> optional dev header fallback.
 */
function resolveTenantSubdomainFromRequest(req, options = {}) {
  const { baseDomain = "localhost", allowTenantHeader = false } = options;

  // Prefer req.hostname / host header (only trust X-Forwarded-Host if Express trust proxy is on)
  const hostHeader = req.get?.("host") || req.headers?.host || req.hostname || "";
  const fromHost = extractSubdomainFromHost(hostHeader, baseDomain);

  if (fromHost.subdomain) {
    return fromHost;
  }

  // If the host explicitly had a bad/reserved/nested subdomain, do NOT silently override via header
  const hardHostErrors = new Set(["NESTED_SUBDOMAIN_NOT_ALLOWED", "INVALID_SUBDOMAIN_FORMAT", "RESERVED_SUBDOMAIN"]);
  if (hardHostErrors.has(fromHost.reason)) {
    return fromHost;
  }

  if (allowTenantHeader) {
    const headerValue = req.get?.("x-tenant-subdomain") || req.headers?.["x-tenant-subdomain"];
    if (headerValue) {
      const normalized = String(headerValue).trim().toLowerCase();
      if (!isValidSubdomainLabel(normalized)) {
        return { subdomain: null, source: "header", reason: "INVALID_SUBDOMAIN_FORMAT" };
      }
      if (isReservedSubdomain(normalized)) {
        return { subdomain: null, source: "header", reason: "RESERVED_SUBDOMAIN" };
      }
      return { subdomain: normalized, source: "header", reason: null };
    }
  }

  return fromHost;
}

module.exports = {
  RESERVED_SUBDOMAINS,
  normalizeHostname,
  isValidSubdomainLabel,
  isReservedSubdomain,
  extractSubdomainFromHost,
  resolveTenantSubdomainFromRequest,
};
