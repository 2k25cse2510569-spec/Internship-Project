const crypto = require("crypto");

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Assigns a correlation ID to every request for end-to-end log & audit tracing.
 * Reuses a valid inbound X-Request-Id header when safe; otherwise generates a UUID v4.
 */
function requestIdMiddleware(req, res, next) {
  const incoming = req.get?.("x-request-id") || req.headers?.["x-request-id"];
  const normalized = typeof incoming === "string" ? incoming.trim() : "";
  const requestId = SAFE_REQUEST_ID_RE.test(normalized) ? normalized : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}

module.exports = {
  requestIdMiddleware,
  SAFE_REQUEST_ID_RE,
};
